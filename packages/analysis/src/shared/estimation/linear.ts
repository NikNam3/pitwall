// The linear-fit family (race-model math §8.2): per session the weighted cross-products and the sums its own level
// needs, so the session and weekend levels are integrated out for any τ_S, τ_W; a penalised solve toward each
// coefficient's prior, its covariance from the inverse.
import { dropTail, invertSymmetric, multiply, zeroMatrix, zeros } from './matrix.ts';
import type { Mergeable, Prior } from './types.ts';

/** One observation: covariates `x` (length p), response `y`, weight `w` (default 1: noise variance σ² / w). */
export type LinearRow = { x: readonly number[]; y: number; w?: number };

/**
 * One session's sums (W = diag(w)): `xtwx` = XᵀWX (p × p), `xtwy` = XᵀWy, `ytwy` = yᵀWy, `n` the observation count
 * (a discount leaves it), and its level's: `xtw1` = XᵀW1, `ytw1` = yᵀW1, `sw` = 1ᵀW1. `round` names the session's
 * round (math §3: its sessions share the weekend level).
 */
export type LinearGroup = {
  round: string;
  n: number;
  xtwx: readonly (readonly number[])[];
  xtwy: readonly number[];
  ytwy: number;
  xtw1: readonly number[];
  ytw1: number;
  sw: number;
};

/** `p` coefficients (0 while empty: `combine` takes the other's); one group per session, in the order combined. */
export type LinearStat = { p: number; groups: readonly LinearGroup[] };

/**
 * The fit of `y = Xβ + u_round + u_session + e`, `e ~ N(0, sigma² / w)`, `u_session ~ N(0, tauS²)`,
 * `u_round ~ N(0, tauW²)`, both levels integrated out (Sherman–Morrison per session, then per round); `tauS = tauW = 0`:
 * no levels.
 */
export type LinearOptions = { sigma: number; tauS: number; tauW: number; nu?: number };

/**
 * The penalised solve: one penalty `((β_j − prior_j.mean) / prior_j.sd)²` per coefficient; `beta` its solution,
 * `cov` = the inverse of the penalised precision, `spread[j]` = √cov[j][j]. No data: every prior itself. With `nu`, each
 * coefficient's deviation from its parent is Student-t with ν, inside the solve (scale mixture, iteratively reweighted),
 * applied once (review K6); without, normal.
 */
export type LinearEstimate = { beta: number[]; cov: number[][]; spread: number[] };

export type LinearFamily = Mergeable<LinearStat> & {
  /**
   * One session's statistic of its rows (every `x` of the same length p ≥ 1). `combine` concatenates the groups and
   * throws on different p; `subtract(a, b)` removes b's groups from the end of a (throws unless they are a's last ones,
   * equal); `discount` multiplies every weighted sum (not `n`) by the factor.
   */
  of(rows: readonly LinearRow[], round: string): LinearStat;
  /** `priors.length` = p (throws otherwise; with an empty statistic it gives p). */
  estimate(s: LinearStat, priors: readonly Prior[], options: LinearOptions): LinearEstimate;
};

const EMPTY: LinearStat = { p: 0, groups: [] };

const groupOf = (rows: readonly LinearRow[], round: string, p: number): LinearGroup => {
  const xtwx = zeroMatrix(p);
  const xtwy = zeros(p);
  const xtw1 = zeros(p);
  let ytwy = 0;
  let ytw1 = 0;
  let sw = 0;
  for (const r of rows) {
    if (r.x.length !== p) throw new Error('linear: rows of different width');
    const w = r.w ?? 1;
    sw += w;
    ytw1 += w * r.y;
    ytwy += w * r.y * r.y;
    for (let j = 0; j < p; j++) {
      const wxj = w * (r.x[j] as number);
      xtw1[j] = (xtw1[j] as number) + wxj;
      xtwy[j] = (xtwy[j] as number) + wxj * r.y;
      const row = xtwx[j] as number[];
      for (let k = 0; k < p; k++) row[k] = (row[k] as number) + wxj * (r.x[k] as number);
    }
  }
  return { round, n: rows.length, xtwx, xtwy, ytwy, xtw1, ytw1, sw };
};

const scaled = (g: LinearGroup, f: number): LinearGroup => ({
  round: g.round,
  n: g.n,
  xtwx: g.xtwx.map((row) => row.map((x) => x * f)),
  xtwy: g.xtwy.map((x) => x * f),
  ytwy: g.ytwy * f,
  xtw1: g.xtw1.map((x) => x * f),
  ytw1: g.ytw1 * f,
  sw: g.sw * f,
});

/**
 * Every round's marginal sums (session levels integrated out), before its own level: Σ_s over its sessions; round r's
 * `g` at `g[r·p … r·p + p)`, its `h`, `q` at `h[r]`, `q[r]`.
 */
export type RoundSums = { g: Float64Array; h: Float64Array; q: Float64Array };

/** The rounds of a statistic: each group's round index, in first-seen order. */
export const roundIndex = (s: LinearStat): { roundOf: number[]; count: number } => {
  const index = new Map<string, number>();
  const roundOf = s.groups.map((g) => {
    let r = index.get(g.round);
    if (r === undefined) {
      r = index.size;
      index.set(g.round, r);
    }
    return r;
  });
  return { roundOf, count: index.size };
};

/**
 * The data's marginal under V = σ²W⁻¹ + per session `sessionVar[g]` 11ᵀ + per round `roundVar[r]` 11ᵀ, by Sherman–Morrison
 * per session, then per round: `a` = XᵀV⁻¹X, `b` = XᵀV⁻¹y, `c` = yᵀV⁻¹y, `logDet` = log det V less the noise's own
 * (constant) part; per round its `g` = XᵀV_r⁻¹1 and `h` = yᵀV_r⁻¹1 and `q` = 1ᵀV_r⁻¹1 with its session levels integrated
 * out, before its own level (for the levels' posterior modes).
 */
export const linearMarginal = (
  s: LinearStat,
  p: number,
  sigma: number,
  sessionVar: ArrayLike<number>,
  roundVar: ArrayLike<number>,
  roundOf: readonly number[],
  roundCount: number,
): { a: number[][]; b: number[]; c: number; logDet: number; rounds: RoundSums } => {
  const inv2 = 1 / (sigma * sigma);
  // the sessions' part summed over every group; the rounds' own sums kept per round for their level
  const a = zeroMatrix(p);
  const b = zeros(p);
  let c = 0;
  let logDet = 0;
  const g = new Float64Array(roundCount * p);
  const h = new Float64Array(roundCount);
  const q = new Float64Array(roundCount);
  const groups = s.groups;
  for (let gi = 0; gi < groups.length; gi++) {
    const grp = groups[gi] as LinearGroup;
    const ri = roundOf[gi] as number;
    const ratio = (sessionVar[gi] as number) * inv2;
    const shrinkS = 1 / (1 + ratio * grp.sw);
    const cS = ratio * shrinkS;
    const off = ri * p;
    for (let j = 0; j < p; j++) {
      const xj = grp.xtw1[j] as number;
      const row = a[j] as number[];
      const grow = grp.xtwx[j] as readonly number[];
      for (let k = 0; k < p; k++) row[k] = (row[k] as number) + inv2 * ((grow[k] as number) - cS * xj * (grp.xtw1[k] as number));
      b[j] = (b[j] as number) + inv2 * ((grp.xtwy[j] as number) - cS * xj * grp.ytw1);
      g[off + j] = (g[off + j] as number) + inv2 * xj * shrinkS;
    }
    c += inv2 * (grp.ytwy - cS * grp.ytw1 * grp.ytw1);
    h[ri] = (h[ri] as number) + inv2 * grp.ytw1 * shrinkS;
    q[ri] = (q[ri] as number) + inv2 * grp.sw * shrinkS;
    logDet += Math.log(1 + ratio * grp.sw);
  }
  for (let ri = 0; ri < roundCount; ri++) {
    const w2 = roundVar[ri] as number;
    const qr = q[ri] as number;
    const hr = h[ri] as number;
    const cW = w2 / (1 + w2 * qr);
    const off = ri * p;
    for (let j = 0; j < p; j++) {
      const row = a[j] as number[];
      const gj = g[off + j] as number;
      for (let k = 0; k < p; k++) row[k] = (row[k] as number) - cW * gj * (g[off + k] as number);
      b[j] = (b[j] as number) - cW * gj * hr;
    }
    c -= cW * hr * hr;
    logDet += Math.log(1 + w2 * qr);
  }
  return { a, b, c, logDet, rounds: { g, h, q } };
};

const marginal = (s: LinearStat, p: number, { sigma, tauS, tauW }: LinearOptions): { a: number[][]; b: number[] } => {
  const { roundOf, count } = roundIndex(s);
  const sessionVar = new Float64Array(s.groups.length).fill(tauS * tauS);
  const roundVar = new Float64Array(count).fill(tauW * tauW);
  const m = linearMarginal(s, p, sigma, sessionVar, roundVar, roundOf, count);
  return { a: m.a, b: m.b };
};

const PENALTY_ITERATIONS = 200;
const PENALTY_TOLERANCE = 1e-12;

/**
 * The penalised solve of `a β = b` with one penalty per coefficient toward its prior: normal (`nu` undefined or ∞), or
 * Student-t with ν (scale prior_j.sd), the scale mixture iteratively reweighted to its fixed point, each coefficient's
 * weight `(ν + 1) / (ν + r²)`, `r` its deviation from the prior in prior sds; applied once inside the solve, so ties the
 * data hold (`Σ C_c = 0`) hold (review K6). `cov` the inverse of the final penalised precision.
 */
export const penalisedSolve = (a: readonly (readonly number[])[], b: readonly number[], priors: readonly Prior[], nu?: number): LinearEstimate => {
  const p = priors.length;
  const lambda = new Float64Array(p).fill(1);
  const tDev = nu !== undefined && Number.isFinite(nu);
  let cov: number[][] = [];
  let beta: number[] = [];
  for (let it = 0; it < PENALTY_ITERATIONS; it++) {
    const m = a.map((row) => [...row]);
    const v = [...b];
    priors.forEach((pr, j) => {
      const precision = (lambda[j] as number) / (pr.sd * pr.sd);
      (m[j] as number[])[j] = ((m[j] as number[])[j] as number) + precision;
      v[j] = (v[j] as number) + pr.mean * precision;
    });
    cov = invertSymmetric(m);
    beta = multiply(cov, v);
    if (!tDev) break;
    let change = 0;
    priors.forEach((pr, j) => {
      const next = ((nu as number) + 1) / ((nu as number) + (((beta[j] as number) - pr.mean) / pr.sd) ** 2);
      change = Math.max(change, Math.abs(next - (lambda[j] as number)));
      lambda[j] = next;
    });
    if (change < PENALTY_TOLERANCE) break;
  }
  return { beta, cov, spread: cov.map((row, j) => Math.sqrt(row[j] as number)) };
};

export const linear: LinearFamily = {
  empty: EMPTY,
  of: (rows, round) => {
    const first = rows[0];
    if (first === undefined) return EMPTY;
    const p = first.x.length;
    if (p < 1) throw new Error('linear: a row without covariates');
    return { p, groups: [groupOf(rows, round, p)] };
  },
  combine: (a, b) => {
    if (b.groups.length === 0) return a;
    if (a.groups.length === 0) return b;
    if (a.p !== b.p) throw new Error('linear: combining statistics of different width');
    return { p: a.p, groups: [...a.groups, ...b.groups] };
  },
  subtract: (a, b) => {
    if (b.groups.length === 0) return a;
    if (a.p !== b.p) throw new Error('linear: subtracting a statistic of another width');
    const groups = dropTail(a.groups, b.groups);
    return groups.length === 0 ? EMPTY : { p: a.p, groups };
  },
  discount: (s, factor) => (factor === 1 ? s : { p: s.p, groups: s.groups.map((g) => scaled(g, factor)) }),
  estimate: (s, priors, options) => {
    const p = priors.length;
    if (s.groups.length > 0 && s.p !== p) throw new Error('linear: one prior per coefficient');
    const { a, b } = s.groups.length > 0 ? marginal(s, p, options) : { a: zeroMatrix(p), b: zeros(p) };
    return penalisedSolve(a, b, priors, options.nu);
  },
};

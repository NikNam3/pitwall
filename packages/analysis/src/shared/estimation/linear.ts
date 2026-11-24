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

/** One round's marginal sums (session levels integrated out), before its own level: Σ_s over its sessions. */
type RoundSums = { a: number[][]; b: number[]; g: number[]; h: number; q: number };

/**
 * The marginal precision `XᵀV⁻¹X` and `XᵀV⁻¹y` of the data, V = σ²W⁻¹ + τ_S² (per session 11ᵀ) + τ_W² (per round 11ᵀ),
 * by Sherman–Morrison per session, then per round.
 */
const marginal = (s: LinearStat, p: number, { sigma, tauS, tauW }: LinearOptions): { a: number[][]; b: number[] } => {
  const inv2 = 1 / (sigma * sigma);
  const ratio = (tauS * tauS) / (sigma * sigma);
  const rounds = new Map<string, RoundSums>();
  for (const grp of s.groups) {
    let r = rounds.get(grp.round);
    if (r === undefined) {
      r = { a: zeroMatrix(p), b: zeros(p), g: zeros(p), h: 0, q: 0 };
      rounds.set(grp.round, r);
    }
    const shrinkS = 1 / (1 + ratio * grp.sw);
    const cS = ratio * shrinkS;
    for (let j = 0; j < p; j++) {
      const xj = grp.xtw1[j] as number;
      const row = r.a[j] as number[];
      const grow = grp.xtwx[j] as readonly number[];
      for (let k = 0; k < p; k++) row[k] = (row[k] as number) + inv2 * ((grow[k] as number) - cS * xj * (grp.xtw1[k] as number));
      r.b[j] = (r.b[j] as number) + inv2 * ((grp.xtwy[j] as number) - cS * xj * grp.ytw1);
      r.g[j] = (r.g[j] as number) + inv2 * xj * shrinkS;
    }
    r.h += inv2 * grp.ytw1 * shrinkS;
    r.q += inv2 * grp.sw * shrinkS;
  }
  const a = zeroMatrix(p);
  const b = zeros(p);
  const w2 = tauW * tauW;
  for (const r of rounds.values()) {
    const cW = w2 / (1 + w2 * r.q);
    for (let j = 0; j < p; j++) {
      const row = a[j] as number[];
      const rrow = r.a[j] as number[];
      for (let k = 0; k < p; k++) row[k] = (row[k] as number) + (rrow[k] as number) - cW * (r.g[j] as number) * (r.g[k] as number);
      b[j] = (b[j] as number) + (r.b[j] as number) - cW * (r.g[j] as number) * r.h;
    }
  }
  return { a, b };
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
    priors.forEach((pr, j) => {
      const precision = 1 / (pr.sd * pr.sd);
      (a[j] as number[])[j] = ((a[j] as number[])[j] as number) + precision;
      b[j] = (b[j] as number) + pr.mean * precision;
    });
    const cov = invertSymmetric(a);
    return { beta: multiply(cov, b), cov, spread: cov.map((row, j) => Math.sqrt(row[j] as number)) };
  },
};

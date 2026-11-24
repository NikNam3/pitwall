// Values per race-length setting (R68, R74; reviews K2, L5, M2, M7, N3): each setting's value pulled toward the
// pooled value; the parent enters once, on the pooled value.
import type { RaceLength } from '@pitwall/domain';
import { invertSymmetric } from './matrix.ts';
import { logStudent } from './quadrature.ts';
import { rateSessionLog, type RateSession } from './rate-level.ts';
import { gridPosterior, tauLogLik, type TauPosterior } from './tau.ts';
import type { Prior, TauPrior } from './types.ts';

const MAX_ITERATIONS = 200;
const TOLERANCE = 1e-12;
/** The rate form's log-rate grid. */
const RATE_GRID = 801;
/** `raceLengthBetween`'s grid points. */
const BETWEEN_GRID = 401;

type Matrix = number[][];

const add = (a: Matrix, b: Matrix): Matrix => a.map((row, i) => row.map((v, j) => v + ((b[i] as number[])[j] as number)));
const sub = (a: Matrix, b: Matrix): Matrix => a.map((row, i) => row.map((v, j) => v - ((b[i] as number[])[j] as number)));
const mul = (a: Matrix, b: Matrix): Matrix =>
  a.map((row) => (b[0] as number[]).map((_, j) => row.reduce((s, v, k) => s + v * ((b[k] as number[])[j] as number), 0)));
const mulV = (a: Matrix, v: readonly number[]): number[] => a.map((row) => row.reduce((s, x, j) => s + x * (v[j] as number), 0));
const diag = (v: readonly number[]): Matrix => v.map((x, i) => v.map((_, j) => (i === j ? x : 0)));
const symmetric = (m: Matrix): Matrix => m.map((row, i) => row.map((v, j) => (v + ((m[j] as number[])[i] as number)) / 2));

const checkUnique = (rls: readonly RaceLength[]): void => {
  if (new Set(rls).size !== rls.length) throw new Error('settingPool: one group per setting');
};

/**
 * The block form: a vector with its covariance shrunk jointly (E4's fuelEffect and evolution); `between` per element.
 * Each setting's value `θ_rl = θ + b_rl`, `b_rl` multivariate Student-t (ν, scale diag(between²)), its data-only
 * likelihood `N(value; θ_rl, cov)`; θ ~ the prior, once. The scale mixture's weight `(ν + p) / (ν + r²)` of each setting
 * from its deviation's posterior mode (r² its Mahalanobis length in the between scale), iterated to the fixed point.
 */
export const settingPoolBlock = (
  bySetting: readonly { rl: RaceLength; value: number[]; cov: number[][] }[],
  prior: readonly Prior[],
  between: readonly number[],
  nu: number,
): {
  pooled: { value: number[]; cov: number[][] };
  bySetting: Record<RaceLength, { value: number[]; cov: number[][] }>;
} => {
  checkUnique(bySetting.map((g) => g.rl));
  const p = prior.length;
  const priorPrecision = diag(prior.map((pr) => 1 / (pr.sd * pr.sd)));
  const priorRhs = prior.map((pr) => pr.mean / (pr.sd * pr.sd));
  const b2 = between.map((b) => b * b);
  const lambda = bySetting.map(() => 1);
  const heavy = Number.isFinite(nu);
  let precision = priorPrecision;
  let mean = prior.map((pr) => pr.mean);
  let m: Matrix[] = [];
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    // each setting's marginal precision about θ: (cov + B / λ)⁻¹
    m = bySetting.map((g, k) => invertSymmetric(add(g.cov, diag(b2.map((v) => v / (lambda[k] as number))))));
    precision = priorPrecision;
    let rhs = [...priorRhs];
    bySetting.forEach((g, k) => {
      precision = add(precision, m[k] as Matrix);
      const mv = mulV(m[k] as Matrix, g.value);
      rhs = rhs.map((v, j) => v + (mv[j] as number));
    });
    mean = mulV(invertSymmetric(precision), rhs);
    if (!heavy) break;
    let change = 0;
    bySetting.forEach((g, k) => {
      // the deviation's mode b̂ = (B / λ) M (value − θ̂)
      const mr = mulV(m[k] as Matrix, g.value.map((v, j) => v - (mean[j] as number)));
      let r2 = 0;
      for (let j = 0; j < p; j++) {
        if ((b2[j] as number) === 0) continue;
        const bj = ((b2[j] as number) / (lambda[k] as number)) * (mr[j] as number);
        r2 += (bj * bj) / (b2[j] as number);
      }
      const next = (nu + p) / (nu + r2);
      change = Math.max(change, Math.abs(next - (lambda[k] as number)));
      lambda[k] = next;
    });
    if (change < TOLERANCE) break;
  }
  const pooledCov = symmetric(invertSymmetric(precision));
  const out = {} as Record<RaceLength, { value: number[]; cov: number[][] }>;
  bySetting.forEach((g, k) => {
    // θ from the prior and every other setting, then this setting's value from it (its b at its weight) and its data
    const othersPrecision = sub(precision, m[k] as Matrix);
    const othersCov = invertSymmetric(othersPrecision);
    const pm = mulV(precision, mean);
    const mv = mulV(m[k] as Matrix, g.value);
    const othersMean = mulV(
      othersCov,
      pm.map((v, j) => v - (mv[j] as number)),
    );
    const c = add(othersCov, diag(b2.map((v) => v / (lambda[k] as number))));
    const gain = mul(c, invertSymmetric(add(c, g.cov)));
    const value = othersMean.map((v, j) => v + (mulV(gain, g.value.map((x, i) => x - (othersMean[i] as number)))[j] as number));
    out[g.rl] = { value, cov: symmetric(sub(c, mul(gain, c))) };
  });
  return { pooled: { value: mean, cov: pooledCov }, bySetting: out };
};

/**
 * The pooled value and each setting's from each setting group's data-only likelihood (a flat-prior estimate ± se, never
 * a group posterior), pooled under the given `between` (Student-t, ν); the parent enters once, on the pooled value; no
 * session counts twice. The block form with one element.
 */
export const settingPool = (
  bySetting: readonly { rl: RaceLength; value: number; se: number }[],
  prior: Prior,
  between: number,
  nu: number,
): { pooled: { value: number; sd: number }; bySetting: Record<RaceLength, { value: number; sd: number }> } => {
  const r = settingPoolBlock(
    bySetting.map((g) => ({ rl: g.rl, value: [g.value], cov: [[g.se * g.se]] })),
    [prior],
    [between],
    nu,
  );
  const out = {} as Record<RaceLength, { value: number; sd: number }>;
  for (const g of bySetting) {
    const s = r.bySetting[g.rl];
    out[g.rl] = { value: s.value[0] as number, sd: Math.sqrt((s.cov[0] as number[])[0] as number) };
  }
  return { pooled: { value: r.pooled.value[0] as number, sd: Math.sqrt((r.pooled.cov[0] as number[])[0] as number) }, bySetting: out };
};

/** A discrete distribution's mean and sd on an even grid. */
const moments = (xs: readonly number[], logW: readonly number[]): { mean: number; sd: number } => {
  const max = Math.max(...logW);
  let sw = 0;
  let m1 = 0;
  let m2 = 0;
  xs.forEach((x, i) => {
    const w = Math.exp((logW[i] as number) - max);
    sw += w;
    m1 += w * x;
    m2 += w * x * x;
  });
  const mean = m1 / sw;
  return { mean, sd: Math.sqrt(Math.max(0, m2 / sw - mean * mean)) };
};

const logSum = (xs: readonly number[]): number => {
  const max = Math.max(...xs);
  if (!Number.isFinite(max)) return max;
  return max + Math.log(xs.reduce((s, x) => s + Math.exp(x - max), 0));
};

/**
 * The rate form: each setting's per-session counts with that setting's τs (`rateLevel`'s likelihood, never total
 * counts; review M7), integrated on the log-rate (R43), finite for a setting with zero events. On one even log-rate
 * grid: each setting's data-only likelihood of its log-rate (each session's level integrated out by `rateLevel`'s
 * Laplace step), the pooled log-rate θ ~ the prior once, each setting's `θ_rl − θ` Student-t (ν, scale `between`).
 */
export const settingPoolRate = (
  bySetting: readonly {
    rl: RaceLength;
    sessions: readonly { events: number; exposure: number; weight: number }[];
    tau: { round: number; session: number };
  }[],
  prior: { logMean: number; logSd: number },
  between: number,
  nu: number,
): {
  pooled: { logMean: number; logSd: number };
  bySetting: Record<RaceLength, { logMean: number; logSd: number }>;
} => {
  checkUnique(bySetting.map((g) => g.rl));
  const out = {} as Record<RaceLength, { logMean: number; logSd: number }>;
  if (bySetting.length === 0) return { pooled: { logMean: prior.logMean, logSd: prior.logSd }, bySetting: out };
  // the grid: the prior's ± 4 sds and each setting's crude log-rate ± (4 between + 3)
  const centres = bySetting.map((g) => {
    let k = 0;
    let e = 0;
    for (const s of g.sessions) {
      k += s.weight * s.events;
      e += s.weight * s.exposure;
    }
    return e > 0 ? Math.log((k + 0.5) / e) : prior.logMean;
  });
  const reach = 4 * between + 3;
  const lo = Math.min(prior.logMean - 4 * prior.logSd, ...centres.map((c) => c - reach));
  const hi = Math.max(prior.logMean + 4 * prior.logSd, ...centres.map((c) => c + reach));
  const n = RATE_GRID;
  const step = (hi - lo) / (n - 1);
  const theta = Array.from({ length: n }, (_, j) => lo + j * step);
  // each setting's data-only log-likelihood of its log-rate
  const like = bySetting.map((g) => {
    const scale = Math.hypot(g.tau.round, g.tau.session);
    const d = new Float64Array(g.sessions.length);
    return theta.map((t) => {
      let ll = 0;
      g.sessions.forEach((s, i) => {
        ll += rateSessionLog(t, s as RateSession, scale, nu, d, i);
      });
      return ll;
    });
  });
  // the between kernel by grid offset, each θ's column normalised over the grid
  const kernel = Array.from({ length: 2 * n - 1 }, (_, o) => logStudent((o - (n - 1)) * step, between, nu));
  const logNorm = theta.map((_, mIdx) => logSum(theta.map((__, j) => kernel[j - mIdx + n - 1] as number)));
  // each setting's message to θ: log ∫ L(θ_rl) K(θ_rl | θ) dθ_rl
  const messages = like.map((l) => {
    const max = Math.max(...l);
    const lw = l.map((v) => Math.exp(v - max));
    return theta.map((_, mIdx) => {
      let s = 0;
      for (let j = 0; j < n; j++) s += (lw[j] as number) * Math.exp((kernel[j - mIdx + n - 1] as number) - (logNorm[mIdx] as number));
      return max + Math.log(s);
    });
  });
  const logPrior = theta.map((t) => -0.5 * ((t - prior.logMean) / prior.logSd) ** 2);
  const logPost = theta.map((_, mIdx) => (logPrior[mIdx] as number) + messages.reduce((s, msg) => s + (msg[mIdx] as number), 0));
  const pooled = moments(theta, logPost);
  bySetting.forEach((g, k) => {
    // θ from the prior and every other setting, then θ_rl from it and this setting's data
    const cavity = logPost.map((v, mIdx) => v - ((messages[k] as number[])[mIdx] as number) - (logNorm[mIdx] as number));
    const max = Math.max(...cavity);
    const cw = cavity.map((v) => Math.exp(v - max));
    const l = like[k] as number[];
    const logQ = theta.map((_, j) => {
      let s = 0;
      for (let mIdx = 0; mIdx < n; mIdx++) s += (cw[mIdx] as number) * Math.exp(kernel[j - mIdx + n - 1] as number);
      return (l[j] as number) + Math.log(s);
    });
    const r = moments(theta, logQ);
    out[g.rl] = { logMean: r.mean, logSd: r.sd };
  });
  return { pooled: { logMean: pooled.mean, logSd: pooled.sd }, bySetting: out };
};

/**
 * Review M2: `<key>.raceLengthBetween`, a population value, learned once over every profile of the key from each
 * profile's data-only setting estimates (grid on log scale, neutral weak prior). Never per profile. Each profile's
 * settings deviate from a base of its own (flat, integrated out) by `between` (Student-t, ν): `tauPosterior`'s
 * likelihood per profile, their product on one grid.
 */
export const raceLengthBetween = (
  byProfile: readonly (readonly { rl: RaceLength; value: number; se: number }[])[],
  prior: TauPrior,
  nu: number,
): TauPosterior => {
  const groups = byProfile.filter((p) => p.length >= 2).map((p) => p.map((g) => ({ y: g.value, v: g.se * g.se })));
  return gridPosterior(
    (lt) => {
      const tau = Math.exp(lt);
      let s = 0;
      for (const g of groups) s += tauLogLik(g, tau, nu);
      return s;
    },
    prior,
    BETWEEN_GRID,
  );
};

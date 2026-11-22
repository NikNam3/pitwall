// The normal family (race-model math §8.2): `(n, mean, M2)` merged by Chan–Golub–LeVeque; a precision-weighted mean
// with a Student-t predictive.
import { known, unknown, type Known } from '@pitwall/domain';
import { shrink } from './shrink.ts';
import type { Mergeable, Prior } from './types.ts';

/** `n` observations (a discounted statistic may hold a fractional n), their mean and their sum of squared deviations. */
export type NormalStat = { n: number; mean: number; m2: number };
/** One observation's sd with the degrees of freedom it rests on (`Infinity`: known exactly). */
export type Sigma = { value: number; df: number };
/**
 * `value ± spread`: the mean shrunk toward the prior (`shrink(mean, σ/√n, prior.mean, prior.sd)`, the prior itself with
 * n = 0); `predictive`: the scale of a new observation's Student-t, `√(σ² + spread²)`; `df` = `sigma.df`.
 */
export type NormalEstimate = { value: number; spread: number; predictive: number; df: number };

export type NormalFamily = Mergeable<NormalStat> & {
  /** The statistic of raw values. */
  of(xs: readonly number[]): NormalStat;
  /** The sample's own σ = √(M2 / (n − 1)) with df n − 1; `unknown('insufficientData')` with n < 2. `at` is 0. */
  sigma(s: NormalStat): Known<Sigma>;
  /** `sigma`: the sample's own (`normal.sigma`) or another estimator's (σ_stop, math §8.3). */
  estimate(s: NormalStat, prior: Prior, sigma: Sigma): NormalEstimate;
};

const EMPTY: NormalStat = { n: 0, mean: 0, m2: 0 };
/** Below this share of the larger count a difference of counts is rounding: the statistic is empty. */
const N_EPS = 1e-9;

const combine = (a: NormalStat, b: NormalStat): NormalStat => {
  if (b.n === 0) return a;
  if (a.n === 0) return b;
  const n = a.n + b.n;
  const delta = b.mean - a.mean;
  return { n, mean: a.mean + (delta * b.n) / n, m2: a.m2 + b.m2 + (delta * delta * a.n * b.n) / n };
};

const subtract = (c: NormalStat, b: NormalStat): NormalStat => {
  if (b.n === 0) return c;
  const n = c.n - b.n;
  const eps = N_EPS * Math.max(1, c.n);
  if (n < -eps) throw new Error('normal: subtracting more than the statistic holds');
  if (n <= eps) return EMPTY;
  const mean = (c.n * c.mean - b.n * b.mean) / n;
  const delta = b.mean - mean;
  const m2 = c.m2 - b.m2 - (delta * delta * n * b.n) / c.n;
  return { n, mean, m2: Math.max(0, m2) };
};

export const normal: NormalFamily = {
  empty: EMPTY,
  of: (xs) => {
    // Welford
    let n = 0;
    let mean = 0;
    let m2 = 0;
    for (const x of xs) {
      n += 1;
      const d = x - mean;
      mean += d / n;
      m2 += d * (x - mean);
    }
    return n === 0 ? EMPTY : { n, mean, m2 };
  },
  combine,
  subtract,
  discount: (s, factor) => (s.n === 0 ? s : { n: s.n * factor, mean: s.mean, m2: s.m2 * factor }),
  sigma: (s) => (s.n < 2 ? unknown('insufficientData') : known({ value: Math.sqrt(s.m2 / (s.n - 1)), df: s.n - 1 }, 0)),
  estimate: (s, prior, sigma) => {
    const own = s.n > 0 ? shrink(s.mean, sigma.value / Math.sqrt(s.n), prior.mean, prior.sd) : { value: prior.mean, spread: prior.sd };
    return { value: own.value, spread: own.spread, predictive: Math.hypot(sigma.value, own.spread), df: sigma.df };
  },
};

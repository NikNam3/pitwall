// The normal family (race-model math §8.2): `(n, mean, M2)` merged by Chan–Golub–LeVeque; a precision-weighted mean
// with a Student-t predictive. M2 test phase: stub.
import type { Known } from '@pitwall/domain';
import { notImplemented, type Mergeable, type Prior } from './types.ts';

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

export const normal: NormalFamily = {
  empty: { n: 0, mean: 0, m2: 0 },
  of: notImplemented,
  combine: notImplemented,
  subtract: notImplemented,
  discount: notImplemented,
  sigma: notImplemented,
  estimate: notImplemented,
};

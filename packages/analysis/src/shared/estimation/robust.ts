// The robust-centre family (race-model math §8.2, research 26 §7b.5): the raw values (tens per slice), mergeable where a
// median is not; a Huber centre whose cutoff comes from the value's noise scale, shrunk toward the prior.
// M2 test phase: stub.
import { notImplemented, type Mergeable, type Prior } from './types.ts';

/** One raw value `x` with its weight `w` (1 when measured; a discount lowers it). */
export type RobustValue = { x: number; w: number };
/** The raw values in the order combined. */
export type RobustStat = readonly RobustValue[];

/**
 * `centre`: the Huber M-estimate of location of the values alone (weights `w_i · min(1, c / |x_i − centre|)`,
 * c = `k · scale`, k = 1.345 by default; iterated from the weighted median to convergence); `nEff` = Σ of those weights;
 * `value ± spread` = `shrink(centre, scale / √nEff, prior.mean, prior.sd)`. No value: `centre` = prior.mean, `nEff` 0,
 * the prior itself.
 */
export type RobustEstimate = { value: number; spread: number; centre: number; nEff: number };

export type RobustFamily = Mergeable<RobustStat> & {
  /**
   * The statistic of raw values, weight 1 each. `combine` concatenates; `subtract(a, b)` removes b's values from the end
   * of a (throws unless they are a's last ones, equal); `discount(s, f)`: every weight × f.
   */
  of(xs: readonly number[]): RobustStat;
  /** `scale`: one value's noise sd (σ_stop, from its own estimator, math §8.3), > 0. */
  estimate(s: RobustStat, prior: Prior, scale: number, k?: number): RobustEstimate;
};

export const robust: RobustFamily = {
  empty: [],
  of: notImplemented,
  combine: notImplemented,
  subtract: notImplemented,
  discount: notImplemented,
  estimate: notImplemented,
};

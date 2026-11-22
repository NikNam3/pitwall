// The robust-centre family (race-model math §8.2, research 26 §7b.5): the raw values (tens per slice), mergeable where a
// median is not; a Huber centre whose cutoff comes from the value's noise scale, shrunk toward the prior.
import { dropTail } from './matrix.ts';
import { shrink } from './shrink.ts';
import type { Mergeable, Prior } from './types.ts';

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

/** Huber's tuning constant: 95 % efficiency at the normal. */
const HUBER_K = 1.345;
const MAX_ITERATIONS = 200;
const TOLERANCE = 1e-12;

/** The weighted median: the first value (in order) at which the cumulative weight reaches half the total. */
const weightedMedian = (s: RobustStat, total: number): number => {
  const sorted = [...s].sort((a, b) => a.x - b.x);
  let cum = 0;
  for (const v of sorted) {
    cum += v.w;
    if (cum >= total / 2) return v.x;
  }
  return (sorted[sorted.length - 1] as RobustValue).x;
};

/** The Huber weights of every value about `centre`. */
const huberWeights = (s: RobustStat, centre: number, c: number): number[] =>
  s.map((v) => {
    const r = Math.abs(v.x - centre);
    return r <= c ? v.w : (v.w * c) / r;
  });

export const robust: RobustFamily = {
  empty: [],
  of: (xs) => xs.map((x) => ({ x, w: 1 })),
  combine: (a, b) => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a, b) => dropTail(a, b),
  discount: (s, factor) => (factor === 1 ? s : s.map((v) => ({ x: v.x, w: v.w * factor }))),
  estimate: (s, prior, scale, k = HUBER_K) => {
    const total = s.reduce((sum, v) => sum + v.w, 0);
    if (s.length === 0 || total <= 0) return { value: prior.mean, spread: prior.sd, centre: prior.mean, nEff: 0 };
    const c = k * scale;
    let centre = weightedMedian(s, total);
    let weights = huberWeights(s, centre, c);
    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const sw = weights.reduce((sum, w) => sum + w, 0);
      const next = weights.reduce((sum, w, j) => sum + w * (s[j] as RobustValue).x, 0) / sw;
      const moved = Math.abs(next - centre);
      centre = next;
      weights = huberWeights(s, centre, c);
      if (moved <= TOLERANCE * (1 + Math.abs(centre))) break;
    }
    const nEff = weights.reduce((sum, w) => sum + w, 0);
    const own = shrink(centre, scale / Math.sqrt(nEff), prior.mean, prior.sd);
    return { value: own.value, spread: own.spread, centre, nEff };
  },
};

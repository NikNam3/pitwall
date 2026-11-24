// The shapes every statistic family shares (race-model math §8.1, §8.2): a mergeable statistic and a prior.

/** A value's parent with its spread (math §4.3): `mean ± sd`, sd > 0 (a very large sd = nothing known). */
export type Prior = { mean: number; sd: number };

/** A log-normal prior on a between-group spread τ (math §4.3): `log τ ~ N(logMean, logSd²)`. */
export type TauPrior = { logMean: number; logSd: number };

/**
 * A mergeable statistic (math §8.1): what `measure` folds one session's slices into. Every family is exact under these:
 * - `combine` is associative and `combine(empty, a) = a = combine(a, empty)`;
 * - `subtract(combine(a, b), b) = a` (leave one session out; `b` must be part of its first argument, else a bug: throws);
 * - `discount(s, factor)`, factor in (0, 1]: every observation's weight × factor (age weights and layer boundaries, math §9.6);
 *   `discount(s, 1) = s` and `discount(combine(a, b), f) = combine(discount(a, f), discount(b, f))`.
 * No family reads a read value here (C31): a statistic is a pure fold over raw projection entries.
 */
export type Mergeable<S> = {
  readonly empty: S;
  combine(a: S, b: S): S;
  subtract(a: S, b: S): S;
  discount(s: S, factor: number): S;
};

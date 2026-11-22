// The pooled-sessions family (race-model math §3.1, §8.2): per session the value's own estimate with its within-session
// variance; the value and its between-session τ (grid posterior, §4.3); the spread counts sessions, not laps.
// M2 test phase: stub.
import { notImplemented, type Mergeable, type Prior, type TauPrior } from './types.ts';
import type { TauGroup, TauPosterior } from './tau.ts';

/** One group per session (`y` its own estimate, `v` > 0 its within-session variance), in the order combined. */
export type PooledStat = readonly TauGroup[];

/**
 * τ = the median of `tauPosterior(groups, tauPrior)` (`tau` holds the whole posterior); the groups' mean weighted by
 * `1 / (v_i + τ²)` with SE² = `1 / Σ 1 / (v_i + τ²)`, shrunk toward the prior: `value ± spread` =
 * `shrink(mean, SE, prior.mean, prior.sd)` (the prior itself without a group); `predictive` = √(τ² + spread²), the
 * spread of the value in a new session; `df` = groups − 1 (0 without a group).
 */
export type PooledEstimate = { value: number; spread: number; tau: TauPosterior; predictive: number; df: number };

export type PooledFamily = Mergeable<PooledStat> & {
  /**
   * `combine` concatenates; `subtract(a, b)` removes b's groups from the end of a (throws unless they are a's last ones,
   * equal); `discount(s, f)`: every group's weight × f, so `v / f`.
   */
  of(y: number, v: number): PooledStat;
  estimate(s: PooledStat, prior: Prior, tauPrior: TauPrior): PooledEstimate;
};

export const pooled: PooledFamily = {
  empty: [],
  of: notImplemented,
  combine: notImplemented,
  subtract: notImplemented,
  discount: notImplemented,
  estimate: notImplemented,
};

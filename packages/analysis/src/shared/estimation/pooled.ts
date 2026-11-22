// The pooled-sessions family (race-model math §3.1, §8.2): per session the value's own estimate with its within-session
// variance; the value and its between-session τ (grid posterior, §4.3); the spread counts sessions, not laps.
import { dropTail } from './matrix.ts';
import { shrink } from './shrink.ts';
import { tauPosterior, type TauGroup, type TauPosterior } from './tau.ts';
import type { Mergeable, Prior, TauPrior } from './types.ts';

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
  of: (y, v) => [{ y, v }],
  combine: (a, b) => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a, b) => dropTail(a, b),
  discount: (s, factor) => (factor === 1 ? s : s.map((g) => ({ y: g.y, v: g.v / factor }))),
  estimate: (s, prior, tauPrior) => {
    const tau = tauPosterior(s, tauPrior);
    const t2 = tau.median * tau.median;
    let own = { value: prior.mean, spread: prior.sd };
    if (s.length > 0) {
      let sw = 0;
      let swy = 0;
      for (const g of s) {
        const w = 1 / (g.v + t2);
        sw += w;
        swy += w * g.y;
      }
      own = shrink(swy / sw, Math.sqrt(1 / sw), prior.mean, prior.sd);
    }
    return { ...own, tau, predictive: Math.hypot(tau.median, own.spread), df: Math.max(0, s.length - 1) };
  },
};

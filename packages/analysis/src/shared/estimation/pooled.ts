// The pooled-sessions family (race-model math §3.1, §8.2, §9.6): per session the value's own estimate with its
// within-session variance and its age weight; the value and its round and session τ (Student-t levels, ν); the spread
// counts sessions, not laps.
import { dropTail } from './matrix.ts';
import type { TauGroup, TauPosterior } from './tau.ts';
import type { Mergeable, Prior, TauPrior } from './types.ts';

/** One session: its own estimate `y`, its within-session variance `v` > 0, its age weight `a` in (0, 1], its round. */
export type PooledGroup = TauGroup & { a: number; round: string };
/** One group per session, in the order combined. */
export type PooledStat = readonly PooledGroup[];

/**
 * The value from the groups with weights `w_i = a_i / (v_i + τ²)` (math §9.6; τ the session and round levels, t with
 * ν), shrunk toward the prior (the prior itself without a group); `tau` the session τ's posterior; `predictive` the
 * spread of the value in a new session; `df` = effective sessions − 1, effective sessions `(Σa_i)² / Σa_i²` (0 without a
 * group).
 */
export type PooledEstimate = { value: number; spread: number; tau: TauPosterior; predictive: number; df: number };

export type PooledFamily = Mergeable<PooledStat> & {
  /**
   * `of(y, v, round)`: one session, age weight 1. `combine` concatenates; `subtract(a, b)` removes b's groups from the
   * end of a (throws unless they are a's last ones, equal); `discount(s, a)`: every group's age weight × a (math §9.6).
   */
  of(y: number, v: number, round: string): PooledStat;
  estimate(s: PooledStat, prior: Prior, tau: { session: TauPrior; round: TauPrior }, nu: number): PooledEstimate & { tauRound: TauPosterior };
};

const stub = (): never => {
  throw new Error('M2b');
};

export const pooled: PooledFamily = {
  empty: [],
  of: stub,
  combine: (a, b) => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a, b) => dropTail(a, b),
  discount: stub,
  estimate: stub,
};

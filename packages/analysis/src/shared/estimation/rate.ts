// The rate family (race-model math §8.2): events over exposure; gamma–Poisson posterior, negative binomial predictive.
// M2 test phase: stub.
import { notImplemented, type Mergeable, type Prior } from './types.ts';

/** Events counted over an exposure (laps, or another declared unit). */
export type RateStat = { events: number; exposure: number };
/**
 * The posterior Gamma(`shape`, `rate`) of the rate: prior `mean ± sd` as Gamma(α = mean²/sd², β = mean/sd²), then
 * `shape = α + events`, `rate = β + exposure`; `value = shape / rate`, `spread = √shape / rate`.
 */
export type RateEstimate = { value: number; spread: number; shape: number; rate: number };

export type RateFamily = Mergeable<RateStat> & {
  of(events: number, exposure: number): RateStat;
  estimate(s: RateStat, prior: Prior): RateEstimate;
  /**
   * The count over `exposure` more: negative binomial with r = `shape`, p = `rate / (rate + exposure)`;
   * `mean = shape · exposure / rate`, `sd = √(mean · (1 + exposure / rate))`.
   */
  predictive(e: RateEstimate, exposure: number): { mean: number; sd: number };
};

export const rate: RateFamily = {
  empty: { events: 0, exposure: 0 },
  of: notImplemented,
  combine: notImplemented,
  subtract: notImplemented,
  discount: notImplemented,
  estimate: notImplemented,
  predictive: notImplemented,
};

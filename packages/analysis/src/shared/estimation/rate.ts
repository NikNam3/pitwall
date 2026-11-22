// The rate family (race-model math §8.2): events over exposure; gamma–Poisson posterior, negative binomial predictive.
import type { Mergeable, Prior } from './types.ts';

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

/** A difference below this share of the larger operand is rounding, not a negative count. */
const EPS = 1e-9;

/** `a − b`, never below 0; a clearly negative result is a bug (subtracting more than the statistic holds): throws. */
const minus = (a: number, b: number): number => {
  const d = a - b;
  if (d < -EPS * Math.max(1, Math.abs(a), Math.abs(b))) throw new Error('rate: subtracting more than the statistic holds');
  return Math.max(0, d);
};

export const rate: RateFamily = {
  empty: { events: 0, exposure: 0 },
  of: (events, exposure) => ({ events, exposure }),
  combine: (a, b) => ({ events: a.events + b.events, exposure: a.exposure + b.exposure }),
  subtract: (a, b) => ({ events: minus(a.events, b.events), exposure: minus(a.exposure, b.exposure) }),
  discount: (s, factor) => ({ events: s.events * factor, exposure: s.exposure * factor }),
  estimate: (s, prior) => {
    const alpha = (prior.mean * prior.mean) / (prior.sd * prior.sd);
    const beta = prior.mean / (prior.sd * prior.sd);
    const shape = alpha + s.events;
    const r = beta + s.exposure;
    return { value: shape / r, spread: Math.sqrt(shape) / r, shape, rate: r };
  },
  predictive: (e, exposure) => {
    const mean = (e.shape * exposure) / e.rate;
    return { mean, sd: Math.sqrt(mean * (1 + exposure / e.rate)) };
  },
};

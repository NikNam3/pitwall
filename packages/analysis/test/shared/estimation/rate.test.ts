// The rate family (race-model math §8.2): gamma–Poisson posterior, negative binomial predictive.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { rate, type RateStat } from '../../../src/shared/estimation/index.ts';
import { checkMergeableLaws, near } from './support.ts';

const stat = fc
  .record({ events: fc.integer({ min: 0, max: 50 }), exposure: fc.double({ min: 0, max: 500, noNaN: true }) })
  .map(({ events, exposure }) => rate.of(events, exposure));

const sameStat = (a: RateStat, b: RateStat): void => {
  expect(near(a.events, b.events, 1e-9), `events ${a.events} vs ${b.events}`).toBe(true);
  expect(near(a.exposure, b.exposure, 1e-9), `exposure ${a.exposure} vs ${b.exposure}`).toBe(true);
};

describe('rate', () => {
  it('of holds events and exposure; combine adds them', () => {
    expect(rate.of(3, 100)).toEqual({ events: 3, exposure: 100 });
    expect(rate.combine(rate.of(3, 100), rate.of(1, 50))).toEqual({ events: 4, exposure: 150 });
  });

  it('discount scales events and exposure', () => {
    expect(rate.discount(rate.of(4, 100), 0.5)).toEqual({ events: 2, exposure: 50 });
  });

  it('subtracting more than the statistic holds is a bug', () => {
    expect(() => rate.subtract(rate.of(1, 100), rate.of(3, 50))).toThrow();
    expect(() => rate.subtract(rate.of(3, 10), rate.of(1, 50))).toThrow();
  });

  it('estimate: prior 0.02 ± 0.02 is Gamma(1, 50); 3 events over 100 laps → Gamma(4, 150)', () => {
    const e = rate.estimate(rate.of(3, 100), { mean: 0.02, sd: 0.02 });
    expect(e.shape).toBeCloseTo(4, 12);
    expect(e.rate).toBeCloseTo(150, 12);
    expect(e.value).toBeCloseTo(4 / 150, 12);
    expect(e.spread).toBeCloseTo(2 / 150, 12);
  });

  it('estimate: no data gives the prior', () => {
    const e = rate.estimate(rate.empty, { mean: 0.05, sd: 0.01 });
    expect(e.value).toBeCloseTo(0.05, 12);
    expect(e.spread).toBeCloseTo(0.01, 12);
  });

  it('predictive: the negative binomial count over more exposure', () => {
    const e = rate.estimate(rate.of(3, 100), { mean: 0.02, sd: 0.02 });
    const p = rate.predictive(e, 50);
    expect(p.mean).toBeCloseTo(4 / 3, 12);
    expect(p.sd).toBeCloseTo(Math.sqrt((4 / 3) * (1 + 50 / 150)), 12);
    // overdispersed: wider than a Poisson of the same mean
    expect(p.sd).toBeGreaterThan(Math.sqrt(p.mean));
  });

  it('every law of a mergeable statistic holds (fast-check)', () => {
    checkMergeableLaws(rate, stat, sameStat);
  });
});

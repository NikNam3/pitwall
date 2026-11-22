// The pooled-sessions family (race-model math §3.1, §8.2): the value with its between-session τ; the spread counts
// sessions, not laps.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pooled, tauPosterior } from '../../../src/shared/estimation/index.ts';
import { checkMergeableLaws, exactly } from './support.ts';

const group = fc.record({ y: fc.double({ min: -5, max: 5, noNaN: true }), v: fc.double({ min: 0.001, max: 2, noNaN: true }) });
const stat = fc.array(group, { maxLength: 6 }).map((gs) => gs.reduce((s, g) => pooled.combine(s, pooled.of(g.y, g.v)), pooled.empty));

const TAU_PRIOR = { logMean: Math.log(0.4), logSd: 0.5 };

describe('pooled', () => {
  it('of is one session; combine lists the sessions in order', () => {
    expect(pooled.of(0.3, 0.01)).toEqual([{ y: 0.3, v: 0.01 }]);
    expect(pooled.combine(pooled.of(0.3, 0.01), pooled.of(-0.1, 0.04))).toEqual([
      { y: 0.3, v: 0.01 },
      { y: -0.1, v: 0.04 },
    ]);
  });

  it('discount divides each variance by the factor', () => {
    expect(pooled.discount(pooled.of(0.3, 0.01), 0.5)).toEqual([{ y: 0.3, v: 0.02 }]);
  });

  it('subtracting sessions the statistic does not end with is a bug', () => {
    expect(() => pooled.subtract(pooled.of(0.3, 0.01), pooled.of(0.2, 0.01))).toThrow();
  });

  it('no session gives the prior, τ from its own prior', () => {
    const e = pooled.estimate(pooled.empty, { mean: 1, sd: 0.5 }, TAU_PRIOR);
    expect(e.value).toBe(1);
    expect(e.spread).toBe(0.5);
    expect(e.df).toBe(0);
    expect(e.tau).toEqual(tauPosterior([], TAU_PRIOR));
    expect(e.predictive).toBeCloseTo(Math.hypot(e.tau.median, 0.5), 12);
  });

  it('the spread counts sessions, not laps (math §3.1)', () => {
    // six sessions, each known almost exactly, scattered by about 0.35 between them
    const ys = [0.3, -0.2, 0.5, -0.4, 0.1, -0.3];
    const s = ys.reduce((acc, y) => pooled.combine(acc, pooled.of(y, 1e-6)), pooled.empty);
    const e = pooled.estimate(s, { mean: 0, sd: 10 }, TAU_PRIOR);
    expect(e.tau).toEqual(tauPosterior(s, TAU_PRIOR));
    expect(Math.abs(e.value - 0)).toBeLessThan(0.05);
    expect(e.spread).toBeGreaterThan(0.1);
    expect(e.spread).toBeCloseTo(e.tau.median / Math.sqrt(6), 2);
    expect(e.predictive).toBeCloseTo(Math.hypot(e.tau.median, e.spread), 12);
    expect(e.df).toBe(5);
  });

  it('every law of a mergeable statistic holds (fast-check)', () => {
    checkMergeableLaws(pooled, stat, exactly);
  });
});

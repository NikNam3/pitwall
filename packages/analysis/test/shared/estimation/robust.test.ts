// The robust-centre family (race-model math §8.2): raw values, a Huber centre, shrunk toward the prior.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normal, robust, shrink } from '../../../src/shared/estimation/index.ts';
import { checkMergeableLaws, exactly } from './support.ts';

const stat = fc.array(fc.double({ min: -100, max: 100, noNaN: true }), { maxLength: 12 }).map((xs) => robust.of(xs));

/** Fourteen clean stops around 16.5 s (lane loss, research 26 §7b: robust SD 0.13–0.37 s). */
const CLEAN_STOPS = [16.2, 16.25, 16.3, 16.35, 16.4, 16.45, 16.5, 16.5, 16.55, 16.6, 16.65, 16.7, 16.75, 16.8];
const STOP_PRIOR = { mean: 17, sd: 2 };
const SIGMA_STOP = 0.3;

describe('robust', () => {
  it('of gives each raw value weight 1; combine lists them in order', () => {
    expect(robust.of([16.5, 17])).toEqual([
      { x: 16.5, w: 1 },
      { x: 17, w: 1 },
    ]);
    expect(robust.combine(robust.of([1]), robust.of([2]))).toEqual(robust.of([1, 2]));
  });

  it('discount scales every weight', () => {
    expect(robust.discount(robust.of([3]), 0.25)).toEqual([{ x: 3, w: 0.25 }]);
  });

  it('subtracting values the statistic does not end with is a bug', () => {
    expect(() => robust.subtract(robust.of([1, 2]), robust.of([1]))).toThrow();
  });

  it('values within the cutoff give the weighted mean, shrunk toward the prior', () => {
    const e = robust.estimate(robust.of([16, 17]), STOP_PRIOR, 1);
    expect(e.centre).toBeCloseTo(16.5, 9);
    expect(e.nEff).toBeCloseTo(2, 9);
    const s = shrink(16.5, 1 / Math.sqrt(2), STOP_PRIOR.mean, STOP_PRIOR.sd);
    expect(e.value).toBeCloseTo(s.value, 9);
    expect(e.spread).toBeCloseTo(s.spread, 9);
  });

  it('no value gives the prior', () => {
    const e = robust.estimate(robust.empty, STOP_PRIOR, SIGMA_STOP);
    expect(e).toEqual({ value: STOP_PRIOR.mean, spread: STOP_PRIOR.sd, centre: STOP_PRIOR.mean, nEff: 0 });
  });

  it('robust: two 116 s outliers among 16.5 s stops move the centre by < 0.1 s (research 26 §7b.5)', () => {
    const clean = robust.estimate(robust.of(CLEAN_STOPS), STOP_PRIOR, SIGMA_STOP);
    const dirty = robust.estimate(robust.of([...CLEAN_STOPS.slice(0, 7), 116, ...CLEAN_STOPS.slice(7), 118]), STOP_PRIOR, SIGMA_STOP);
    expect(Math.abs(clean.centre - 16.5)).toBeLessThan(0.05);
    expect(Math.abs(dirty.centre - clean.centre)).toBeLessThan(0.1);
    expect(Math.abs(dirty.value - clean.value)).toBeLessThan(0.1);
    // the outliers count for almost nothing
    expect(dirty.nEff - clean.nEff).toBeLessThan(0.1);
    // the plain mean does not hold (research 26 §7b.5)
    expect(normal.of([...CLEAN_STOPS, 116, 118]).mean - 16.5).toBeGreaterThan(10);
  });

  it('every law of a mergeable statistic holds (fast-check)', () => {
    checkMergeableLaws(robust, stat, exactly);
  });
});

// The normal family (race-model math §8.2): Chan–Golub–LeVeque merges, a shrunk mean, a Student-t predictive.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normal, type NormalStat } from '../../../src/shared/estimation/index.ts';
import { checkMergeableLaws, near } from './support.ts';

const values = fc.array(fc.double({ min: -1000, max: 1000, noNaN: true }), { maxLength: 20 });
const stat = values.map((xs) => normal.of(xs));

const sameStat = (a: NormalStat, b: NormalStat): void => {
  expect(near(a.n, b.n), `n ${a.n} vs ${b.n}`).toBe(true);
  if (a.n < 1e-9 && b.n < 1e-9) return;
  expect(near(a.mean, b.mean, 1e-6), `mean ${a.mean} vs ${b.mean}`).toBe(true);
  // values within ±1000: a merge's rounding stays far below 1e-5 absolute
  expect(Math.abs(a.m2 - b.m2) <= 1e-5 + 1e-7 * Math.max(Math.abs(a.m2), Math.abs(b.m2)), `m2 ${a.m2} vs ${b.m2}`).toBe(true);
};

describe('normal', () => {
  it('of: n, mean and the sum of squared deviations', () => {
    expect(normal.of([1, 2, 3, 4, 5])).toEqual({ n: 5, mean: 3, m2: 10 });
    expect(normal.of([])).toEqual(normal.empty);
  });

  it('combine merges two samples into the statistic of both', () => {
    sameStat(normal.combine(normal.of([1, 2]), normal.of([3, 4, 5])), normal.of([1, 2, 3, 4, 5]));
  });

  it('discount scales n and M2, keeps the mean', () => {
    sameStat(normal.discount(normal.of([1, 2, 3]), 0.5), { n: 1.5, mean: 2, m2: 1 });
  });

  it('subtracting more than the statistic holds is a bug', () => {
    expect(() => normal.subtract(normal.of([1]), normal.of([1, 2, 3]))).toThrow();
  });

  it('sigma: the sample sd with n − 1 degrees of freedom; unknown below two values', () => {
    const s = normal.sigma(normal.of([1, 2, 3, 4, 5]));
    expect(s.known).toBe(true);
    if (!s.known) return;
    expect(s.value.value).toBeCloseTo(Math.sqrt(2.5), 12);
    expect(s.value.df).toBe(4);
    expect(normal.sigma(normal.of([1]))).toEqual({ known: false, reason: 'insufficientData' });
  });

  it('estimate: the mean ± σ/√n under a vague prior, the predictive √(σ² + spread²), df from sigma', () => {
    const e = normal.estimate(normal.of([1, 2, 3, 4, 5]), { mean: 0, sd: 1e6 }, { value: Math.sqrt(2.5), df: 4 });
    expect(e.value).toBeCloseTo(3, 6);
    expect(e.spread).toBeCloseTo(Math.sqrt(0.5), 6);
    expect(e.predictive).toBeCloseTo(Math.sqrt(3), 6);
    expect(e.df).toBe(4);
  });

  it('estimate: no data gives the prior', () => {
    const e = normal.estimate(normal.empty, { mean: 7, sd: 2 }, { value: 3, df: Number.POSITIVE_INFINITY });
    expect(e.value).toBe(7);
    expect(e.spread).toBe(2);
    expect(e.predictive).toBeCloseTo(Math.sqrt(13), 12);
  });

  it('estimate: shrinks toward the prior by precision (math §4.3)', () => {
    // four values of mean 30 with σ 40 → se 20; prior 18 ± 5 → 18.7 ± 4.85
    const e = normal.estimate(normal.of([-10, 70, 30, 30]), { mean: 18, sd: 5 }, { value: 40, df: Number.POSITIVE_INFINITY });
    expect(e.value).toBeCloseTo(18.706, 3);
    expect(e.spread).toBeCloseTo(4.851, 3);
  });

  it('every law of a mergeable statistic holds (fast-check)', () => {
    checkMergeableLaws(normal, stat, sameStat);
  });
});

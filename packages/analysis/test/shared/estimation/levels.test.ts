// The levels of the session effect: the round's shift (math §3), the zero points (§6.1).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { levelsShift, sumToZero } from '../../../src/shared/estimation/index.ts';
import { FC, near } from './support.ts';

describe('levelsShift', () => {
  it('levelsShift(600, 50, 210, 440) = +110 ms, spread 190 ms (±1) (math §3, worked example)', () => {
    const r = levelsShift(600, 50, 210, 440);
    expect(Math.abs(r.shift - 110)).toBeLessThanOrEqual(1);
    expect(Math.abs(r.spread - 190)).toBeLessThanOrEqual(1);
  });

  it('a practice at T moves nothing and the spread stays below τ_W', () => {
    const r = levelsShift(0, 50, 210, 440);
    expect(r.shift).toBeCloseTo(0, 12);
    expect(r.spread).toBeLessThan(210);
  });
});

describe('sumToZero', () => {
  it('subtracts the mean', () => {
    const r = sumToZero([1, 2, 3]);
    expect(r[0]).toBeCloseTo(-1, 12);
    expect(r[1]).toBeCloseTo(0, 12);
    expect(r[2]).toBeCloseTo(1, 12);
  });

  it('subtracts the weighted mean', () => {
    const r = sumToZero([1, 2, 4], [1, 1, 2]);
    expect(r[0]).toBeCloseTo(-1.75, 12);
    expect(r[1]).toBeCloseTo(-0.75, 12);
    expect(r[2]).toBeCloseTo(1.25, 12);
  });

  it('an empty input gives []', () => {
    expect(sumToZero([])).toEqual([]);
  });

  it('weights of another length are a bug', () => {
    expect(() => sumToZero([1, 2], [1])).toThrow();
  });

  it('keeps every difference and makes the weighted sum 0', () => {
    const item = fc.record({ v: fc.double({ min: -100, max: 100, noNaN: true }), w: fc.double({ min: 0.1, max: 10, noNaN: true }) });
    fc.assert(
      fc.property(fc.array(item, { minLength: 1, maxLength: 12 }), (items) => {
        const values = items.map((i) => i.v);
        const weights = items.map((i) => i.w);
        const r = sumToZero(values, weights);
        expect(r).toHaveLength(values.length);
        const sum = r.reduce((s, x, i) => s + (weights[i] as number) * x, 0);
        expect(Math.abs(sum)).toBeLessThanOrEqual(1e-9 * (1 + weights.reduce((s, w) => s + w, 0) * 100));
        for (let i = 1; i < r.length; i++) {
          expect(near((r[i] as number) - (r[0] as number), (values[i] as number) - (values[0] as number), 1e-9)).toBe(true);
        }
      }),
      FC,
    );
  });
});

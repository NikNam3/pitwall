// Shrinkage toward a parent (race-model math §4.3).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { shrink } from '../../../src/shared/estimation/index.ts';
import { FC } from './support.ts';

describe('shrink', () => {
  it("shrink(30, 20, 18, 5) = 18.7 ± 4.85 (math §4.3: C0's loss per % toward the slick family)", () => {
    const r = shrink(30, 20, 18, 5);
    expect(r.value).toBeCloseTo(18.7, 1);
    expect(r.value).toBeCloseTo(18.706, 3);
    expect(r.spread).toBeCloseTo(4.85, 2);
  });

  it('a parent with an infinite spread leaves the own estimate', () => {
    expect(shrink(30, 20, 18, Number.POSITIVE_INFINITY)).toEqual({ value: 30, spread: 20 });
  });

  it('an own estimate with an infinite se gives the parent', () => {
    expect(shrink(30, Number.POSITIVE_INFINITY, 18, 5)).toEqual({ value: 18, spread: 5 });
  });

  it('the value lies between the own estimate and the parent, the spread below both', () => {
    const pos = fc.double({ min: 0.01, max: 100, noNaN: true });
    const x = fc.double({ min: -1000, max: 1000, noNaN: true });
    fc.assert(
      fc.property(x, pos, x, pos, (y, se, mu, tau) => {
        const r = shrink(y, se, mu, tau);
        expect(r.value).toBeGreaterThanOrEqual(Math.min(y, mu) - 1e-9);
        expect(r.value).toBeLessThanOrEqual(Math.max(y, mu) + 1e-9);
        expect(r.spread).toBeLessThanOrEqual(Math.min(se, tau) * (1 + 1e-12));
      }),
      FC,
    );
  });
});

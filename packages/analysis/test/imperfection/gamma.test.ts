// The gamma fit's degenerate case (race model Plan 2 E18; simulator switch IMX; C3): values all equal have no fit (the
// likelihood grows without bound in the shape), so `gammaFit` is undefined, also where floating-point rounding leaves
// log x̄ − mean log x a few ulps above 0 (7 × 0.7 gave a shape of 1.5e14 and a scale variance of 6e-30: a session
// observation of near-zero variance). `gammaFitOf` likewise from the sufficient statistics, also when they are what is
// left after a value is taken out (the secant's moved fits, `fitsOf`).
import { describe, expect, it } from 'vitest';
import { gammaFit, gammaFitOf } from '../../src/imperfection/gamma.ts';

const VALUES = [0.1, 0.7, 13.1, 77.3, 240.6, 1234.5];
const COUNTS = [2, 3, 5, 7, 10, 20];

describe('imperfection: the gamma fit of values all equal (C3)', () => {
  it('gammaFit of equal values is undefined', () => {
    const fitted: string[] = [];
    for (const x of VALUES) for (const n of COUNTS) if (gammaFit(Array<number>(n).fill(x)) !== undefined) fitted.push(`${n} × ${x}`);
    expect(fitted).toEqual([]);
  });

  it('gammaFitOf of equal values left after another value is taken out is undefined', () => {
    const fitted: string[] = [];
    for (const x of VALUES) {
      for (const n of COUNTS) {
        const other = x * 3.7;
        const xs = [other, ...Array<number>(n).fill(x)];
        let sum = 0;
        let sumLog = 0;
        for (const v of xs) {
          sum += v;
          sumLog += Math.log(v);
        }
        if (gammaFitOf(n, sum - other, sumLog - Math.log(other)) !== undefined) fitted.push(`${n} × ${x}`);
      }
    }
    expect(fitted).toEqual([]);
  });

  it('values that differ still fit', () => {
    expect(gammaFit([77, 83])).toBeDefined();
    expect(gammaFit([120, 250, 90, 400])).toBeDefined();
  });
});

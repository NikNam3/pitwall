// The cut's multiple imputation, pooled by Rubin's rules (race-model math §8.1).
import { describe, expect, it } from 'vitest';
import { rubin } from '../../../src/shared/estimation/index.ts';
import { seeded } from './support.ts';

const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
const sampleVariance = (xs: readonly number[]): number => {
  const m = mean(xs);
  return xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1);
};

describe('rubin', () => {
  it('pools four refits without read values', () => {
    const r = rubin(
      [
        { value: 1, variance: 0.5 },
        { value: 2, variance: 0.5 },
        { value: 3, variance: 1 },
        { value: 4, variance: 1 },
      ],
      [[], [], [], []],
    );
    expect(r.value).toBeCloseTo(2.5, 12);
    expect(r.own).toBeCloseTo(Math.sqrt(0.75), 12);
    expect(r.total).toBeCloseTo(Math.sqrt(0.75 + 1.25 * (5 / 3)), 12);
    expect(r.sensitivities).toEqual([]);
  });

  it('rubin: total² = W + (1 + 1/m)·B and sensitivities recover a known slope', () => {
    const rng = seeded(11);
    const m = 30;
    const draws = Array.from({ length: m }, () => [0.4 + 0.1 * rng.gauss(), -1 + 0.3 * rng.gauss()]);
    const refits = draws.map(([d1, d2]) => ({ value: 1 + 2 * (d1 as number) - 0.5 * (d2 as number), variance: 0.01 + 0.001 * rng.next() }));
    const r = rubin(refits, draws);
    const values = refits.map((f) => f.value);
    const w = mean(refits.map((f) => f.variance));
    const b = sampleVariance(values);
    expect(r.value).toBeCloseTo(mean(values), 12);
    expect(r.own ** 2).toBeCloseTo(w, 12);
    expect(r.total ** 2).toBeCloseTo(w + (1 + 1 / m) * b, 12);
    expect(r.sensitivities).toHaveLength(2);
    expect(r.sensitivities[0]).toBeCloseTo(2, 9);
    expect(r.sensitivities[1]).toBeCloseTo(-0.5, 9);
  });

  it('the total spread is never below the own spread', () => {
    const rng = seeded(3);
    const refits = Array.from({ length: 20 }, () => ({ value: rng.gauss(), variance: rng.next() }));
    const r = rubin(refits, refits.map(() => []));
    expect(r.total).toBeGreaterThanOrEqual(r.own);
  });
});

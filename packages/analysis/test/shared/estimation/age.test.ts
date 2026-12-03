// Age weights (race-model math §9.6, R16, R26).
import { describe, expect, it } from 'vitest';
import { ageWeight } from '../../../src/shared/estimation/index.ts';

describe('ageWeight', () => {
  it('ageWeight(365, 365) = 0.5; ageWeight(0, h) = 1', () => {
    expect(ageWeight(365, 365)).toBeCloseTo(0.5, 12);
    expect(ageWeight(0, 90)).toBe(1);
    expect(ageWeight(0, 365)).toBe(1);
  });

  it('halves once per half-life', () => {
    expect(ageWeight(180, 90)).toBeCloseTo(0.25, 12);
    expect(ageWeight(45, 90)).toBeCloseTo(Math.SQRT1_2, 12);
  });
});

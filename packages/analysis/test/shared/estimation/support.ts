// Shared helpers of the estimation tests: a seeded standard normal draw (C2) and the mergeable laws (math §8.1).
import { createRng, type Rng } from '@pitwall/engine/readers';
import fc from 'fast-check';
import { expect } from 'vitest';
import type { Mergeable } from '../../../src/shared/estimation/index.ts';

/** A seeded generator with a standard normal draw (Box–Muller): the test's own randomness (C2). */
export const seeded = (seed: number): Rng & { gauss(): number } => {
  const rng = createRng(seed);
  const gauss = (): number => {
    const u = 1 - rng.next();
    const v = rng.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { ...rng, gauss };
};

/** fast-check's run parameters: fixed seed, so every property run is reproducible. */
export const FC = { seed: 20261122, numRuns: 200 } as const;

/** Two numbers equal within an absolute + relative tolerance (floating merges are exact only up to rounding). */
export const near = (a: number, b: number, tol = 1e-7): boolean => Math.abs(a - b) <= tol * (1 + Math.max(Math.abs(a), Math.abs(b)));

/**
 * Every family's laws (math §8.1): `combine` associative with `empty` as identity, `subtract` undoes `combine`,
 * `discount(s, 1) = s` and `discount` distributes over `combine`. `same` compares two statistics (exact or within
 * rounding).
 */
export const checkMergeableLaws = <S>(family: Mergeable<S>, stat: fc.Arbitrary<S>, same: (a: S, b: S) => void): void => {
  const factor = fc.double({ min: 0.01, max: 1, noNaN: true });
  fc.assert(
    fc.property(stat, stat, stat, (a, b, c) => {
      same(family.combine(family.combine(a, b), c), family.combine(a, family.combine(b, c)));
    }),
    FC,
  );
  fc.assert(
    fc.property(stat, (a) => {
      same(family.combine(family.empty, a), a);
      same(family.combine(a, family.empty), a);
    }),
    FC,
  );
  fc.assert(
    fc.property(stat, stat, (a, b) => {
      same(family.subtract(family.combine(a, b), b), a);
    }),
    FC,
  );
  fc.assert(
    fc.property(stat, stat, factor, (a, b, f) => {
      same(family.discount(a, 1), a);
      same(family.discount(family.combine(a, b), f), family.combine(family.discount(a, f), family.discount(b, f)));
    }),
    FC,
  );
};

/** Exact comparison for families whose merge only concatenates or adds integers. */
export const exactly = <S>(a: S, b: S): void => {
  expect(a).toEqual(b);
};

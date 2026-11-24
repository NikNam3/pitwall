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

/** One round's sessions: each session's own estimate `y` with its within-session variance `v`. */
export type NestedRound = { y: readonly number[]; v: number };

/**
 * The test's own normal marginal log-likelihood of nested levels (math §3): `y_rs = μ + u_r + u_rs + e_rs`,
 * `u_r ~ N(0, tauRound²)`, `u_rs ~ N(0, tauSession²)`, `e ~ N(0, v)`, μ integrated out under a flat prior (Sherman–Morrison
 * per round). A reference the estimation families are checked against, never a copy of theirs.
 */
export const nestedLogLik = (rounds: readonly NestedRound[], tauRound: number, tauSession: number): number => {
  if (rounds.length === 0) return 0;
  const w2 = tauRound * tauRound;
  let a = 0;
  let b = 0;
  let c = 0;
  let logDet = 0;
  for (const r of rounds) {
    const d = 1 / (r.v + tauSession * tauSession);
    const n = r.y.length;
    const s = n * d;
    const sy = d * r.y.reduce((acc, y) => acc + y, 0);
    const syy = d * r.y.reduce((acc, y) => acc + y * y, 0);
    const k = w2 / (1 + w2 * s);
    a += s - k * s * s;
    b += sy - k * s * sy;
    c += syy - k * sy * sy;
    logDet += n * Math.log(1 / d) + Math.log(1 + w2 * s);
  }
  return -0.5 * (logDet + Math.log(a) + c - (b * b) / a);
};

/**
 * `nestedLogLik` over precomputed sufficient statistics: rounds grouped by (session count n, within variance v), each
 * group keeping its round count, Σ of round sums, Σ of squared round sums and Σ y². Same value as `nestedLogLik` (to
 * rounding), constant cost per call; for tests that call the likelihood millions of times (a 41 × 41 grid per profile
 * per simulation).
 */
export const nestedLogLikOf = (rounds: readonly NestedRound[]): ((tauRound: number, tauSession: number) => number) => {
  if (rounds.length === 0) return () => 0;
  const groups = new Map<string, { n: number; v: number; m: number; t: number; tt: number; yy: number }>();
  for (const r of rounds) {
    const key = `${r.y.length}:${r.v}`;
    const g = groups.get(key) ?? { n: r.y.length, v: r.v, m: 0, t: 0, tt: 0, yy: 0 };
    const sum = r.y.reduce((acc, y) => acc + y, 0);
    g.m += 1;
    g.t += sum;
    g.tt += sum * sum;
    g.yy += r.y.reduce((acc, y) => acc + y * y, 0);
    groups.set(key, g);
  }
  const list = [...groups.values()];
  return (tauRound, tauSession) => {
    const w2 = tauRound * tauRound;
    let a = 0;
    let b = 0;
    let c = 0;
    let logDet = 0;
    for (const g of list) {
      const vs = g.v + tauSession * tauSession;
      const d = 1 / vs;
      const s = g.n * d;
      const k = w2 / (1 + w2 * s);
      a += g.m * (s - k * s * s);
      b += d * g.t * (1 - k * s);
      c += d * g.yy - k * d * d * g.tt;
      logDet += g.m * (g.n * Math.log(vs) + Math.log(1 + w2 * s));
    }
    return -0.5 * (logDet + Math.log(a) + c - (b * b) / a);
  };
};

/** A Student-t deviate with integer ν and scale 1: z / √(χ²_ν / ν), χ²_ν as ν squared standard normals. */
export const tDeviate = (rng: { gauss(): number }, nu: number): number => {
  let chi2 = 0;
  for (let i = 0; i < nu; i++) chi2 += rng.gauss() ** 2;
  return rng.gauss() / Math.sqrt(chi2 / nu);
};

/** Simulated rounds of nested levels: `sizes[r]` sessions in round r, each with within-session sd `se`. */
export const simulateNested = (
  rng: { gauss(): number },
  sizes: readonly number[],
  mu: number,
  tauRound: number,
  tauSession: number,
  se: number,
): NestedRound[] =>
  sizes.map((n) => {
    const uW = tauRound * rng.gauss();
    return { y: Array.from({ length: n }, () => mu + uW + tauSession * rng.gauss() + se * rng.gauss()), v: se * se };
  });

/** Exact comparison for families whose merge only concatenates or adds integers. */
export const exactly = <S>(a: S, b: S): void => {
  expect(a).toEqual(b);
};

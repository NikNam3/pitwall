// The pooled-sessions family (race-model math §3.1, §8.2, §9.6): the value with its round and session τ (Student-t
// levels, ν); the age weight a_i enters w_i = a_i / (SE_i² + τ²) and the effective session count; the spread counts
// sessions, not laps.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pooled, tauPosterior, type PooledStat } from '../../../src/shared/estimation/index.ts';
import { checkMergeableLaws, exactly, seeded } from './support.ts';

const group = fc.record({
  y: fc.double({ min: -5, max: 5, noNaN: true }),
  v: fc.double({ min: 0.001, max: 2, noNaN: true }),
  round: fc.constantFrom('r1', 'r2', 'r3'),
});
const stat = fc.array(group, { maxLength: 6 }).map((gs) => gs.reduce((s, g) => pooled.combine(s, pooled.of(g.y, g.v, g.round)), pooled.empty));

const TAU = { session: { logMean: Math.log(0.4), logSd: 0.5 }, round: { logMean: Math.log(0.2), logSd: 0.5 } };
/** ν so large the levels are normal (the normal case of M2's tests). */
const NORMAL = 1000;

const sessions = (ys: readonly number[], v: number, roundOf: (i: number) => string): PooledStat =>
  ys.reduce<PooledStat>((acc, y, i) => pooled.combine(acc, pooled.of(y, v, roundOf(i))), pooled.empty);

describe('pooled', () => {
  it('of is one session with age weight 1; combine lists the sessions in order', () => {
    expect(pooled.of(0.3, 0.01, 'r1')).toEqual([{ y: 0.3, v: 0.01, a: 1, round: 'r1' }]);
    expect(pooled.combine(pooled.of(0.3, 0.01, 'r1'), pooled.of(-0.1, 0.04, 'r2'))).toEqual([
      { y: 0.3, v: 0.01, a: 1, round: 'r1' },
      { y: -0.1, v: 0.04, a: 1, round: 'r2' },
    ]);
  });

  // ported from M2's "discount divides each variance by the factor" (math §9.6, R26)
  it('pooled: discount(s, a) carries a into w_i and the effective session count', () => {
    expect(pooled.discount(pooled.of(0.3, 0.01, 'r1'), 0.5)).toEqual([{ y: 0.3, v: 0.01, a: 0.5, round: 'r1' }]);
    expect(pooled.discount(pooled.discount(pooled.of(0.3, 0.01, 'r1'), 0.5), 0.5)).toEqual([{ y: 0.3, v: 0.01, a: 0.25, round: 'r1' }]);

    const prior = { mean: 0, sd: 100 };
    // w_i = a_i / (v_i + τ²): two sessions, equal v, each its own round, so one τ² for both; a = 1 and 0.25 → 0.2
    const fresh = pooled.of(0, 0.01, 'r1');
    const old = pooled.discount(pooled.of(1, 0.01, 'r2'), 0.25);
    const weighted = pooled.estimate(pooled.combine(fresh, old), prior, TAU, NORMAL);
    expect(weighted.value).toBeCloseTo(0.2, 2);
    const unweighted = pooled.estimate(pooled.combine(fresh, pooled.of(1, 0.01, 'r2')), prior, TAU, NORMAL);
    expect(unweighted.value).toBeCloseTo(0.5, 2);

    // effective sessions (Σa)² / Σa² set the df: a = 1, 0.5, 0.25 → 3.0625 / 1.3125 = 7/3 sessions, df 4/3
    const three = pooled.combine(
      pooled.combine(pooled.of(0.1, 0.01, 'r1'), pooled.discount(pooled.of(-0.2, 0.01, 'r2'), 0.5)),
      pooled.discount(pooled.of(0.3, 0.01, 'r3'), 0.25),
    );
    expect(pooled.estimate(three, prior, TAU, NORMAL).df).toBeCloseTo(4 / 3, 9);

    // one factor on every session changes no weight ratio and no effective count
    const ys = [0.3, -0.2, 0.5, -0.4];
    const all = sessions(ys, 0.01, (i) => `r${i}`);
    const halved = pooled.discount(all, 0.5);
    const a = pooled.estimate(all, prior, TAU, NORMAL);
    const b = pooled.estimate(halved, prior, TAU, NORMAL);
    expect(b.value).toBeCloseTo(a.value, 6);
    expect(b.df).toBeCloseTo(a.df, 9);
    expect(a.df).toBeCloseTo(3, 9);
  });

  it('subtracting sessions the statistic does not end with is a bug', () => {
    expect(() => pooled.subtract(pooled.of(0.3, 0.01, 'r1'), pooled.of(0.2, 0.01, 'r1'))).toThrow();
  });

  it('no session gives the prior, each τ from its own prior', () => {
    const e = pooled.estimate(pooled.empty, { mean: 1, sd: 0.5 }, TAU, NORMAL);
    expect(e.value).toBe(1);
    expect(e.spread).toBe(0.5);
    expect(e.df).toBe(0);
    expect(e.tau.median).toBeCloseTo(tauPosterior([], TAU.session).median, 3);
    expect(e.tauRound.median).toBeCloseTo(tauPosterior([], TAU.round).median, 3);
  });

  it('the spread counts sessions, not laps (math §3.1; normal case unchanged)', () => {
    // six sessions, each its own round, each known almost exactly, scattered by about 0.35 between them
    const ys = [0.3, -0.2, 0.5, -0.4, 0.1, -0.3];
    const s = sessions(ys, 1e-6, (i) => `r${i}`);
    const e = pooled.estimate(s, { mean: 0, sd: 10 }, TAU, NORMAL);
    const between = Math.hypot(e.tau.median, e.tauRound.median);
    expect(Math.abs(e.value - 0)).toBeLessThan(0.05);
    expect(e.spread).toBeGreaterThan(0.1);
    expect(e.spread).toBeCloseTo(between / Math.sqrt(6), 2);
    expect(e.predictive).toBeCloseTo(Math.hypot(between, e.spread), 2);
    expect(e.df).toBeCloseTo(5, 9);
  });

  it('a planted bad session (6 τ away) among 12 moves the pooled value by < 0.2 τ with ν 4 and widens τ (R17)', () => {
    const rng = seeded(17);
    const tauS = 0.4;
    const tauW = 0.1;
    const ys: number[] = [];
    for (let r = 0; r < 6; r++) {
      const uW = tauW * rng.gauss();
      for (let k = 0; k < 2; k++) ys.push(1 + uW + tauS * rng.gauss() + 0.1 * rng.gauss());
    }
    const roundOf = (i: number): string => `r${Math.floor(i / 2)}`;
    const good = sessions(ys, 0.01, roundOf);
    const badYs = ys.map((y, i) => (i === 11 ? y + 6 * tauS : y));
    const bad = sessions(badYs, 0.01, roundOf);
    const prior = { mean: 0, sd: 10 };
    const tau = { session: { logMean: Math.log(0.3), logSd: 1 }, round: { logMean: Math.log(0.1), logSd: 1 } };

    const g = pooled.estimate(good, prior, tau, 4);
    const b = pooled.estimate(bad, prior, tau, 4);
    expect(Math.abs(b.value - g.value)).toBeLessThan(0.2 * tauS);
    expect(b.tau.median).toBeGreaterThan(g.tau.median);
    // the normal levels follow the bad day further
    const gn = pooled.estimate(good, prior, tau, NORMAL);
    const bn = pooled.estimate(bad, prior, tau, NORMAL);
    expect(Math.abs(bn.value - gn.value)).toBeGreaterThan(Math.abs(b.value - g.value));
  });

  it('every law of a mergeable statistic holds (fast-check)', () => {
    checkMergeableLaws(pooled, stat, exactly);
  });
});

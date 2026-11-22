// The linear-fit family (race-model math §8.2): per-session sums with the level's, levels integrated out, a penalised
// solve with its covariance.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { linear, type LinearRow, type LinearStat } from '../../../src/shared/estimation/index.ts';
import { checkMergeableLaws, exactly, seeded } from './support.ts';

const row = fc.record({
  x: fc.tuple(fc.double({ min: -10, max: 10, noNaN: true }), fc.double({ min: -10, max: 10, noNaN: true })),
  y: fc.double({ min: -10, max: 10, noNaN: true }),
  w: fc.double({ min: 0.1, max: 2, noNaN: true }),
});
const session = fc.record({ rows: fc.array(row, { minLength: 1, maxLength: 6 }), round: fc.constantFrom('r1', 'r2') });
const stat = fc
  .array(session, { maxLength: 3 })
  .map((ss) => ss.reduce<LinearStat>((s, x) => linear.combine(s, linear.of(x.rows, x.round)), linear.empty));

const NO_LEVELS = { sigma: 1, tauS: 0, tauW: 0 };

describe('linear', () => {
  it('of: the weighted cross-products and the level sums of one session', () => {
    const s = linear.of(
      [
        { x: [1, 2], y: 3 },
        { x: [1, -1], y: 1, w: 2 },
      ],
      'r1',
    );
    expect(s.p).toBe(2);
    expect(s.groups).toEqual([
      {
        round: 'r1',
        n: 2,
        xtwx: [
          [3, 0],
          [0, 6],
        ],
        xtwy: [5, 4],
        ytwy: 11,
        xtw1: [3, 0],
        ytw1: 5,
        sw: 3,
      },
    ]);
  });

  it('combining statistics of different width is a bug', () => {
    expect(() => linear.combine(linear.of([{ x: [1], y: 1 }], 'r'), linear.of([{ x: [1, 2], y: 1 }], 'r'))).toThrow();
  });

  it('subtracting sessions the statistic does not end with is a bug', () => {
    const a = linear.of([{ x: [1], y: 1 }], 'r');
    const b = linear.of([{ x: [1], y: 2 }], 'r');
    expect(() => linear.subtract(linear.combine(a, b), a)).toThrow();
  });

  it('no data gives every prior', () => {
    const e = linear.estimate(linear.empty, [{ mean: 1, sd: 2 }, { mean: -3, sd: 0.5 }], NO_LEVELS);
    expect(e.beta[0]).toBeCloseTo(1, 12);
    expect(e.beta[1]).toBeCloseTo(-3, 12);
    expect(e.spread[0]).toBeCloseTo(2, 12);
    expect(e.spread[1]).toBeCloseTo(0.5, 12);
    expect(e.cov[0]?.[1]).toBeCloseTo(0, 12);
  });

  it('priors of another width are a bug', () => {
    expect(() => linear.estimate(linear.of([{ x: [1, 2], y: 1 }], 'r'), [{ mean: 0, sd: 1 }], NO_LEVELS)).toThrow();
  });

  it('the penalty is the prior: one observation 10 ± 1 against 0 ± 1 gives 5 ± √½', () => {
    const e = linear.estimate(linear.of([{ x: [1], y: 10 }], 'r'), [{ mean: 0, sd: 1 }], NO_LEVELS);
    expect(e.beta[0]).toBeCloseTo(5, 12);
    expect(e.spread[0]).toBeCloseTo(Math.sqrt(0.5), 12);
  });

  it('a session level is integrated out: var(y) = σ² + τ_S²', () => {
    const e = linear.estimate(linear.of([{ x: [1], y: 10 }], 'r'), [{ mean: 0, sd: 1 }], { sigma: 1, tauS: 1, tauW: 0 });
    expect(e.beta[0]).toBeCloseTo(10 / 3, 12);
    expect(e.spread[0]).toBeCloseTo(1 / Math.sqrt(1.5), 12);
  });

  it("the sessions of one round share its weekend level; other rounds' do not", () => {
    const one = (round: string): LinearStat => linear.of([{ x: [1], y: 10 }], round);
    const opts = { sigma: 1, tauS: 0, tauW: 1 };
    const same = linear.estimate(linear.combine(one('r'), one('r')), [{ mean: 0, sd: 1 }], opts);
    expect(same.beta[0]).toBeCloseTo(4, 12);
    expect(same.spread[0]).toBeCloseTo(Math.sqrt(3 / 5), 12);
    const apart = linear.estimate(linear.combine(one('r1'), one('r2')), [{ mean: 0, sd: 1 }], opts);
    expect(apart.beta[0]).toBeCloseTo(5, 12);
    expect(apart.spread[0]).toBeCloseTo(Math.sqrt(0.5), 12);
  });

  it('recovers known coefficients from simulated sessions with levels; the intercept counts sessions, not laps', () => {
    const rng = seeded(23);
    const beta = [2, 0.5];
    const sigma = 0.1;
    const tauS = 0.5;
    const tauW = 0.2;
    let s = linear.empty;
    for (let r = 0; r < 4; r++) {
      const uW = tauW * rng.gauss();
      for (let k = 0; k < 3; k++) {
        const uS = tauS * rng.gauss();
        const rows: LinearRow[] = Array.from({ length: 20 }, () => {
          const x = 2 * rng.next() - 1;
          return { x: [1, x], y: (beta[0] as number) + (beta[1] as number) * x + uW + uS + sigma * rng.gauss() };
        });
        s = linear.combine(s, linear.of(rows, `r${r}`));
      }
    }
    const e = linear.estimate(s, [{ mean: 0, sd: 100 }, { mean: 0, sd: 100 }], { sigma, tauS, tauW });
    for (let j = 0; j < 2; j++) {
      expect(Math.abs((e.beta[j] as number) - (beta[j] as number))).toBeLessThan(4 * (e.spread[j] as number));
      expect(e.spread[j]).toBeCloseTo(Math.sqrt(e.cov[j]?.[j] as number), 12);
    }
    expect(e.cov[0]?.[1]).toBeCloseTo(e.cov[1]?.[0] as number, 12);
    // twelve sessions in four rounds: √(τ_S²/12 + τ_W²/4) ≈ 0.18, never σ/√240 ≈ 0.006
    expect(e.spread[0]).toBeGreaterThan(0.1);
    expect(e.spread[1]).toBeLessThan(0.02);
  });

  it('every law of a mergeable statistic holds (fast-check)', () => {
    checkMergeableLaws(linear, stat, exactly);
  });
});

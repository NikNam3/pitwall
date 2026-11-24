// The logistic family (race-model math §8.2; E17's pass difficulty): raw events kept, a penalised logistic fit.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { logistic } from '../../../src/shared/estimation/index.ts';
import { checkMergeableLaws, exactly, seeded } from './support.ts';

const event = fc.record({ x: fc.double({ min: -5, max: 5, noNaN: true }), passed: fc.boolean() });
const stat = fc.array(event, { maxLength: 8 }).map((rows) => logistic.of(rows));

const WIDE = [
  { mean: 0, sd: 10 },
  { mean: 0, sd: 10 },
];

describe('logistic', () => {
  it('of keeps every raw event with weight 1; combine lists them in order', () => {
    const a = logistic.of([{ x: 0.5, passed: true }]);
    const b = logistic.of([{ x: -1, passed: false }]);
    expect(a).toEqual([{ x: 0.5, passed: true, w: 1 }]);
    expect(logistic.combine(a, b)).toEqual([
      { x: 0.5, passed: true, w: 1 },
      { x: -1, passed: false, w: 1 },
    ]);
    expect(logistic.discount(a, 0.5)).toEqual([{ x: 0.5, passed: true, w: 0.5 }]);
  });

  it('logistic recovers a planted level and slope', () => {
    const rng = seeded(17);
    const level = -1;
    const slope = 0.8;
    const rows = Array.from({ length: 3000 }, () => {
      const x = 6 * rng.next() - 3;
      const p = 1 / (1 + Math.exp(-(level + slope * x)));
      return { x, passed: rng.next() < p };
    });
    const e = logistic.estimate(logistic.of(rows), WIDE);
    expect(e.beta).toHaveLength(2);
    expect(Math.abs((e.beta[0] as number) - level)).toBeLessThan(3 * Math.sqrt(e.cov[0]?.[0] as number));
    expect(Math.abs((e.beta[1] as number) - slope)).toBeLessThan(3 * Math.sqrt(e.cov[1]?.[1] as number));
    expect(e.cov[0]?.[1]).toBeCloseTo(e.cov[1]?.[0] as number, 12);
  });

  it('no event gives the priors', () => {
    const e = logistic.estimate(logistic.empty, [
      { mean: -2, sd: 0.5 },
      { mean: 1, sd: 0.3 },
    ]);
    expect(e.beta[0]).toBeCloseTo(-2, 9);
    expect(e.beta[1]).toBeCloseTo(1, 9);
    expect(e.cov[0]?.[0]).toBeCloseTo(0.25, 9);
    expect(e.cov[1]?.[1]).toBeCloseTo(0.09, 9);
  });

  it('logistic: combine is associative (every law of a mergeable statistic, fast-check)', () => {
    checkMergeableLaws(logistic, stat, exactly);
  });
});

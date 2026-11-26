// A τ posterior as a stored value (`tauValue`) and a no-data profile's τ (`noDataTau`): the one owner of both (C43;
// race-model math §4.3, R61, C86).
import { LEARN_HYPER_DEFAULTS } from '@pitwall/domain';
import type { EstimatorCtx } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { noDataTau, tauValue, type TauPosterior } from '../../../src/shared/estimation/index.ts';

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
const Z = 1.959963984540054;

/** `a / b` equals 1 to 1e-9 (a stored τ's spreads are exact functions of its posterior). */
const same = (a: number, b: number): void => {
  expect(a / b).toBeCloseTo(1, 9);
};
const numberOf = (v: { value: { known: boolean; value?: number } }): number => {
  expect(v.value.known).toBe(true);
  return v.value.value as number;
};

/** A log-normal τ posterior: median `m`, log sd `s`. */
const logNormal = (m: number, s: number): TauPosterior => ({ median: m, lo: m * Math.exp(-Z * s), hi: m * Math.exp(Z * s) });

/**
 * The generic check's expectation for a level τ with a profile parent (`parentExpectation`, engine's
 * estimator-properties): the parent's stored value `P` as a log-normal, widened by the between spread `tb` of log τ.
 */
const checkExpectation = (P: { value: number; total: number }, tb: number): { value: number; total: number; own: number } => {
  const sP = Math.asinh((Z * P.total) / P.value) / Z;
  const s = Math.hypot(tb, sP);
  return { value: P.value, total: (P.value * Math.sinh(Z * s)) / Z, own: (P.value * Math.sinh(Z * tb)) / Z };
};

describe('tauValue', () => {
  it('a posterior is stored as its median ± half its 95 % interval in sds', () => {
    const p: TauPosterior = { median: 2, lo: 1, hi: 5 };
    const v = tauValue(p, CTX);
    expect(numberOf(v)).toBe(2);
    same(v.total, (5 - 1) / (2 * Z));
    same(v.own, (5 - 1) / (2 * Z));
    expect(v.spreadKind).toBe('parameter');
    expect(v.source.kind).toBe('learned');
  });

  it('a log-normal posterior is stored with total median · sinh(z s) / z', () => {
    const v = tauValue(logNormal(800, 0.4), CTX);
    expect(numberOf(v)).toBeCloseTo(800, 9);
    same(v.total, (800 * Math.sinh(Z * 0.4)) / Z);
  });
});

describe('noDataTau', () => {
  const spread: TauPosterior = { median: 0.5, lo: 0.3, hi: 0.9 };

  it('its median is the population\'s', () => {
    const population: TauPosterior = { median: 800, lo: 500, hi: 1400 };
    expect(noDataTau(population, spread).median).toBe(800);
  });

  it('it is a log-normal of log sd √(spread median² + s_P²), s_P the population\'s stored spread on the log scale', () => {
    const population: TauPosterior = { median: 800, lo: 500, hi: 1400 };
    const sP = Math.asinh((Z * tauValue(population, CTX).total) / 800) / Z;
    const s = Math.hypot(0.5, sP);
    const t = noDataTau(population, spread);
    same(Math.log(t.hi / t.lo) / (2 * Z), s);
    same(t.hi / t.median, t.median / t.lo);
  });

  it('its stored form equals the generic check\'s expectation for a population τ with a between spread (R61, C86)', () => {
    for (const population of [{ median: 800, lo: 500, hi: 1400 }, logNormal(0.05, 0.2), { median: 3, lo: 2.9, hi: 3.05 }] as TauPosterior[]) {
      for (const tb of [0.05, 0.5, 1.2]) {
        const stored = tauValue(noDataTau(population, { median: tb, lo: tb / 2, hi: tb * 2 }), CTX);
        const expected = checkExpectation({ value: numberOf(tauValue(population, CTX)), total: tauValue(population, CTX).total }, tb);
        same(numberOf(stored), expected.value);
        same(stored.total, expected.total);
      }
    }
  });

  it('it widens the population\'s τ: a larger between spread gives a wider interval', () => {
    const population = logNormal(200, 0.3);
    const narrow = noDataTau(population, { median: 0.2, lo: 0.1, hi: 0.4 });
    const wide = noDataTau(population, { median: 0.8, lo: 0.4, hi: 1.6 });
    expect(narrow.lo).toBeLessThan(population.lo);
    expect(narrow.hi).toBeGreaterThan(population.hi);
    expect(wide.lo).toBeLessThan(narrow.lo);
    expect(wide.hi).toBeGreaterThan(narrow.hi);
  });

  it('a zero between spread gives the population\'s posterior', () => {
    const population = logNormal(1.7, 0.35);
    const t = noDataTau(population, { median: 0, lo: 0, hi: 0 });
    same(t.median, population.median);
    same(t.lo, population.lo);
    same(t.hi, population.hi);
    // an asymmetric population: its stored form unchanged
    const skewed: TauPosterior = { median: 800, lo: 500, hi: 1400 };
    const stored = tauValue(noDataTau(skewed, { median: 0, lo: 0, hi: 0 }), CTX);
    same(numberOf(stored), 800);
    same(stored.total, tauValue(skewed, CTX).total);
  });
});

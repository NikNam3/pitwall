// The between-group spread τ with few groups (race-model math §4.3): a grid posterior, never DerSimonian–Laird.
import { describe, expect, it } from 'vitest';
import { tauPosterior, type TauGroup } from '../../../src/shared/estimation/index.ts';
import { seeded } from './support.ts';

const Z_QUARTILE = 0.6745;

describe('tauPosterior', () => {
  it('tauPosterior: 8 groups with τ 0.4 recover it within [lo, hi] in ≥ 90 % of 200 simulations', () => {
    const rng = seeded(7);
    const prior = { logMean: Math.log(0.3), logSd: 1 };
    const se = 0.15;
    let covered = 0;
    for (let sim = 0; sim < 200; sim++) {
      const groups: TauGroup[] = [];
      for (let i = 0; i < 8; i++) groups.push({ y: 1 + 0.4 * rng.gauss() + se * rng.gauss(), v: se * se });
      const p = tauPosterior(groups, prior);
      expect(p.lo).toBeLessThanOrEqual(p.median);
      expect(p.median).toBeLessThanOrEqual(p.hi);
      if (p.lo <= 0.4 && 0.4 <= p.hi) covered++;
    }
    expect(covered / 200).toBeGreaterThanOrEqual(0.9);
  });

  it('3 identical groups give a median > 0 (never collapsing to τ = 0)', () => {
    const groups = [1, 1, 1].map((y) => ({ y, v: 0.01 }));
    const p = tauPosterior(groups, { logMean: Math.log(0.3), logSd: 1 });
    expect(p.lo).toBeGreaterThan(0);
    expect(p.median).toBeGreaterThan(0);
    expect(p.median).toBeGreaterThan(0.05);
  });

  it("tauPosterior with 2 groups and a wide prior stays wide (its median within the prior's middle half, never collapsing to the groups' small spread)", () => {
    const prior = { logMean: Math.log(0.4), logSd: 0.5 };
    const groups = [
      { y: 0, v: 0.01 },
      { y: 0.05, v: 0.01 },
    ];
    const p = tauPosterior(groups, prior);
    expect(p.median).toBeGreaterThanOrEqual(Math.exp(prior.logMean - Z_QUARTILE * prior.logSd));
    expect(p.median).toBeLessThanOrEqual(Math.exp(prior.logMean + Z_QUARTILE * prior.logSd));
    expect(p.hi / p.lo).toBeGreaterThan(4);
  });

  it('no group gives the prior itself', () => {
    const prior = { logMean: Math.log(0.4), logSd: 0.5 };
    const p = tauPosterior([], prior);
    expect(p.median).toBeCloseTo(0.4, 2);
    expect(Math.abs(p.lo / Math.exp(prior.logMean - 1.96 * prior.logSd) - 1)).toBeLessThan(0.02);
    expect(Math.abs(p.hi / Math.exp(prior.logMean + 1.96 * prior.logSd) - 1)).toBeLessThan(0.02);
  });

  it('many groups narrow τ toward the truth', () => {
    const rng = seeded(5);
    const groups: TauGroup[] = Array.from({ length: 60 }, () => ({ y: 0.4 * rng.gauss() + 0.05 * rng.gauss(), v: 0.0025 }));
    const p = tauPosterior(groups, { logMean: Math.log(1), logSd: 1 });
    expect(p.lo).toBeLessThan(0.4);
    expect(p.hi).toBeGreaterThan(0.4);
    expect(p.hi - p.lo).toBeLessThan(0.25);
  });
});

// The heavy tail, one convention everywhere (race-model math §3.2, §4.3; R25, R65): a level's Student-t likelihood, its
// update by the scale-mixture fixed point, and a profile's t pull toward its parent.
import { describe, expect, it } from 'vitest';
import { levelsShift, shrink, tMarginal, tShrink, tUpdate } from '../../../src/shared/estimation/index.ts';

/** The normal marginal: log N(y; 0, se² + τ²). */
const normalLog = (y: number, se: number, tau: number): number => {
  const v = se * se + tau * tau;
  return -0.5 * Math.log(2 * Math.PI * v) - (y * y) / (2 * v);
};

describe('tMarginal', () => {
  // ported (round 2): the exact t(1000) differs from the normal by 2.5e-4 at the centre; ν 1e6 is the normal limit
  it('tMarginal with ν = 1e6 equals the normal marginal to 1e-4', () => {
    for (const [y, se, tau] of [
      [0, 0.1, 0.4],
      [0.3, 0.1, 0.4],
      [-0.8, 0.2, 0.4],
      [1.2, 0.05, 0.5],
      [0.01, 1, 0.1],
    ] as const) {
      expect(Math.abs(tMarginal(y, se, tau, 1e6) - normalLog(y, se, tau))).toBeLessThan(1e-4);
    }
  });

  it('is a density: it integrates to 1 over y', () => {
    const step = 0.005;
    let total = 0;
    for (let y = -40; y <= 40; y += step) total += Math.exp(tMarginal(y, 0.2, 0.5, 4)) * step;
    expect(total).toBeCloseTo(1, 3);
  });

  it('with ν 4 the tail is heavier than the normal: 8 τ away is far more likely', () => {
    expect(tMarginal(8 * 0.4, 0.05, 0.4, 4)).toBeGreaterThan(normalLog(8 * 0.4, 0.05, 0.4) + 5);
  });
});

describe('tUpdate', () => {
  // the level's prior mean ± sd; each observation = level + u + e, u ~ t_ν(0, τ), e ~ N(0, variance) (math §3.2)
  const prior = { mean: 0, sd: 0.2 };
  const tau = 1;
  const variance = 0.01;
  /** The normal update of the same model (`levelsShift`'s closed form): the level's posterior mean. */
  const normalMean = (y: number): number => {
    const pObs = 1 / (variance + tau * tau);
    const pPrior = 1 / (prior.sd * prior.sd);
    return (prior.mean * pPrior + y * pObs) / (pPrior + pObs);
  };

  it('levelsShift is its normal step (math §3 worked example)', () => {
    // one earlier session x = 600 ± 50 with τ_W 210, τ_S 440: tUpdate with ν → ∞ is levelsShift
    const r = levelsShift(600, 50, 210, 440);
    const u = tUpdate({ mean: 0, sd: 210 }, [{ value: 600, variance: 50 * 50 }], 440, 1e6);
    expect(u.mean).toBeCloseTo(r.shift, 1);
    expect(u.sd).toBeCloseTo(r.spread, 1);
  });

  it('tUpdate: one observation 8 τ off moves the level less than the normal update', () => {
    const y = 8 * Math.sqrt(tau * tau + variance);
    const t = tUpdate(prior, [{ value: y, variance }], tau, 4);
    expect(t.mean).toBeGreaterThan(prior.mean);
    expect(t.mean - prior.mean).toBeLessThan(0.5 * (normalMean(y) - prior.mean));
  });

  it('tUpdate: one within 1 τ moves it as the normal does (±2 %)', () => {
    const y = Math.sqrt(tau * tau + variance + prior.sd * prior.sd);
    const t = tUpdate(prior, [{ value: y, variance }], tau, 4);
    const ratio = (t.mean - prior.mean) / (normalMean(y) - prior.mean);
    expect(ratio).toBeGreaterThan(0.98);
    expect(ratio).toBeLessThan(1.02);
  });

  it('no observation keeps the prior', () => {
    expect(tUpdate(prior, [], tau, 4)).toEqual(prior);
  });
});

describe('tShrink', () => {
  const parent = { mean: 0, tauBetween: 1 };
  const se = 0.2;

  it('tShrink: an own value 6 τ from its parent moves toward it less than the normal shrink (R65)', () => {
    const y = 6 * Math.hypot(parent.tauBetween, se);
    const t = tShrink({ value: y, se }, parent, 4);
    const n = shrink(y, se, parent.mean, parent.tauBetween);
    expect(t.value).toBeLessThan(y);
    expect(y - t.value).toBeLessThan(0.5 * (y - n.value));
  });

  it('tShrink: one within 1 τ moves as the normal does (±2 %) (R65)', () => {
    const y = Math.hypot(parent.tauBetween, se);
    const t = tShrink({ value: y, se }, parent, 4);
    const n = shrink(y, se, parent.mean, parent.tauBetween);
    const ratio = (y - t.value) / (y - n.value);
    expect(ratio).toBeGreaterThan(0.98);
    expect(ratio).toBeLessThan(1.02);
    expect(t.sd).toBeGreaterThan(0);
    expect(t.sd).toBeLessThanOrEqual(se * 1.05);
  });

  it('ν 1000 is the normal shrink', () => {
    const t = tShrink({ value: 1.7, se: 0.4 }, { mean: 0.5, tauBetween: 0.8 }, 1000);
    const n = shrink(1.7, 0.4, 0.5, 0.8);
    expect(t.value).toBeCloseTo(n.value, 3);
    expect(t.sd).toBeCloseTo(n.spread, 3);
  });
});

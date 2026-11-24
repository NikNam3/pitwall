// The linear family with its levels' τs learned (race-model math §3, §8.2; E4, E8; reviews F6, J7).
import { describe, expect, it } from 'vitest';
import { linear, linearTau, type LinearRow, type LinearStat } from '../../../src/shared/estimation/index.ts';
import { seeded } from './support.ts';

const BETA = [2, 0.5];
const SIGMA = 0.1;
const TAU_S = 0.44;
const TAU_W = 0.21;
const PRIORS = [
  { mean: 0, sd: 100 },
  { mean: 0, sd: 100 },
];
const TAU_PRIORS = { session: { logMean: Math.log(0.3), logSd: 1 }, round: { logMean: Math.log(0.2), logSd: 1 } };

/** 12 rounds of 3 sessions, 25 laps each: `y = β0 + β1 · progress + u_round + u_session + e` (the evolution slope). */
const simulate = (rng: ReturnType<typeof seeded>): LinearStat => {
  let s = linear.empty;
  for (let r = 0; r < 12; r++) {
    const uW = TAU_W * rng.gauss();
    for (let k = 0; k < 3; k++) {
      const uS = TAU_S * rng.gauss();
      const rows: LinearRow[] = Array.from({ length: 25 }, (_, lap) => {
        const progress = lap / 25;
        return { x: [1, progress], y: (BETA[0] as number) + (BETA[1] as number) * progress + uW + uS + SIGMA * rng.gauss() };
      });
      s = linear.combine(s, linear.of(rows, `r${r}`));
    }
  }
  return s;
};

describe('linearTau', () => {
  it('linearTau recovers a planted evolution slope and its two τs', () => {
    const rng = seeded(31);
    const sims = 20;
    let slope = 0;
    let coveredS = 0;
    let coveredW = 0;
    for (let sim = 0; sim < sims; sim++) {
      const e = linearTau(simulate(rng), PRIORS, TAU_PRIORS, SIGMA, 4);
      if (Math.abs((e.beta[1] as number) - (BETA[1] as number)) <= 3 * (e.spread[1] as number)) slope++;
      expect(e.tauSession).not.toBeNull();
      expect(e.tauRound).not.toBeNull();
      if (e.tauSession !== null && e.tauSession.lo <= TAU_S && TAU_S <= e.tauSession.hi) coveredS++;
      if (e.tauRound !== null && e.tauRound.lo <= TAU_W && TAU_W <= e.tauRound.hi) coveredW++;
    }
    expect(slope / sims).toBeGreaterThanOrEqual(0.9);
    expect(coveredS / sims).toBeGreaterThanOrEqual(0.8);
    expect(coveredW / sims).toBeGreaterThanOrEqual(0.8);
  });

  it('with τ_S given as a number it learns τ_W only and returns tauSession null (review J7)', () => {
    const e = linearTau(simulate(seeded(32)), PRIORS, { session: TAU_S, round: TAU_PRIORS.round }, SIGMA, 4);
    expect(e.tauSession).toBeNull();
    expect(e.tauRound).not.toBeNull();
    expect(e.tauRound?.median).toBeGreaterThan(0);
  });

  it('with both given it learns neither and returns both null (review J7); with ν 1000 it is the normal solve', () => {
    const s = simulate(seeded(33));
    const e = linearTau(s, PRIORS, { session: TAU_S, round: TAU_W }, SIGMA, 1000);
    expect(e.tauSession).toBeNull();
    expect(e.tauRound).toBeNull();
    const n = linear.estimate(s, PRIORS, { sigma: SIGMA, tauS: TAU_S, tauW: TAU_W });
    for (let j = 0; j < 2; j++) {
      expect(e.beta[j] as number).toBeCloseTo(n.beta[j] as number, 3);
      expect(e.spread[j] as number).toBeCloseTo(n.spread[j] as number, 3);
    }
  });
});

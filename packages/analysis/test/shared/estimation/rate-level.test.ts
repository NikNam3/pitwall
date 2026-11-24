// A count level (race-model math §3.2, R43): the level Student-t on the log-rate, its posterior by quadrature against
// each session's Poisson counts.
import { describe, expect, it } from 'vitest';
import { rateLevel } from '../../../src/shared/estimation/index.ts';
import { seeded } from './support.ts';

/** A seeded Poisson draw (Knuth; small means only). */
const poisson = (rng: ReturnType<typeof seeded>, mean: number): number => {
  const limit = Math.exp(-mean);
  let k = 0;
  let p = rng.next();
  while (p > limit) {
    k++;
    p *= rng.next();
  }
  return k;
};

const LOG_RATE = Math.log(0.1);
const EXPOSURE = 100;
const PRIOR = { logMean: Math.log(0.05), logSd: 2 };
const TAU_PRIOR = { logMean: Math.log(0.3), logSd: 1 };

/** 40 sessions of 100 laps each: per session log-rate = LOG_RATE + τ · z. */
const sessions = (rng: ReturnType<typeof seeded>, tau: number): { events: number; exposure: number; weight: number }[] =>
  Array.from({ length: 40 }, () => ({ events: poisson(rng, EXPOSURE * Math.exp(LOG_RATE + tau * rng.gauss())), exposure: EXPOSURE, weight: 1 }));

describe('rateLevel', () => {
  it('rateLevel: overdispersed counts (planted session τ 0.5 in logs) give τ within [lo, hi]', () => {
    const rng = seeded(43);
    const sims = 20;
    let covered = 0;
    let centred = 0;
    for (let sim = 0; sim < sims; sim++) {
      const r = rateLevel(PRIOR, { round: 0.01, session: TAU_PRIOR }, 4, sessions(rng, 0.5));
      expect(r.tauSession).toBeDefined();
      if (r.tauSession !== undefined && r.tauSession.lo <= 0.5 && 0.5 <= r.tauSession.hi) covered++;
      if (Math.abs(r.logMean - LOG_RATE) <= 3 * r.logSd) centred++;
    }
    expect(covered / sims).toBeGreaterThanOrEqual(0.8);
    expect(centred / sims).toBeGreaterThanOrEqual(0.9);
  });

  it('rateLevel: Poisson counts give a τ near 0', () => {
    const rng = seeded(44);
    const r = rateLevel(PRIOR, { round: 0.01, session: TAU_PRIOR }, 4, sessions(rng, 0));
    expect(r.tauSession?.median).toBeGreaterThan(0);
    expect(r.tauSession?.median).toBeLessThan(0.2);
    const over = rateLevel(PRIOR, { round: 0.01, session: TAU_PRIOR }, 4, sessions(seeded(44), 0.5));
    expect(r.tauSession?.median).toBeLessThan(over.tauSession?.median as number);
  });

  it('with both τs fixed it learns none and returns no τ', () => {
    const r = rateLevel(PRIOR, { round: 0.1, session: 0.3 }, 4, sessions(seeded(45), 0.3));
    expect(r.tauRound).toBeUndefined();
    expect(r.tauSession).toBeUndefined();
    expect(Number.isFinite(r.logMean)).toBe(true);
    expect(r.logSd).toBeGreaterThan(0);
  });

  it('no session gives the prior; zero events stay finite', () => {
    const none = rateLevel(PRIOR, { round: 0.1, session: 0.3 }, 4, []);
    expect(none.logMean).toBeCloseTo(PRIOR.logMean, 3);
    expect(none.logSd).toBeCloseTo(PRIOR.logSd, 3);
    const zero = rateLevel(PRIOR, { round: 0.1, session: 0.3 }, 4, [{ events: 0, exposure: 50, weight: 1 }]);
    expect(Number.isFinite(zero.logMean)).toBe(true);
    expect(zero.logMean).toBeLessThan(PRIOR.logMean);
  });

  it('an age weight below 1 lets a session count less', () => {
    const base = [{ events: 10, exposure: 100, weight: 1 }];
    const fresh = rateLevel(PRIOR, { round: 0.1, session: 0.3 }, 4, [...base, { events: 40, exposure: 100, weight: 1 }]);
    const old = rateLevel(PRIOR, { round: 0.1, session: 0.3 }, 4, [...base, { events: 40, exposure: 100, weight: 0.25 }]);
    expect(old.logMean).toBeLessThan(fresh.logMean);
  });
});

// `rateLevel`'s budget (race model Plan 2, M2b; R43): at most 2 ms per profile (30 sessions, its session τ learned).
// Each profile counts its best of several passes, so machine load cannot flake it (docs/testing.md 6).
import { describe, expect, it } from 'vitest';
import { rateLevel } from '../../../src/shared/estimation/index.ts';
import { seeded } from './support.ts';

const PASSES = 10;
const TARGET_MS = 2;

describe('rateLevel budget', () => {
  it(`budget: under ${TARGET_MS} ms per profile`, () => {
    const rng = seeded(83);
    const profiles = Array.from({ length: 20 }, () =>
      Array.from({ length: 30 }, () => ({ events: Math.floor(6 * rng.next()), exposure: 50 + 30 * rng.next(), weight: 0.3 + 0.7 * rng.next() })),
    );
    const prior = { logMean: Math.log(0.05), logSd: 1 };
    const tau = { round: 0.1, session: { logMean: Math.log(0.3), logSd: 1 } };
    for (const sessions of profiles) rateLevel(prior, tau, 4, sessions); // warm
    let total = 0;
    for (const sessions of profiles) {
      let best = Infinity;
      for (let k = 0; k < PASSES; k++) {
        const start = performance.now();
        rateLevel(prior, tau, 4, sessions);
        best = Math.min(best, performance.now() - start);
      }
      total += best;
    }
    const perProfile = total / profiles.length;
    console.info(`[rateLevel budget] ${perProfile.toFixed(3)} ms per profile (target ${TARGET_MS} ms)`);
    expect(perProfile).toBeLessThan(TARGET_MS);
  });
});

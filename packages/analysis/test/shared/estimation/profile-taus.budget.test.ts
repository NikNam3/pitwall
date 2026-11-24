// `profileTaus`' budget (race model Plan 2, M2b; R61): over 40 profiles × 30 sessions at most 1 s per call. The best of
// several passes counts, so machine load cannot flake it (docs/testing.md 6).
import { describe, expect, it } from 'vitest';
import { profileTaus } from '../../../src/shared/estimation/index.ts';
import { nestedLogLik, seeded, simulateNested } from './support.ts';

const PASSES = 3;
const TARGET_MS = 1000;

describe('profileTaus budget', () => {
  it(`budget: 40 profiles × 30 sessions under ${TARGET_MS} ms`, () => {
    const rng = seeded(82);
    const sizes = Array.from({ length: 15 }, () => 2);
    const profiles = Array.from({ length: 40 }, (_, i) => {
      const rounds = simulateNested(rng, sizes, 0, 0.2, 0.4, 0.05);
      return { id: `driver:ai:${i}`, logLik: (lr: number, ls: number): number => nestedLogLik(rounds, Math.exp(lr), Math.exp(ls)) };
    });
    const parent = { round: { logMean: Math.log(0.2), logSd: 1 }, session: { logMean: Math.log(0.3), logSd: 1 } };
    const spread = { logMean: Math.log(0.2), logSd: 1 };
    profileTaus(profiles, parent, spread); // warm
    let best = Infinity;
    for (let k = 0; k < PASSES; k++) {
      const start = performance.now();
      profileTaus(profiles, parent, spread);
      best = Math.min(best, performance.now() - start);
    }
    console.info(`[profileTaus budget] ${best.toFixed(1)} ms (target ${TARGET_MS} ms)`);
    expect(best).toBeLessThan(TARGET_MS);
  });
});

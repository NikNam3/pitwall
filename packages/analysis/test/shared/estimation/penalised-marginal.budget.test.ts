// `penalisedMarginal`'s budget (race model Plan 2, M2b): over 20 profiles × 40 sessions at most 1 s per call. The best
// of several passes counts, so machine load cannot flake it (docs/testing.md 6).
import { describe, expect, it } from 'vitest';
import { penalisedMarginal } from '../../../src/shared/estimation/index.ts';
import { nestedLogLik, seeded, simulateNested } from './support.ts';

const PASSES = 3;
const TARGET_MS = 1000;

describe('penalisedMarginal budget', () => {
  it(`budget: 20 profiles × 40 sessions under ${TARGET_MS} ms`, () => {
    const rng = seeded(81);
    const sizes = Array.from({ length: 20 }, () => 2);
    const profiles = Array.from({ length: 20 }, () => simulateNested(rng, sizes, 0, 0.21, 0.44, 0.05));
    const logLik = (lt: Float64Array): number =>
      profiles.reduce((s, rounds) => s + nestedLogLik(rounds, Math.exp(lt[1] as number), Math.exp(lt[0] as number)), 0);
    const priors = [
      { logMean: Math.log(0.3), logSd: 1 },
      { logMean: Math.log(0.2), logSd: 1 },
    ];
    penalisedMarginal(logLik, priors); // warm
    let best = Infinity;
    for (let k = 0; k < PASSES; k++) {
      const start = performance.now();
      penalisedMarginal(logLik, priors);
      best = Math.min(best, performance.now() - start);
    }
    console.info(`[penalisedMarginal budget] ${best.toFixed(1)} ms (target ${TARGET_MS} ms)`);
    expect(best).toBeLessThan(TARGET_MS);
  });
});

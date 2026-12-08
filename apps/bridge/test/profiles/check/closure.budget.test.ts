// The closure's speed target (FIXRUN5 lane CHECK; run5 revision §5 "Speed"; docs/testing.md 6): D6's per-window
// self-observation (a held race's levels as of each window's start) must keep the closure fast. Target: `closureFolds`
// over the closure's level world with the run5 terms planted (four rounds of a practice and a race, leave-round-out,
// `closure-world.ts`) within `TARGET_MS`, at most twice what the closure took on the test phase's base (race-model/fixrun5
// 8291c5a2, measured `BASE_MS`: best of 3 warm passes on the laptop, one thread). The code under test reads no timer; one
// warm pass, then the best of the timed passes counts, so machine load cannot flake it. Run alone: `pnpm test:budget <this file>`.
import { describe, expect, it } from 'vitest';
import { closureFolds } from '../../../src/profiles/check/closure.ts';
import { memoryStatsCache } from '../../../src/profiles/learn/chain.ts';
import { T_MS } from '../../../../../packages/analysis/test/shared/closure/support.ts';
import { BASE_ID, closureWorld } from './closure-world.ts';

/** The closure world's fold on the test phase's base (ms; best of 3 warm passes: 173 and 197 in two runs, 2026-12-08). */
const BASE_MS = 185;
/** At most twice the base (run5 revision §5). */
const TARGET_MS = 2 * BASE_MS;
const PASSES = 3;

describe('closure budget', () => {
  it(`the closure world's folds (run5 terms planted) within ${TARGET_MS} ms (2 × the base's ${BASE_MS} ms; best of ${PASSES} warm passes)`, { timeout: 300_000 }, () => {
    const rounds = ['r0', 'r1', 'r2', 'hi'].map((round) => ({ round, levelMs: T_MS }));
    const times: number[] = [];
    for (let pass = 0; pass <= PASSES; pass++) {
      // a fresh world and cache each pass: the statistics are measured anew, as a CLI run measures them
      const world = closureWorld(rounds, { terms: true });
      const started = performance.now();
      const folds = closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID]);
      const ms = performance.now() - started;
      expect(folds.length).toBe(world.sessions.length);
      if (pass > 0) times.push(ms);
    }
    const best = Math.min(...times);
    console.info(`[closure budget] best ${best.toFixed(0)} ms of ${times.map((t) => t.toFixed(0)).join(', ')} (target ${TARGET_MS} ms)`);
    expect(best).toBeLessThan(TARGET_MS);
  });
});

// `wear-factors`' observe speed target (simulator switch IMR; math §8.1, R18; the user's ruling 2026-12-14, option a):
// every `observe` sensitivity is the secant of its value over the read's own spread, the session's observations again
// at each read's two points; `observe` runs live in refinement (`shared/refine`, quick, main thread), so the shifted
// passes start from the base pass's solution and share what they can with it. Target: on the statistic of the first
// session of `checkEstimator`'s first draw (seed 1, as `estimators.test.ts` builds it; its generators copied in
// `draws.ts`), at the draw's values, the best of 5 `observe` calls (after one warm-up) of each estimator with read
// sensitivities is at most 3 × the best of 5 of its base pass alone (the observations function `observe` calls, at the
// values read, no sensitivity), measured in the same run: relative, so the machine does not matter. The base pass is
// named here as an implementation detail: `observations.ts`' `driverNoiseObs`, `tyreObs`, `overallObs`,
// `compoundObs(c)`, `driverObs`. The timer is in this test only.
import { createRng, type DeepReadonly, type Estimator, type ReadValue, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { compoundObs, driverNoiseObs, driverObs, overallObs, tyreObs } from '../../src/wear-factors/observations.ts';
import type { SessionWear, WearStat } from '../../src/wear-factors/wear.ts';
import { WEAR_FACTORS_ESTIMATORS } from '../../src/wear-factors/index.ts';
import { simulateCompound, simulateDriver, simulateDriverLapNoise, simulateOverall, simulateTyre } from './draws.ts';
import { CTX, IDS, readOf, SLICKS } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const PASSES = 5;
/** At most 3 × the base pass's time (the user's ruling 2026-12-14). */
const RATIO = 3;

/** `checkEstimator`'s first draw: `simulate(createRng(seed × 7919 + 0))`, seed 1 (its default, as estimators.test.ts runs it). */
const FIRST_DRAW_SEED = 7919;

/** Each estimator with read sensitivities: its draw and the observations function its `observe` calls (the base pass). */
const ROWS: readonly { id: string; simulate: (rng: Rng) => Simulated; base: (s: SessionWear, read: ReadValue) => unknown }[] = [
  { id: IDS.driverLapNoise, simulate: simulateDriverLapNoise, base: driverNoiseObs },
  { id: IDS.tyre, simulate: simulateTyre, base: tyreObs },
  { id: IDS.overall, simulate: simulateOverall, base: overallObs },
  ...SLICKS.map((c) => ({ id: IDS.compound(c), simulate: simulateCompound(c), base: compoundObs(c) })),
  { id: IDS.driver, simulate: simulateDriver, base: driverObs },
];

/** The calls of `run` one timed pass makes: doubled until a pass of the base takes at least 5 ms (short passes flake). */
const batchFor = (run: () => void): number => {
  let n = 1;
  for (;;) {
    const start = performance.now();
    for (let k = 0; k < n; k++) run();
    if (performance.now() - start >= 5 || n >= 1 << 16) return n;
    n *= 2;
  }
};

/** The best of `PASSES` timed passes of `n` calls of `run`, after one warm-up call: the time of one call. */
const best = (run: () => void, n = 1): number => {
  run();
  let min = Infinity;
  for (let k = 0; k < PASSES; k++) {
    const start = performance.now();
    for (let j = 0; j < n; j++) run();
    min = Math.min(min, (performance.now() - start) / n);
  }
  return min;
};

const est = (id: string): AnyEstimator => {
  const e = WEAR_FACTORS_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`wear-factors defines no estimator ${id}`);
  return e;
};

describe('wear-factors observe budget: refit secants at most 3 × the base pass (math §8.1, R18; ruling 2026-12-14 a)', () => {
  for (const row of ROWS) {
    it(`budget: ${row.id}'s observe on the first draw's first session, at most ${RATIO} × its base pass`, () => {
      const e = est(row.id);
      const draw = row.simulate(createRng(FIRST_DRAW_SEED));
      const stat = e.measure(draw.sessions[0] as DeepReadonly<SessionSlice>, CTX) as WearStat;
      const read = readOf(draw.values ?? {});
      // the session is one the estimator takes, and its observation reads values: the target times real secants
      expect(stat.length).toBeGreaterThan(0);
      const obs = Object.values(e.observe(stat, read, CTX).values);
      expect(obs.some((o) => o.kind === 'normal' && Object.keys(o.sensitivities).length > 0)).toBe(true);

      const base = (): void => {
        for (const session of stat) row.base(session, read);
      };
      const n = batchFor(base);
      const baseMs = best(base, n);
      const observeMs = best(() => e.observe(stat, read, CTX), n);
      console.info(`[wear-factors observe budget] ${row.id}: observe ${observeMs.toFixed(2)} ms, base pass ${baseMs.toFixed(2)} ms, ratio ${(observeMs / baseMs).toFixed(2)} (target ≤ ${RATIO})`);
      expect(observeMs).toBeLessThanOrEqual(RATIO * baseMs);
    }, 300_000);
  }
});

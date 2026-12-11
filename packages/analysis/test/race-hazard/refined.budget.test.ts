// E15's speed targets (race model Plan 2, Global constraints "Speed targets"): each of `race-hazard`'s refined
// calculators ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis
// sessions loaded) and each round calculator ≤ 150 ms per run (three full basis sessions). Each figure is the best of
// several warm passes, so machine load cannot flake it (docs/testing.md 6). The timer is in this test only.
import { known, type LapRecord } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { RACE_HAZARD_ESTIMATORS } from '../../src/race-hazard/estimators.ts';
import { refinedCalculator, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { basisOf, learned, merged, stored } from '../shared/refine/support.ts';
import { IDS, SC, SC_LAPS, VSC, VSC_LAPS, declaredValues, pick } from './estimator-support.ts';

const PASSES = 5;
const REFINED_MS = 2;
const ROUND_MS = 150;

const race = longRace();
const finalLaps = race.viewAt(race.lastFrame).history.laps as readonly LapRecord[];
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc = { track: 'track:3', car: cars.map((c) => `car:${c}`), tyre: { 16: 'tyre:16' }, aiDriver: cars.map((c) => `driver:ai:${c}`), humanDriver: cars.map(() => null) };
const BASIS = basisOf(['fp1', 'fp2', 'q1'].map((uid, i) => stored({ uid, kind: i < 2 ? 'practice' : 'qualifying', laps: [...finalLaps], association: assoc })));
const VALUES = merged(declaredValues(['track:3']), {
  'track:3': Object.fromEntries([SC, VSC, SC_LAPS, VSC_LAPS].map((k) => [k, learned(k.endsWith('Laps') ? 3 : 0.012, k.endsWith('Laps') ? 0.5 : 0.004)])),
});

const viewAt = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => {
  const v = race.viewAt(frame, outputs === undefined ? {} : { outputs });
  return { ...v, basis: BASIS, profiles: known({ snapshot: 'S', association: assoc, values: VALUES }, 0) };
};

const best = (run: () => void): number => {
  run();
  let min = Infinity;
  for (let k = 0; k < PASSES; k++) {
    const start = performance.now();
    run();
    min = Math.min(min, performance.now() - start);
  }
  return min;
};

describe('race-hazard refinement budgets (E15)', () => {
  for (const id of Object.values(IDS)) {
    it(`budget: round:${id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const calc = roundCalculator(pick(RACE_HAZARD_ESTIMATORS, id));
      const view = viewAt(race.framesOfLap(70)[0]!);
      const ms = best(() => calc.compute(view));
      console.info(`[race-hazard budget] round:${id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const e = pick(RACE_HAZARD_ESTIMATORS, id);
      const frames = race.framesOfLap(70);
      const roundOut = roundCalculator(e).compute(viewAt(frames[0]!));
      const views = frames.map((f) => viewAt(f, new Map([[roundId(e.id), roundOut]])));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, { live: ['laps'] });
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, new Map([[roundId(e.id), roundOut]])), views, PASSES) / views.length;
      console.info(`[race-hazard budget] refined:${id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }
});

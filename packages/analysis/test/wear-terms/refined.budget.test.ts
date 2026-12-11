// E13's speed targets (race model Plan 2, Global constraints "Speed targets"): each of `wear-terms`' refined
// calculators ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis
// sessions loaded) and each round calculator ≤ 150 ms per run (three full basis sessions). Each figure is the best of
// several warm passes, so machine load cannot flake it (docs/testing.md 6). The timer is in this test only.
import { known, type LapRecord } from '@pitwall/domain';
import type { Calculator, EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { WEAR_TERMS_ESTIMATORS } from '../../src/wear-terms/estimators.ts';
import * as REFINED from '../../src/wear-terms/refined.ts';
import { refinedId, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { basisOf, learned, merged, stored } from '../shared/refine/support.ts';
import { IDS, SC, VSC, declaredValues, pick } from './support.ts';

const PASSES = 5;
const REFINED_MS = 2;
const ROUND_MS = 150;

const race = longRace();
const finalLaps = race.viewAt(race.lastFrame).history.laps as readonly LapRecord[];
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc = { track: 'track:3', car: cars.map((c) => `car:${c}`), tyre: { 16: 'tyre:16', 17: 'tyre:17', 18: 'tyre:18' }, aiDriver: cars.map((c) => `driver:ai:${c}`), humanDriver: cars.map(() => null) };
const BASIS = basisOf(['fp1', 'fp2', 'q1'].map((uid, i) => stored({ uid, kind: i < 2 ? 'practice' : 'qualifying', laps: [...finalLaps], association: assoc })));
const VALUES = merged(declaredValues(['track:3', 'tyre:16', 'tyre:17', 'tyre:18', ...cars.map((c) => `driver:ai:${c}`)]), {
  'tyre:18': Object.fromEntries([SC, VSC].map((k) => [k, learned(0.36, 0.05)])),
});

const viewAt = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => {
  const v = race.viewAt(frame, outputs === undefined ? {} : { outputs });
  return { ...v, basis: BASIS, profiles: known({ snapshot: 'S', association: assoc, values: VALUES }, 0) };
};

/** The unit's exported refined calculator of estimator `id` (its declared live tags). */
const refinedOf = (id: string) => {
  const c = (Object.values(REFINED) as unknown[]).find((x) => typeof x === 'object' && x !== null && (x as { id?: unknown }).id === refinedId(id));
  if (c === undefined) throw new Error(`wear-terms/refined.ts exports no refined calculator of ${id}`);
  return c as Calculator;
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

describe('wear-terms refinement budgets (E13)', () => {
  for (const id of Object.values(IDS)) {
    it(`budget: round:${id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const calc = roundCalculator(pick(WEAR_TERMS_ESTIMATORS, id));
      const view = viewAt(race.framesOfLap(70)[0]!);
      const ms = best(() => calc.compute(view));
      console.info(`[wear-terms budget] round:${id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const e = pick(WEAR_TERMS_ESTIMATORS, id);
      const frames = race.framesOfLap(70);
      const roundOut = roundCalculator(e).compute(viewAt(frames[0]!));
      const views = frames.map((f) => viewAt(f, new Map([[roundId(e.id), roundOut]])));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedOf(id);
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, new Map([[roundId(e.id), roundOut]])), views, PASSES) / views.length;
      console.info(`[wear-terms budget] refined:${id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }
});

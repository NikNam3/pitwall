// `driver-pace`'s speed targets (race model Plan 2, Global constraints "Speed targets"; E11): each refined calculator
// ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis sessions
// loaded) and each round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its triggers). The
// basis sessions are full practices of the same twenty AI cars (30 laps each: what the offset measures). Each figure is
// the best of several warm passes, so machine load cannot flake it (docs/testing.md 6). The timer is in this test only.
import { carDriverSpans, known, type Association, type ProfileId } from '@pitwall/domain';
import { createRng, type EngineView, type Estimator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { DRIVER_PACE_ESTIMATORS, refinedCalculator, refinedId, roundCalculator, roundId } from '../../src/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { fromScratch, learned, openDriverSpan } from '../shared/refine/support.ts';
import { AI_DRIVERS, aiDriverOf, basisOf, carOfSlot, driverSession, driverValues, KEY, levelsStubOutputs, LIVE, merged, MODE_ID, SLOPE_ID, storedOf, TAU_ROUND, TAU_SESSION } from './support.ts';

const PASSES = 5;
/** At most 2 ms per pass of a refined calculator (Global constraints). */
const REFINED_MS = 2;
/** At most 150 ms per run of a round calculator (Global constraints). */
const ROUND_MS = 150;

const race = longRace();
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc: Association = { track: 'track:3', car: cars.map(carOfSlot), tyre: { 16: 'tyre:16', 17: 'tyre:17', 18: 'tyre:18', 19: 'tyre:19', 7: 'tyre:7', 8: 'tyre:8' }, aiDriver: cars.map(aiDriverOf), humanDriver: cars.map(() => null) };

/** Every value the lap formula holds; every AI driver's learned offset and τs. */
const VALUES = merged(
  driverValues(),
  Object.fromEntries(AI_DRIVERS.map((d, i): [ProfileId, Record<string, ReturnType<typeof learned>>] => [d, { [KEY]: learned(0.0002 * (i - 10), 0.001), [TAU_ROUND]: learned(0.0015, 0), [TAU_SESSION]: learned(0.002, 0) }])),
);

const BASIS = basisOf([1, 2, 3].map((i) => storedOf(driverSession({ ref: `b${i}`, kind: 'practice', rng: createRng(10 + i), offsets: {}, laps: 30 }), `b${i}`)));
const OPEN = cars.map((c) => openDriverSpan(c, 'ai', 0));

/** The long race's view at `frame`, every car AI-driven, with the profiles and the three basis practices. */
const viewAt = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => {
  const v = race.viewAt(frame, outputs === undefined ? {} : { outputs });
  const situation = { ...v.situation, byMachine: { ...v.situation.byMachine, [carDriverSpans.machine]: OPEN } } as EngineView['situation'];
  return { ...v, situation, basis: BASIS, profiles: known({ snapshot: 'S', association: assoc, values: VALUES }, 0) };
};

const best = (run: () => void): number => {
  run(); // warm
  let min = Infinity;
  for (let k = 0; k < PASSES; k++) {
    const start = performance.now();
    run();
    min = Math.min(min, performance.now() - start);
  }
  return min;
};

/**
 * The outputs every estimator before `e` in the unit's chain hands on at `frame` (their round and refined outputs), with
 * `session-levels.levels`' (E8, not built yet: planted, no level of its own): what `e`'s calculators read. Untimed.
 */
const upstreamAt = (e: Estimator<unknown>, frame: number): Map<string, unknown> => {
  const outputs = levelsStubOutputs(roundId, refinedId);
  for (const u of DRIVER_PACE_ESTIMATORS as readonly Estimator<unknown>[]) {
    if (u.id === e.id) break;
    outputs.set(roundId(u.id), roundCalculator(u).compute(viewAt(frame, outputs)));
    outputs.set(refinedId(u.id), fromScratch(refinedCalculator(u, { live: LIVE }), viewAt(frame, outputs)));
  }
  return outputs;
};

describe('driver-pace refinement budgets', () => {
  for (const e of DRIVER_PACE_ESTIMATORS as readonly Estimator<unknown>[]) {
    it(`budget: round:${e.id}, three full basis practices, at most ${ROUND_MS} ms per run`, () => {
      const frame = race.framesOfLap(70)[0]!;
      const view = viewAt(frame, upstreamAt(e, frame));
      const calc = roundCalculator(e);
      expect(calc.compute(view).known).toBe(true);
      const ms = best(() => calc.compute(view));
      console.info(`[driver-pace budget] round:${e.id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${e.id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const outputs = upstreamAt(e, frames[0]!);
      outputs.set(roundId(e.id), roundCalculator(e).compute(viewAt(frames[0]!, outputs)));
      const views = frames.map((f) => viewAt(f, outputs));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, { live: LIVE });
      expect(fromScratch(calc, views[0]!).known).toBe(true);
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, outputs), views, PASSES) / views.length;
      console.info(`[driver-pace budget] refined:${e.id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }

  it('the budgets run for the rows’ estimators driver-pace.offset (E11), driver-pace.difficulty-slope and driver-pace.race-mode (E9)', () => {
    expect((DRIVER_PACE_ESTIMATORS as readonly Estimator<unknown>[]).map((e) => e.id)).toEqual(expect.arrayContaining(['driver-pace.offset', SLOPE_ID, MODE_ID]));
  });
});

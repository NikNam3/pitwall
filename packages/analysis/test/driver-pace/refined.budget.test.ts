// `driver-pace`'s speed targets (race model Plan 2, Global constraints "Speed targets"; E11): each refined calculator
// ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis sessions
// loaded) and each round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its triggers). The
// basis sessions are full practices of the same twenty AI cars (30 laps each: what the offset measures). Each figure is
// the best of several warm passes, so machine load cannot flake it (docs/testing.md 6). The timer is in this test only.
import { carDriverSpans, known, type Association, type ProfileId } from '@pitwall/domain';
import { createRng, type EngineView, type Estimator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { DRIVER_PACE_ESTIMATORS, refinedCalculator, roundCalculator, roundId } from '../../src/index.ts';
import { learned, openDriverSpan } from '../shared/refine/support.ts';
import { AI_DRIVERS, aiDriverOf, basisOf, carOfSlot, driverSession, driverValues, KEY, LIVE, merged, storedOf, TAU_ROUND, TAU_SESSION } from './support.ts';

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

describe('driver-pace refinement budgets', () => {
  for (const e of DRIVER_PACE_ESTIMATORS as readonly Estimator<unknown>[]) {
    it(`budget: round:${e.id}, three full basis practices, at most ${ROUND_MS} ms per run`, () => {
      const view = viewAt(race.framesOfLap(70)[0]!);
      const calc = roundCalculator(e);
      expect(calc.compute(view).known).toBe(true);
      const ms = best(() => calc.compute(view));
      console.info(`[driver-pace budget] round:${e.id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${e.id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const outputs = new Map<string, unknown>([[roundId(e.id), roundCalculator(e).compute(viewAt(frames[0]!))]]);
      const views = frames.map((f) => viewAt(f, outputs));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, { live: LIVE });
      expect(calc.compute(views[0]!).known).toBe(true);
      const ms =
        best(() => {
          for (const v of views) calc.compute(v);
        }) / views.length;
      console.info(`[driver-pace budget] refined:${e.id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }

  it('the budgets run for the row’s estimator driver-pace.offset', () => {
    expect((DRIVER_PACE_ESTIMATORS as readonly Estimator<unknown>[]).map((e) => e.id)).toContain('driver-pace.offset');
  });
});

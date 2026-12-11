// `tyre-warmup`'s speed targets (race model Plan 2, Global constraints "Speed targets"; E10): each refined calculator
// ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis sessions
// loaded) and each round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its triggers). The
// basis sessions are full practices of ten AI cars (30 laps each, a stop and an out-lap per car, every lap's 50
// mini-sector crossings: what the warm-up measures). The upstream levels (`session-levels.levels`, not on this base)
// are planted as their outputs. Each figure is the best of several warm passes, so machine load cannot flake it
// (docs/testing.md 6). The timer is in this test only.
import { carDriverSpans, known, type Association, type ProfileId } from '@pitwall/domain';
import { createRng, type EngineView, type Estimator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { refinedCalculator, roundCalculator, roundId, TYRE_WARMUP_ESTIMATORS } from '../../src/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { fromScratch, learned, openDriverSpan } from '../shared/refine/support.ts';
import { aiDriverOf, basisOf, KEYS, LAPS, levelsOutputs, LIVE, merged, SLICKS, storedOf, tyreOf, warmSession, warmValues } from './support.ts';

const PASSES = 5;
/** At most 2 ms per pass of a refined calculator (Global constraints). */
const REFINED_MS = 2;
/** At most 150 ms per run of a round calculator (Global constraints). */
const ROUND_MS = 150;

const race = longRace();
const cars = Array.from({ length: 20 }, (_, c) => c);
const carOf = (slot: number): ProfileId => `car:${Math.floor(slot / 2)}`;
const assoc: Association = { track: 'track:3', car: cars.map(carOf), tyre: { 16: 'tyre:16', 17: 'tyre:17', 18: 'tyre:18', 19: 'tyre:19', 7: 'tyre:7', 8: 'tyre:8' }, aiDriver: cars.map(aiDriverOf), humanDriver: cars.map(() => null) };

/** Every value the lap formula holds for the twenty cars; every slick's learned warm-up with its τs. */
const VALUES = merged(
  warmValues({ aiDrivers: cars.map(aiDriverOf), cars: Array.from({ length: 10 }, (_, t) => `car:${t}`) }),
  Object.fromEntries(
    [...SLICKS.map(tyreOf), 'tyre:19'].map((p) => [p, Object.fromEntries(LAPS.flatMap((lap) => [[KEYS[lap], learned(300, 300)], [`${KEYS[lap]}.tauRound`, learned(150, 30)], [`${KEYS[lap]}.tauSession`, learned(200, 30)]]))]),
  ),
);

const BASIS = basisOf([1, 2, 3].map((i) => storedOf(warmSession({ ref: `b${i}`, kind: 'practice', rng: createRng(10 + i), laps: 30 }), `b${i}`)));
const OPEN = cars.map((c) => openDriverSpan(c, 'ai', 0));
const LEVELS = levelsOutputs('track:3', 90_000);

/** The long race's view at `frame`, every car AI-driven, with the profiles, the three basis practices and the upstream levels' outputs. */
const viewAt = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => {
  const v = race.viewAt(frame, { outputs: new Map([...LEVELS, ...(outputs ?? [])]) });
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

describe('tyre-warmup refinement budgets', () => {
  for (const e of TYRE_WARMUP_ESTIMATORS as readonly Estimator<unknown>[]) {
    it(`budget: round:${e.id}, three full basis practices, at most ${ROUND_MS} ms per run`, () => {
      const view = viewAt(race.framesOfLap(70)[0]!);
      const calc = roundCalculator(e);
      expect(calc.compute(view).known).toBe(true);
      const ms = best(() => calc.compute(view));
      console.info(`[tyre-warmup budget] round:${e.id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${e.id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const outputs = new Map<string, unknown>([[roundId(e.id), roundCalculator(e).compute(viewAt(frames[0]!))]]);
      const views = frames.map((f) => viewAt(f, outputs));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, { live: LIVE });
      expect(fromScratch(calc, views[0]!).known).toBe(true);
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, outputs), views, PASSES) / views.length;
      console.info(`[tyre-warmup budget] refined:${e.id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }

  it('the budgets run for the row’s two estimators', () => {
    expect((TYRE_WARMUP_ESTIMATORS as readonly Estimator<unknown>[]).length).toBe(2);
  });
});

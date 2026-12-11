// `track-evolution`'s speed targets (race model Plan 2, Global constraints "Speed targets"; E4): its refined calculator
// ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis sessions
// loaded) and its round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its triggers). Every
// car AI-driven; the track's γ and evolution learned, every slick's tyre values learned. Each figure is the best of
// several warm passes, so machine load cannot flake it (docs/testing.md 6). The timer is in this test only.
import { carDriverSpans, carId, known, type Association, type EntryKey, type ProfileId, type ProfileValue, type Span } from '@pitwall/domain';
import type { EngineView, Estimator, StoredSession } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { refinedCalculator, roundCalculator, roundId, TRACK_EVOLUTION_ESTIMATORS } from '../../src/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { basisOf, learned, openDriverSpan, seatOf } from '../shared/refine/support.ts';
import { curveValues, declaredValues, lapNoiseValues, offsetValues, scaleValues, SLICKS, tyreOf, CODE } from '../tyre-pace/support.ts';
import { EVOLUTION, FUEL_EFFECT, LIVE, LIVE_TRACK, merged, perSetting, RACE_LENGTHS } from './support.ts';

const PASSES = 5;
/** At most 2 ms per pass of a refined calculator (Global constraints). */
const REFINED_MS = 2;
/** At most 150 ms per run of a round calculator (Global constraints). */
const ROUND_MS = 150;

const race = longRace();
const final = race.viewAt(race.lastFrame).history;
const cars = Array.from({ length: 20 }, (_, c) => c);
const tyre: Record<number, ProfileId> = Object.fromEntries([...SLICKS, CODE.inter, CODE.wet].map((k) => [k, tyreOf(k)]));
const DRIVERS: readonly ProfileId[] = cars.map((c) => `driver:ai:${c}`);
const assoc: Association = { track: LIVE_TRACK, car: cars.map((c) => `car:${c % 10}`), tyre, aiDriver: [...DRIVERS], humanDriver: cars.map(() => null) };

/** Track 3's learned γ and evolution (every setting's copy, evolution's τs), the populations as declared, every slick's tyre values, every driver's lap noise. */
const VALUES: Record<ProfileId, Record<EntryKey, ProfileValue>> = merged(
  declaredValues('track-evolution', 'track', [LIVE_TRACK]),
  declaredValues('tyre-pace', 'tyre', SLICKS.map(tyreOf)),
  declaredValues('tyre-pace', 'driver', DRIVERS),
  offsetValues(),
  curveValues(),
  scaleValues(),
  lapNoiseValues(120, undefined, DRIVERS),
  perSetting(LIVE_TRACK, FUEL_EFFECT, () => learned(28, 3)),
  perSetting(LIVE_TRACK, EVOLUTION, () => learned(-0.0001, 0.00003)),
  ...[EVOLUTION, ...RACE_LENGTHS.map((rl) => `${EVOLUTION}#${rl}`)].map((key) => ({ [LIVE_TRACK]: { [`${key}.tauRound`]: learned(0.0001, 0), [`${key}.tauSession`]: learned(0.00015, 0) } })),
);

/** A full stored session of the long race, every car AI-driven throughout (closed car-driver spans). */
const storedRace = (uid: string): StoredSession => {
  const end = race.lastFrame + 1;
  const drivers: Span[] = cars.map((c) => ({ machine: carDriverSpans.machine, id: 0, carId: carId(c), kind: 'ai', start: 0, end: end * 1000, confirmed: true, detail: undefined, startFrame: 0, endFrame: end }) as Span);
  return {
    sessionUid: uid as never,
    weekendId: 'w1',
    playerCar: carId(0),
    cars: cars.map((c) => ({ carId: carId(c), carKey: seatOf(c) })),
    projection: { ...final, spans: { ...final.spans, [carDriverSpans.machine]: drivers } } as StoredSession['projection'],
    association: assoc,
    startedAt: '2026-11-20T10:00:00Z',
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(70, 0) },
  };
};
const BASIS = basisOf(['r1', 'r2', 'r3'].map(storedRace));
const OPEN = cars.map((c) => openDriverSpan(c, 'ai', 0));

/** The long race's view at `frame`, every car AI-driven, with the profiles and the three basis sessions. */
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

describe('track-evolution refinement budgets', () => {
  for (const e of (TRACK_EVOLUTION_ESTIMATORS ?? []) as readonly Estimator<unknown>[]) {
    it(`budget: round:${e.id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const view = viewAt(race.framesOfLap(70)[0]!);
      const calc = roundCalculator(e);
      const ms = best(() => calc.compute(view));
      console.info(`[track-evolution budget] round:${e.id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${e.id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const outputs = new Map<string, unknown>([[roundId(e.id), roundCalculator(e).compute(viewAt(frames[0]!))]]);
      const views = frames.map((f) => viewAt(f, outputs));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, { live: LIVE });
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, outputs), views, PASSES) / views.length;
      console.info(`[track-evolution budget] refined:${e.id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }

  it('the budgets run for the row’s one estimator', () => {
    expect(((TRACK_EVOLUTION_ESTIMATORS ?? []) as readonly Estimator<unknown>[]).length).toBe(1);
  });
});

// `tyre-pace`'s speed targets (race model Plan 2, Global constraints "Speed targets"; E3): each of its refined
// calculators ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis
// sessions loaded) and each round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its
// triggers). Every car AI-driven, every slick's values learned. Each figure is the best of several warm passes, so
// machine load cannot flake it (docs/testing.md 6). The timer is in this test only.
import { carDriverSpans, carId, known, type Association, type EntryKey, type ProfileId, type ProfileValue, type Span } from '@pitwall/domain';
import { chainOrder, type EngineView, type Estimator, type StoredSession } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { refinedCalculator, roundCalculator, roundId, TYRE_PACE_ESTIMATORS } from '../../src/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { basisOf, learned, openDriverSpan, seatOf } from '../shared/refine/support.ts';
import { CODE, CURVE_KEYS, curveOf, driverDeclared, FRESH_OFFSET, fuelValues, DRIVER_LAP_NOISE, FIELD_LAP_NOISE, LIVE, LOSS_SCALE, merged, OFFSET, RACE_LENGTHS, SCALE_TRACK, SLICKS, tyreOf, tyreValues } from './support.ts';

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
const assoc: Association = { track: SCALE_TRACK, car: cars.map((c) => `car:${c % 10}`), tyre, aiDriver: [...DRIVERS], humanDriver: cars.map(() => null) };

/** Every slick's learned offset, curve and scale (with its τs); every AI driver's lap noise (with its τs); the populations as declared; the track's fuel effect. */
const VALUES = (() => {
  const own: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const code of SLICKS) {
    const byKey: Record<EntryKey, ProfileValue> = { [FRESH_OFFSET]: learned(OFFSET[code] as number, code === CODE.C3 ? 0 : 0.001) };
    CURVE_KEYS.forEach((k, i) => (byKey[k] = learned(curveOf(code)[i] as number, 20)));
    for (const key of [LOSS_SCALE, ...RACE_LENGTHS.map((rl) => `${LOSS_SCALE}#${rl}`)]) {
      byKey[key] = learned(1.3, 0.1);
      byKey[`${key}.tauRound`] = learned(0.1, 0);
      byKey[`${key}.tauSession`] = learned(0.15, 0);
    }
    own[tyreOf(code)] = byKey;
  }
  // R84: each driver's lap-noise factor against the field, and the track's field lap noise
  for (const d of DRIVERS) own[d] = { [DRIVER_LAP_NOISE]: learned(1.2, 0.15), [`${DRIVER_LAP_NOISE}.tauRound`]: learned(0.1, 0), [`${DRIVER_LAP_NOISE}.tauSession`]: learned(0.2, 0) };
  own[SCALE_TRACK] = { [FIELD_LAP_NOISE]: learned(100, 12), [`${FIELD_LAP_NOISE}.tauRound`]: learned(0.1, 0), [`${FIELD_LAP_NOISE}.tauSession`]: learned(0.2, 0) };
  return merged(tyreValues(), driverDeclared(DRIVERS), fuelValues(), own);
})();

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

describe('tyre-pace refinement budgets', () => {
  for (const e of (TYRE_PACE_ESTIMATORS ?? []) as readonly Estimator<unknown>[]) {
    it(`budget: round:${e.id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const view = viewAt(race.framesOfLap(70)[0]!);
      const calc = roundCalculator(e);
      const ms = best(() => calc.compute(view));
      console.info(`[tyre-pace budget] round:${e.id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${e.id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const outputs = new Map<string, unknown>();
      const chain = chainOrder(TYRE_PACE_ESTIMATORS as readonly Estimator<unknown>[]);
      for (const u of chain) outputs.set(roundId(u.id), roundCalculator(u).compute(viewAt(frames[0]!, outputs)));
      const views = frames.map((f) => viewAt(f, outputs));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, { live: LIVE });
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, outputs), views, PASSES) / views.length;
      console.info(`[tyre-pace budget] refined:${e.id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }

  it('the budgets run for the unit’s estimators', () => {
    expect(((TYRE_PACE_ESTIMATORS ?? []) as readonly Estimator<unknown>[]).length).toBeGreaterThan(0);
  });
});

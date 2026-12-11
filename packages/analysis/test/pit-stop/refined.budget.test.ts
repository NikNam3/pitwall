// `pit-stop`'s speed targets (race model Plan 2, Global constraints "Speed targets"; E1): each of its refined
// calculators ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis
// sessions loaded) and each round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its
// triggers). Every car AI-driven, its driver's four values learned. Each figure is the best of several warm passes, so
// machine load cannot flake it (docs/testing.md 6). The timer is in this test only.
import { carDriverSpans, carId, known, type Association, type EntryKey, type ProfileId, type ProfileValue, type Span } from '@pitwall/domain';
import { chainOrder, type EngineView, type Estimator, type StoredSession } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { PIT_STOP_ESTIMATORS, refinedCalculator, refinedId, roundCalculator, roundId } from '../../src/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { basisOf, fromScratch, learned, openDriverSpan, seatOf } from '../shared/refine/support.ts';
import { DRIVER_ODDS, JITTER_MS, LEVEL_MS, LEVEL_ODDS, merged, repairValues } from './mixture.ts';
import { KEYS, LIVE, populationValues } from './support.ts';

const PASSES = 5;
/** At most 2 ms per pass of a refined calculator (Global constraints). */
const REFINED_MS = 2;
/** At most 150 ms per run of a round calculator (Global constraints). */
const ROUND_MS = 150;

const race = longRace();
const final = race.viewAt(race.lastFrame).history;
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc: Association = { track: 'track:3', car: cars.map((c) => `car:${c % 10}`), tyre: { 16: 'tyre:16' }, aiDriver: cars.map((c) => `driver:ai:${c}`), humanDriver: cars.map(() => null) };

/** Every value of `pit-stop` per AI driver (and its τs) and of track 3 (the stop mixture, R87), the populations as declared. */
const VALUES = (() => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = { ...(merged(populationValues(), repairValues()) as Record<ProfileId, Record<EntryKey, ProfileValue>>) };
  for (const d of assoc.aiDriver as ProfileId[]) {
    const byKey: Record<EntryKey, ProfileValue> = {};
    for (const key of KEYS) {
      byKey[key] = learned(key === 'pit-stop.repairMs' ? 5200 : 1500, 50);
      byKey[`${key}.tauRound`] = learned(0.1, 0);
      byKey[`${key}.tauSession`] = learned(0.2, 0);
    }
    for (const key of DRIVER_ODDS) {
      byKey[key] = learned(0, 0.3);
      byKey[`${key}.tauRound`] = learned(0.2, 0);
      byKey[`${key}.tauSession`] = learned(0.2, 0);
    }
    out[d] = byKey;
  }
  const track: Record<EntryKey, ProfileValue> = { ...out['track:3'] };
  for (const key of [...LEVEL_ODDS, ...LEVEL_MS, JITTER_MS]) {
    track[`${key}.tauRound`] = learned(0.2, 0);
    track[`${key}.tauSession`] = learned(0.3, 0);
  }
  out['track:3'] = track;
  return out;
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

describe('pit-stop refinement budgets', () => {
  for (const e of PIT_STOP_ESTIMATORS as readonly Estimator<unknown>[]) {
    it(`budget: round:${e.id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const view = viewAt(race.framesOfLap(70)[0]!);
      const calc = roundCalculator(e);
      const ms = best(() => calc.compute(view));
      console.info(`[pit-stop budget] round:${e.id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${e.id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      // the upstream refined outputs a levelReads estimator reads: computed once, as the scheduler hands them on
      const outputs = new Map<string, unknown>();
      const chain = chainOrder(PIT_STOP_ESTIMATORS as readonly Estimator<unknown>[]);
      for (const u of chain) outputs.set(roundId(u.id), roundCalculator(u).compute(viewAt(frames[0]!, outputs)));
      for (const u of chain) if ((e.levelReads ?? []).includes(u.id)) outputs.set(refinedId(u.id), fromScratch(refinedCalculator(u, { live: LIVE }), viewAt(frames[0]!, outputs)));
      const views = frames.map((f) => viewAt(f, outputs));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, { live: LIVE });
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, outputs), views, PASSES) / views.length;
      console.info(`[pit-stop budget] refined:${e.id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }
});

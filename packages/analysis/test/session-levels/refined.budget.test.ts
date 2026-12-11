// `session-levels`' speed targets (race model Plan 2, Global constraints "Speed targets"; E5): each of its refined
// calculators ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis
// sessions loaded) and each round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its
// triggers). The long race's laps stand in for push sessions: the live view is a practice, the basis two practices and
// a qualifying (τ_S learns from push sessions only), every car AI-driven. Each figure is the best of several warm
// passes, so machine load cannot flake it (docs/testing.md 6). The timer is in this test only.
import { carDriverSpans, carId, known, weekendPhaseSpans, type Association, type EntryKey, type ProfileId, type ProfileValue, type Span } from '@pitwall/domain';
import { type EngineView, type Estimator, type StoredSession } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { refinedCalculator, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { SESSION_LEVELS_ESTIMATORS } from '../../src/session-levels/estimators.ts';
import { SESSION_LEVELS_LIVE } from '../../src/session-levels/refined.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { basisOf, openDriverSpan, seatOf } from '../shared/refine/support.ts';
import {
  AI_POPULATION,
  BASE,
  BASE_BETWEEN,
  CAR_OFFSET,
  CURVE_KEYS,
  declaredPv,
  DELTA,
  DIFFICULTY_SLOPE,
  DRIVER_OFFSET,
  EVOLUTION,
  FRESH_OFFSET,
  FUEL_EFFECT,
  learnedPv,
  LEVELS_ID,
  LOSS_SCALE,
  RACE_MODE,
  TAU_S,
  TAU_S_BETWEEN,
  TAU_W,
  TAU_W_BETWEEN,
  TRACK_POPULATION,
  WARMUP_KEYS,
} from './support.ts';

const PASSES = 5;
/** At most 2 ms per pass of a refined calculator (Global constraints). */
const REFINED_MS = 2;
/** At most 150 ms per run of a round calculator (Global constraints). */
const ROUND_MS = 150;

const race = longRace();
const final = race.viewAt(race.lastFrame).history;
const cars = Array.from({ length: 20 }, (_, c) => c);
const TRACK: ProfileId = 'track:3';
const TYRES: Record<number, ProfileId> = Object.fromEntries(Array.from({ length: 32 }, (_, code) => [code, `tyre:${code}`]));
const DRIVERS: readonly ProfileId[] = cars.map((c) => `driver:ai:${c}`);
const assoc: Association = { track: TRACK, car: cars.map((c) => `car:${c % 10}`), tyre: TYRES, aiDriver: [...DRIVERS], humanDriver: cars.map(() => null) };

/** Every learned value the observation subtracts (R44), learned; the track's and the global τ_S and their between spread as declared (R61). */
const VALUES = (() => {
  const own: Record<ProfileId, Record<EntryKey, ProfileValue>> = {
    [TRACK]: { [BASE]: learnedPv(90_000, 80), [EVOLUTION]: learnedPv(-0.0002, 0.00005), [FUEL_EFFECT]: learnedPv(30, 3), [TAU_S]: declaredPv(TAU_S), [TAU_W]: declaredPv(TAU_W) },
    [TRACK_POPULATION]: {
      [TAU_S]: declaredPv(TAU_S),
      [TAU_S_BETWEEN]: declaredPv(TAU_S_BETWEEN),
      [TAU_W]: declaredPv(TAU_W),
      [TAU_W_BETWEEN]: declaredPv(TAU_W_BETWEEN),
      [BASE]: declaredPv(BASE),
      [BASE_BETWEEN]: declaredPv(BASE_BETWEEN),
    },
    [AI_POPULATION]: { [DELTA]: declaredPv(DELTA) },
  };
  for (let c = 0; c < 10; c++) own[`car:${c}`] = { [CAR_OFFSET]: learnedPv(0.001 * (c - 5), 0.001) };
  for (const d of DRIVERS) own[d] = { [DRIVER_OFFSET]: learnedPv(0, 0.002), [DIFFICULTY_SLOPE]: learnedPv(-0.0008, 0.0002), [RACE_MODE]: learnedPv(0, 0.003) };
  for (const t of Object.values(TYRES)) {
    const byKey: Record<EntryKey, ProfileValue> = { [FRESH_OFFSET]: learnedPv(0, 0.001), [LOSS_SCALE]: learnedPv(1, 0.1) };
    CURVE_KEYS.forEach((k, i) => (byKey[k] = learnedPv(100 * (i + 1), 20)));
    for (const k of WARMUP_KEYS) byKey[k] = learnedPv(0, 50);
    own[t] = byKey;
  }
  return own;
})();

/** A full stored session of the long race as a push session of `kind`, every car AI-driven throughout (closed car-driver spans). */
const storedPush = (uid: string, kind: 'practice' | 'qualifying'): StoredSession => {
  const end = race.lastFrame + 1;
  const drivers: Span[] = cars.map((c) => ({ machine: carDriverSpans.machine, id: 0, carId: carId(c), kind: 'ai', start: 0, end: end * 1000, confirmed: true, detail: undefined, startFrame: 0, endFrame: end }) as Span);
  const phase = { machine: weekendPhaseSpans.machine, id: 0, kind, start: 0, end: end * 1000, confirmed: true, detail: kind === 'qualifying' ? { format: 'oneShot', segment: undefined } : { format: 'p1', segment: undefined }, startFrame: 0, endFrame: end } as unknown as Span;
  return {
    sessionUid: uid as never,
    weekendId: 'w1',
    playerCar: carId(0),
    cars: cars.map((c) => ({ carId: carId(c), carKey: seatOf(c) })),
    projection: { ...final, spans: { ...final.spans, [carDriverSpans.machine]: drivers, [weekendPhaseSpans.machine]: [phase] } } as StoredSession['projection'],
    association: assoc,
    startedAt: '2026-11-20T10:00:00Z',
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(70, 0) },
  };
};
const BASIS = basisOf([storedPush('p1', 'practice'), storedPush('p2', 'practice'), storedPush('q', 'qualifying')]);
const OPEN = cars.map((c) => openDriverSpan(c, 'ai', 0));

/** The long race's view at `frame` as a practice, every car AI-driven, with the profiles and the three basis sessions. */
const viewAt = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => {
  const v = race.viewAt(frame, outputs === undefined ? {} : { outputs });
  const situation = { ...v.situation, weekendPhase: { kind: 'practice', format: 'p1', segment: undefined }, byMachine: { ...v.situation.byMachine, [carDriverSpans.machine]: OPEN } } as unknown as EngineView['situation'];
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

describe('session-levels refinement budgets', () => {
  it('the budgets run for the rows’ estimators (E5’s tau-session, E8’s levels)', () => {
    const ids = ((SESSION_LEVELS_ESTIMATORS ?? []) as readonly Estimator<unknown>[]).map((e) => e.id);
    expect(ids).toContain('session-levels.tau-session');
    expect(ids).toContain(LEVELS_ID);
  });

  for (const e of (SESSION_LEVELS_ESTIMATORS ?? []) as readonly Estimator<unknown>[]) {
    it(`budget: round:${e.id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const view = viewAt(race.framesOfLap(70)[0]!);
      const calc = roundCalculator(e);
      const ms = best(() => calc.compute(view));
      console.info(`[session-levels budget] round:${e.id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${e.id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const outputs = new Map<string, unknown>();
      // the unit's own list (supervisor ruling, round 2 Req 3: the chain order over every feature is M7a's)
      const chain = SESSION_LEVELS_ESTIMATORS as readonly Estimator<unknown>[];
      for (const u of chain) outputs.set(roundId(u.id), roundCalculator(u).compute(viewAt(frames[0]!, outputs)));
      const views = frames.map((f) => viewAt(f, outputs));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, { live: SESSION_LEVELS_LIVE });
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, outputs), views, PASSES) / views.length;
      console.info(`[session-levels budget] refined:${e.id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }
});

// M8's speed targets (race model Plan 2, Global constraints "Speed targets"): a refined calculator ≤ 2 ms per pass (the
// mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis sessions loaded) and a round
// calculator ≤ 150 ms per run (three full basis sessions; it runs only on its triggers). Toy estimators over real keys
// (each lap one sample); each figure is the best of several warm passes, so machine load cannot flake it
// (docs/testing.md 6). The timer is in this test only.
import { known, type Known, type LapRecord, type ProfileId } from '@pitwall/domain';
import type { CalculatorId, DeepReadonly, EngineView, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../../test-support/builders/long-race.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId, type LiveOutput } from '../../../src/shared/refine/index.ts';
import { associationIn, calculatorReads, LIVE, liveOrder, liveOutputOf, livePass, longRaceView, withSensitivities } from './as-of-support.ts';
import { bestPasses } from './budget-passes.ts';
import { basisOf, driverSpan, driverValues, driverWearFieldValues, driverWearValues, fieldValues, fromScratch, merged, stored, toyDriverPace, toyDriverWear, toyDriverWearField, toyField } from './support.ts';

const PASSES = 5;
/** At most 2 ms per pass of a refined calculator (Global constraints). */
const REFINED_MS = 2;
/** At most 150 ms per run of a round calculator (Global constraints). */
const ROUND_MS = 150;
/** At most 0.5 ms per refined pass with an empty statistic: refinement's own overhead (M8b). */
const EMPTY_REFINED_MS = 0.5;
/** At most 0.6 ms per refined pass of a driver-role estimator with 20 moving values and an empty statistic (M8c). */
const SHARED_REFINED_MS = 0.6;
/** The driver role's stop odds (R87): S1's per-frame rebuild spent up to ~4 s a frame in it (simulator switch Task I). */
const DRIVER_STOP_ODDS = refinedId('pit-stop.driver-stop-odds');

/** Every live calculator `id` reads, transitively, without itself. */
const upstreamOf = (id: CalculatorId): Set<CalculatorId> => {
  const out = new Set<CalculatorId>();
  const queue = calculatorReads(LIVE.get(id)?.reads ?? []);
  while (queue.length > 0) {
    const next = queue.pop() as CalculatorId;
    if (out.has(next)) continue;
    out.add(next);
    queue.push(...calculatorReads(LIVE.get(next)?.reads ?? []));
  }
  return out;
};

const race = longRace();
const finalLaps = race.viewAt(race.lastFrame).history.laps as readonly LapRecord[];
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc = { track: 'track:3', car: cars.map((c) => `car:${c}`), tyre: { 16: 'tyre:16' }, aiDriver: cars.map((c) => `driver:ai:${c}`), humanDriver: cars.map(() => null) };
/** The basis seats are the long race's live identities (C62: the same car by team and race number). */
const seats = race.viewAt(race.lastFrame).live.cars.slice(0, cars.length).map((c) => ({ teamId: c.identity.teamId, raceNumber: c.identity.raceNumber }));
const BASIS = basisOf(['fp1', 'fp2', 'q1'].map((uid, i) => stored({ uid, kind: i < 2 ? 'practice' : 'qualifying', laps: [...finalLaps], association: assoc, seats })));
const VALUES = merged(fieldValues(), driverValues(assoc.aiDriver, assoc.car));

/** The long race's view at `frame` with the profiles and the three basis sessions. */
const viewAt = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => {
  const v = race.viewAt(frame, outputs === undefined ? {} : { outputs });
  return { ...v, basis: BASIS, profiles: known({ snapshot: 'S', association: assoc, values: VALUES }, 0) };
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

describe('refinement budgets', () => {
  for (const [name, e] of [['field', toyField()], ['driver', toyDriverPace()]] as const) {
    const est = e as unknown as Estimator<unknown>;

    it(`budget: the ${name} round calculator, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const view = viewAt(race.framesOfLap(70)[0]!);
      const calc = roundCalculator(est);
      const ms = best(() => calc.compute(view));
      console.info(`[refine budget] round:${est.id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: the ${name} refined calculator over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const roundOut = roundCalculator(est).compute(viewAt(frames[0]!));
      const views = frames.map((f) => viewAt(f, new Map([[roundId(est.id), roundOut]])));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(est, { live: ['laps'] });
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, new Map([[roundId(est.id), roundOut]])), views) / views.length;
      console.info(`[refine budget] refined:${est.id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }

  // M8b: refinement's own overhead per pass, with an estimator whose statistic is empty (it observes nothing), so the
  // whole figure is M8's (the slices, the moving values, the terms, the level draws), not the estimator's.
  for (const [name, e] of [['field', toyField()], ['driver', toyDriverPace()]] as const) {
    const est = { ...(e as unknown as Estimator<unknown>), measure: () => ({}) } as Estimator<unknown>;

    it(`budget: the ${name} refined calculator with an empty statistic over lap 70 of the long race, three basis sessions, at most ${EMPTY_REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const roundOut = roundCalculator(est).compute(viewAt(frames[0]!));
      const views = frames.map((f) => viewAt(f, new Map([[roundId(est.id), roundOut]])));
      expect(views.length).toBeGreaterThan(0);
      expect(views.every((v) => v.basis?.sessions.length === 3)).toBe(true);
      const calc = refinedCalculator(est, { live: ['laps'] });
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, new Map([[roundId(est.id), roundOut]])), views) / views.length;
      console.info(`[refine budget] refined:${est.id}, empty statistic: ${ms.toFixed(3)} ms per pass (target ${EMPTY_REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(EMPTY_REFINED_MS);
    }, 120_000);
  }

  // M8c: a driver-role estimator shaped like E12's, 20 moving driver values each learned against values outside its term
  // (so every value takes the chain covariance's general path), with an empty statistic: the per-value work done once
  // per pass, shared across the values.
  it(`budget: a driver-role refined calculator with 20 moving driver values and an empty statistic over lap 70 of the long race, three basis sessions, at most ${SHARED_REFINED_MS} ms per pass`, () => {
    const est = { ...(toyDriverWear() as unknown as Estimator<unknown>), measure: () => ({}) } as Estimator<unknown>;
    const values = merged(fieldValues(), driverWearValues(assoc.aiDriver));
    const at = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => ({ ...viewAt(frame, outputs), profiles: known({ snapshot: 'S', association: assoc, values }, 0) });
    const frames = race.framesOfLap(70);
    const roundOut = roundCalculator(est).compute(at(frames[0]!));
    const views = frames.map((f) => at(f, new Map([[roundId(est.id), roundOut]])));
    expect(views.length).toBeGreaterThan(0);
    expect(views.every((v) => v.basis?.sessions.length === 3)).toBe(true);
    const calc = refinedCalculator(est, { live: ['laps'] });
    const first = fromScratch(calc, views[0]!);
    expect(first.known && Object.keys(first.value.levels).length).toBe(20);
    const ms = bestPasses(calc, at(frames[0]! - 1, new Map([[roundId(est.id), roundOut]])), views) / views.length;
    console.info(`[refine budget] refined:${est.id}, 20 driver values, empty statistic: ${ms.toFixed(3)} ms per pass (target ${SHARED_REFINED_MS} ms)`);
    expect(ms).toBeLessThanOrEqual(SHARED_REFINED_MS);
  }, 120_000);

  // M8d: a driver-role estimator shaped like E12's against the field: each of the 20 driver values learned and observed
  // against the other 19 (the leave-one-out field), observed in the three basis sessions, the live statistic empty. Every
  // value's spread reads the whole field: one joint chain covariance per pass, each value's spread read from it.
  it(`budget: a driver-role refined calculator with 20 driver values observed against the other 19 and an empty statistic over lap 70 of the long race, three basis sessions, at most ${SHARED_REFINED_MS} ms per pass`, () => {
    const est = toyDriverWearField(assoc.aiDriver, { basisOnly: ['fp1', 'fp2', 'q1'] }) as unknown as Estimator<unknown>;
    const values = merged(fieldValues(), driverWearFieldValues(assoc.aiDriver));
    // the basis sessions with every car AI-driven throughout, so each driver role has frames in each (R47)
    const lastFrame = Math.max(...finalLaps.map((l) => l.frame)) + 1;
    const spans = cars.map((c) => driverSpan(c, 'ai', 0, lastFrame, c));
    const basis = basisOf(['fp1', 'fp2', 'q1'].map((uid, i) => stored({ uid, kind: i < 2 ? 'practice' : 'qualifying', laps: [...finalLaps], spans, association: assoc, seats })));
    const at = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => ({ ...viewAt(frame, outputs), basis, profiles: known({ snapshot: 'S', association: assoc, values }, 0) });
    const frames = race.framesOfLap(70);
    const roundOut = roundCalculator(est).compute(at(frames[0]!));
    const views = frames.map((f) => at(f, new Map([[roundId(est.id), roundOut]])));
    expect(views.length).toBeGreaterThan(0);
    expect(views.every((v) => v.basis?.sessions.length === 3)).toBe(true);
    // every driver is observed in the basis against the other 19 drivers' values
    if (!roundOut.known) throw new Error('round output unknown');
    const observations = roundOut.value.observations;
    for (const d of assoc.aiDriver) {
      const obs = observations[`${d}|wear-factors.driver`] ?? [];
      expect(obs.length).toBe(3);
      for (const o of obs) expect(assoc.aiDriver.filter((x) => x !== d).every((x) => o.obs.sensitivities[`${x}|wear-factors.driver`] !== undefined)).toBe(true);
    }
    const calc = refinedCalculator(est, { live: ['laps'] });
    const first = fromScratch(calc, views[0]!);
    expect(first.known && Object.keys(first.value.levels).length).toBe(20);
    const ms = bestPasses(calc, at(frames[0]! - 1, new Map([[roundId(est.id), roundOut]])), views) / views.length;
    console.info(`[refine budget] refined:${est.id}, 20 driver values against the field, empty statistic: ${ms.toFixed(3)} ms per pass (target ${SHARED_REFINED_MS} ms)`);
    expect(ms).toBeLessThanOrEqual(SHARED_REFINED_MS);
  }, 120_000);

  // R87 (simulator switch Task O): the driver role's stop odds, the live unit, on the snapshot-sized view Task I timed
  // (lap 70 of the long race, every role profile of the declared snapshot with every key, each value with sensitivities
  // to its reads and its parent, two full basis sessions): each AI driver's two odds refined jointly by this race's stop.
  // Its upstream calculators' outputs are made outside the timer; the pass is the unit's own computation on the view.
  it(`budget: ${DRIVER_STOP_ODDS}, one pass at lap 70 of the long race on a snapshot-sized view, at most ${REFINED_MS} ms per pass`, () => {
    const frame = race.framesOfLap(70)[0]!;
    const view = withSensitivities(longRaceView(frame));
    const at: EngineView = { ...view, outputs: livePass(liveOrder(upstreamOf(DRIVER_STOP_ODDS)), view) };
    const calc = LIVE.get(DRIVER_STOP_ODDS);
    if (calc === undefined) throw new Error(`no live calculator ${DRIVER_STOP_ODDS}`);
    // the pass refines every AI driver's odds: each one's spread is its joint posterior's, not the snapshot's
    const out = liveOutputOf(calc, at) as Known<DeepReadonly<LiveOutput>>;
    if (!out.known) throw new Error(`${DRIVER_STOP_ODDS}: ${out.reason}`);
    if (!view.profiles.known) throw new Error('no profiles in the view');
    const snapshot = view.profiles.value.values as ProfileValues;
    const drivers = associationIn(view).aiDriver.filter((p): p is ProfileId => p !== null);
    expect(drivers.length).toBeGreaterThan(0);
    for (const d of drivers) for (const k of ['pit-stop.driverLevelOdds.1', 'pit-stop.driverLevelOdds.2']) expect(out.value.live[d]?.[k]?.total, `${d} ${k}`).not.toBe(snapshot[d]?.[k]?.total);
    const ms = best(() => liveOutputOf(calc, at));
    console.info(`[refine budget] ${DRIVER_STOP_ODDS}, lap 70, snapshot-sized: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
    expect(ms).toBeLessThanOrEqual(REFINED_MS);
  }, 600_000);
});

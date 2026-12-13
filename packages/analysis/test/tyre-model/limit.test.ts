// The 70 % limit (SP4.3c spec §5.2 "a hard rule", plan Task 12 rows 7 and 10; Review Focus 2; C43): `tyre-model` gives
// the rate and the limit, and every reader (`tyre-life`, `pit-window`, `forecast-field`) shows the same laps to it, run
// as a chain on one builder view: tyre-model → tyre-life → pit-window, and the starting point from tyre-model's output.
import { carId, NOISE_COMPOUNDS, tyreIndex, type MiniSectorCrossing, type PitWindow, type StartingPoint } from '@pitwall/domain';
import { asOfNow, type EngineView } from '@pitwall/engine/readers';
import { lapsToLimitFrom } from '../../src/shared/race-model/index.ts';
import { describe, expect, it } from 'vitest';
import { pitWindowCalculator } from '../../src/pit-window/calculator.ts';
import { buildStartingPoint } from '../../src/shared/forecast-field/index.ts';
import { degradationAsOf } from '../../src/degradation/calculator.ts';
import { DEGRADATION } from '../../src/degradation/index.ts';
import { DRIVER_NOISE } from '../../src/driver-noise/index.ts';
import { RACE_INTERACTION } from '../../src/race-interaction/index.ts';
import { TYRE_LIFE } from '../../src/tyre-life/index.ts';
import { tyreLifeCalculator } from '../../src/tyre-life/calculator.ts';
import { TYRE_MODEL, tyreModelCalculator } from '../../src/tyre-model/index.ts';
import { crossings } from '../../../../test-support/builders/index.ts';
import { GENERATED_TRACK_ID, materialised, plainInteraction, plainNoise, TRACK } from '../shared/forecast-field/support.ts';
import { guardedQuick, openSpan } from '../situated.ts';
import { CORNERS, gainLaps, LAP_MS, liveSets, modelView, plantedRate, tyreSet, valueOf, withModelValues } from './support.ts';

const FLAG = 50;
/** The planted mean wear rates (% per lap) of the medium and the hard (the race model's, not measured; R90, R92). */
const RATE = 4;
const HARD_RATE = 1.5;

/**
 * Our car 0's sets as the game's TyreSets packet lists them: every set of the allocation (research 22; TU3), the fitted
 * medium at `wearPct`, a fresh hard and a fresh medium left, a used soft (`available: false`), a new inter and a new wet;
 * so every compound has the game's usable life and the race model a rate on each (R90, R92).
 */
const allocation = (wearPct: number) =>
  liveSets([
    tyreSet('medium', { fitted: true, wearPct }),
    tyreSet('hard', { usableLifeLaps: 40 }),
    tyreSet('medium'),
    tyreSet('soft', { wearPct: 45, available: false }),
    tyreSet('inter'),
    tyreSet('wet'),
  ]);

/** The view of our car 0 (AI) on lap `lap` + 1 on mediums at `wearPct`, over `laps`, on the race model's planted rates. */
const limitView = (laps: ReturnType<typeof gainLaps>, wearPct: number, lap: number): EngineView => planted(baseView(laps, wearPct, lap));

/**
 * `view` on the race model's rates (simulator switch Task G; R90, R92): its empty run snapshot with the medium's rate
 * planted at RATE on its 28 laps and the hard's at HARD_RATE on its 40, and the refined outputs over it.
 */
const planted = (view: EngineView): EngineView =>
  withModelValues(view, [...plantedRate(view, 0, 'medium', RATE, 28), ...plantedRate(view, 0, 'hard', HARD_RATE, 40)]);

/** The view of our car 0 (AI) on lap `lap` + 1 on mediums at `wearPct`, over `laps`; a fresh hard and a fresh medium left. */
function baseView(laps: ReturnType<typeof gainLaps>, wearPct: number, lap: number): EngineView {
  const view = modelView(
    [{ id: 0, compound: 'medium', age: laps.length, wearPct, sets: allocation(wearPct) }],
    {
      laps,
      spans: [openSpan('compound-rule', 'required', { car: 0 }), openSpan('car-activity-race', 'racingLap', { car: 0, start: lap * LAP_MS })],
      sessionTime: lap * LAP_MS + 30_000,
    },
  );
  const cars = view.live.cars.map((c) => (c.id === carId(0) ? { ...c, timing: { ...c.timing, lap: lap + 1 } } : c));
  return { ...view, live: { ...view.live, cars, session: { ...view.live.session, totalLaps: FLAG } } };
}

/** The chain on `view`: tyre-model, then tyre-life on it, then pit-window on both (each through its guarded view, C41). */
function chain(view: EngineView) {
  const tm = guardedQuick(tyreModelCalculator).compute(view);
  const withTm = { ...view, outputs: new Map<string, unknown>([...view.outputs, [TYRE_MODEL, tm]]) };
  const tl = guardedQuick(tyreLifeCalculator).compute(withTm);
  const withBoth = { ...view, outputs: new Map<string, unknown>([...view.outputs, [TYRE_MODEL, tm], [TYRE_LIFE, tl]]) };
  const pw = guardedQuick(pitWindowCalculator).compute(withBoth)[carId(0)];
  if (pw === undefined || !pw.known) throw new Error(`no pit window: ${pw === undefined ? 'none' : pw.reason}`);
  return { tm, tl, pw: pw.value as PitWindow, outputs: withBoth.outputs };
}

describe('row 7: wear 50 %, rate 4 → 5 laps to the limit in every reader', () => {
  // simulator switch Task G: the rate is the race model's (planted 4), no longer measured from the laps (the 3-lap switch is gone)
  // laps 1–12 on mediums from 2 % at 4 % a lap: 50 % at the end of lap 12, the car on lap 13
  const laps = gainLaps(Array.from({ length: 12 }, () => 4), { startPct: 2 });
  const view = limitView(laps, 50, 12);

  it('tyre-model: the rate 4 %/lap measured, the limit 70 %; a fresh medium lasts 70 / 4 laps', () => {
    const { tm } = chain(view);
    const car = tm[carId(0)]!;
    for (const c of CORNERS) expect(valueOf(car.compounds.medium.wearRatePct[c])).toBeCloseTo(4, 9);
    expect(car.limitPct).toBe(70);
    expect(valueOf(car.compounds.medium.lapsToLimit)).toBeCloseTo(17.5, 6);
    // the fitted set's laps to the limit from its current wear (supervisor ruling: row 7's 5 is this field)
    expect(valueOf(car.fittedLapsToLimit)).toBeCloseTo(5, 9);
  });

  it('tyre-life: the set and every corner 5 laps to the limit, the rate tyre-model`s; the set`s is tyre-model`s fittedLapsToLimit', () => {
    const { tm, tl } = chain(view);
    const life = tl[carId(0)]!;
    expect(valueOf(life.lapsToLimit)).toBeCloseTo(5, 9);
    expect(life.lapsToLimit).toEqual(tm[carId(0)]!.fittedLapsToLimit);
    expect(life.limitPct).toBe(70);
    for (const c of CORNERS) {
      expect(valueOf(life.corners[c].lapsToLimit)).toBeCloseTo(5, 9);
      expect(valueOf(life.corners[c].ratePctPerLap)).toBeCloseTo(4, 9);
    }
  });

  it('pit-window: the latest stop is the limit, lap 13 + 5; a new hard is listed', () => {
    const { pw } = chain(view);
    expect(pw.currentLap).toBe(13);
    expect(pw.stint.latest).toMatchObject({ known: true, value: 18 });
    expect(pw.stint.pastLimit).toBe(false);
    expect(pw.sets.map((s) => s.compound)).toEqual(['hard']);
  });

  // ported in the simulator switch (Task D; P1; R90; review B8; C43): the starting point's limits are the one owner's,
  // `lapsToLimitFrom` on its race model (the worst corner by the corner shares), its rate the model's mean rate; the wear
  // now is the car's own (50 %), so the fitted set's laps left are the owner's from 50 %
  it("forecast-field: the starting point's wear is the car's 50 %; its rate the model's, its fitted set's laps left and a fresh set's laps to the limit lapsToLimitFrom's", () => {
    // crossings of every lap so the leader is placed (lap 13 started)
    const lines: MiniSectorCrossing[] = [];
    for (let n = 1; n <= 12; n++) lines.push(...crossings(carId(0), n, LAP_MS, (n - 1) * LAP_MS));
    lines.push({ carId: carId(0), lap: 13, segment: 0, at: 12 * LAP_MS, frame: 12 * LAP_MS });
    // on Zandvoort, the track of `TRACK` (its role profile names its committed file, C62c); the rates planted on its
    // roles, so tyre-model and the starting point read the same race model (Task G)
    const base = baseView(laps, 50, 12);
    const onTrack = planted({ ...base, live: { ...base.live, session: { ...base.live.session, trackId: GENERATED_TRACK_ID } }, history: { ...base.history, crossings: lines }, track: TRACK });
    const { tm } = chain(onTrack);
    const asOf = materialised(asOfNow(onTrack));
    const outputs = new Map<string, unknown>([
      ...onTrack.outputs,
      [TYRE_MODEL, tm],
      [DEGRADATION, degradationAsOf(asOf)],
      [DRIVER_NOISE, plainNoise(1, [], asOf.at)],
      [RACE_INTERACTION, plainInteraction(asOf.at)],
    ]);
    const built = buildStartingPoint(asOf, outputs);
    if (!built.known) throw new Error(`the starting point is unknown: ${built.reason}`);
    const sp: StartingPoint = built.value;
    const model = sp.model;
    const ctx = sp.context;
    expect(model && ctx, 'the starting point carries its model and context').toBeTruthy();
    const medium = NOISE_COMPOUNDS.indexOf('medium');
    const t = tyreIndex(0, medium);
    expect(sp.compound[0]).toBe(medium);
    expect(sp.wearPct[0]).toBeCloseTo(50, 9);
    expect(ctx!.limitPct, "tyre-model's limit").toBe(70);
    expect(sp.tyre.wearRatePct[t], "the model's rate").toBeCloseTo(model!.cars[0]!.wear.medium!.ratePct, 9);
    // the same planted rate and the same laps to the limit as every other reader (Task G: the rate the race model's)
    expect(model!.cars[0]!.wear.medium!.ratePct, 'the planted rate').toBeCloseTo(RATE, 9);
    expect(sp.fittedLapsToLimit[0], "the fitted set's laps left").toBe(Math.max(0, Math.floor(lapsToLimitFrom(model!, ctx!, 0, 'medium', 50))));
    expect(sp.fittedLapsToLimit[0], 'the laps left tyre-model gives').toBe(Math.floor(valueOf(tm[carId(0)]!.fittedLapsToLimit)));
    // each compound its own (B5): a fresh set's laps to the limit per compound, every one the model knows (the allocation lists them all)
    for (const c of ['medium', 'hard'] as const) {
      expect(model!.cars[0]!.wear[c], `the model's ${c}`).not.toBeNull();
      expect(sp.tyre.lapsToLimit[tyreIndex(0, NOISE_COMPOUNDS.indexOf(c))], `a fresh ${c}`).toBe(Math.floor(lapsToLimitFrom(model!, ctx!, 0, c, 0)));
    }
  });
});

describe('row 10: past the limit when the engine joins (Review Focus 2)', () => {
  // a restart: no lap of the car in the projection, its set already at 74 %
  const view = limitView([], 74, 30);

  it('tyre-model: the fitted set`s laps to the limit 0 (supervisor ruling: row 10`s 0 is this field)', () => {
    const { tm } = chain(view);
    expect(tm[carId(0)]!.fittedLapsToLimit).toMatchObject({ known: true, value: 0 });
  });

  it('tyre-life: laps to the limit 0, the set and every corner', () => {
    const { tl } = chain(view);
    const life = tl[carId(0)]!;
    expect(life.lapsToLimit).toMatchObject({ known: true, value: 0 });
    for (const c of CORNERS) expect(life.corners[c].lapsToLimit).toMatchObject({ known: true, value: 0 });
  });

  it('pit-window: stop now (the latest stop is this lap, past the limit, a stop needed)', () => {
    const { pw } = chain(view);
    expect(pw.stint.latest).toMatchObject({ known: true, value: pw.currentLap });
    expect(pw.stint.pastLimit).toBe(true);
    expect(pw.stint.stopNeeded).toMatchObject({ known: true, value: true });
  });

  it('tyre-model gives its rate from the race model (no lap yet), never a stint past the limit', () => {
    const { tm } = chain(view);
    const medium = tm[carId(0)]!.compounds.medium;
    for (const c of CORNERS) expect(valueOf(medium.wearRatePct[c])).toBeCloseTo(RATE, 9);
    expect(valueOf(medium.lapsToLimit)).toBeCloseTo(70 / RATE, 6);
  });
});

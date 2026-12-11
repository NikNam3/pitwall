// `pit-loss` (spec 4.3, 7; simulator switch Task F): the observed stops of the session. Every car's stops with their TUM
// loss (in-lap + out-lap − 2 × the car's reference lap before the stop, the stationary time above the session's median
// removed and kept apart) and whether each counts, and per condition the median stationary time of the stops that served
// no penalty and how many counted stops it rests on. The stop's cost is `stop-cost`'s (C43): the blend with a prior, its
// source and the in-lap share's blend went with the simulator switch (their tests with them, C82). A quick calculator
// (C31). Guarded-view and behaviour-table completeness (C41, C44) come from the generic registry tests.
//
// Every stop here is on lap 10 or later with its three reference laps (laps 7–9) clean, so "the `referenceLaps` laps
// before the stop" and "the last `referenceLaps` `forPace` laps before it" agree; lap 1 of a race is never `forPace`.
import { carId, unknown, type Known, type LapRecord, type PitStopRecord, type Ms } from '@pitwall/domain';
import { LAP_CLASSES_CONFIG } from '../../src/lap-classes/index.ts';
import { referencePaceMs } from '../../src/pace-delta/index.ts';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { engineView, history, lap } from '../../../../test-support/builders/index.ts';
import { pitLossCalculator } from '../../src/pit-loss/calculator.ts';
import { PIT_LOSS, type PitLossOutput } from '../../src/pit-loss/index.ts';

type Condition = PitStopRecord['flag'];

/** The reference lap time of every helper stop: its median is the reference. */
const REF_MS = 80_000;
/** The in-lap time of every helper stop. */
const IN_MS = 92_000;

/** A pit-stop record of car `car` that entered the pit lane on lap `lap`. */
const stopRecord = (car: number, lapNumber: number, o: { stationaryMs?: Ms; flag?: Condition; penaltyServed?: boolean } = {}): PitStopRecord => ({
  carId: carId(car),
  lap: lapNumber,
  pitLaneEntry: lapNumber * 90_000 - 5_000,
  pitLaneExit: lapNumber * 90_000 + 15_000,
  pitLaneTimeMs: 20_000,
  stationaryTimeMs: o.stationaryMs ?? 2_500,
  flag: o.flag ?? 'green',
  penaltyServed: o.penaltyServed ?? false,
  frame: lapNumber * 100 + 50,
});

/** One lap of car `car`: `lapNumber` taking `lapTimeMs`, with `over` (in-lap, out-lap, validity …). */
const lapOf = (car: number, lapNumber: number, lapTimeMs: Ms, over: Partial<LapRecord> = {}): LapRecord =>
  lap({ carId: carId(car), lapNumber, lapTimeMs, frame: lapNumber * 100, ...over });

/**
 * A stop of car `car` on lap `lapNumber` with its laps: reference laps `refs` on the three laps before (clean), the in-lap
 * on `lapNumber` and the out-lap after. Without `inMs` and `outMs`, the in-lap is `IN_MS` and the out-lap makes the
 * TUM loss (before the stationary correction) `lossMs` over three `REF_MS` references.
 */
const stopWith = (
  car: number,
  o: { lap?: number; lossMs?: Ms; inMs?: Ms; outMs?: Ms; refs?: [Ms, Ms, Ms]; stationaryMs?: Ms; flag?: Condition; refsValid?: boolean; penaltyServed?: boolean },
): { laps: LapRecord[]; stop: PitStopRecord } => {
  const n = o.lap ?? 10;
  const refs = o.refs ?? [REF_MS, REF_MS, REF_MS];
  const inMs = o.inMs ?? IN_MS;
  const outMs = o.outMs ?? 2 * REF_MS + (o.lossMs ?? 0) - inMs;
  const neutralised = o.flag === 'vsc' ? { vscShare: 0.5 } : o.flag === 'sc' ? { scShare: 0.5 } : {};
  const valid = o.refsValid === false ? { valid: { lap: false, sectors: [false, false, false] as [boolean, boolean, boolean] } } : {};
  return {
    laps: [
      lapOf(car, n - 3, refs[0], valid),
      lapOf(car, n - 2, refs[1], valid),
      lapOf(car, n - 1, refs[2], valid),
      lapOf(car, n, inMs, { inLap: true, ...neutralised }),
      lapOf(car, n + 1, outMs, { outLap: true, ...neutralised }),
    ],
    stop: stopRecord(car, n, {
      ...(o.stationaryMs !== undefined && { stationaryMs: o.stationaryMs }),
      ...(o.flag !== undefined && { flag: o.flag }),
      ...(o.penaltyServed !== undefined && { penaltyServed: o.penaltyServed }),
    }),
  };
};

/** A race view of the given stops (laps and records merged). */
const viewOf = (stops: { laps: LapRecord[]; stop: PitStopRecord }[]): EngineView =>
  engineView({ history: history({ laps: stops.flatMap((s) => s.laps), pitStops: stops.map((s) => s.stop) }) });

/** `compute` through the guarded view: a read the calculator does not declare throws (C41). */
const compute = (view: EngineView): PitLossOutput =>
  pitLossCalculator.compute(guardedView(view, pitLossCalculator.reads, { unit: PIT_LOSS })) as PitLossOutput;

describe('pit-loss: the observed stops', () => {
  it('TUM loss on a hand-built stop', () => {
    const out = compute(viewOf([stopWith(0, { inMs: 92_000, outMs: 95_000, refs: [80_000, 80_400, 80_200] })]));
    // 92 000 + 95 000 − 2 × median(80 000, 80 400, 80 200) = 187 000 − 160 400
    expect(out.stops).toEqual([
      { carId: carId(0), lap: 10, condition: 'green', lossMs: expect.objectContaining({ known: true, value: 26_600 }), stationaryMs: 2_500, use: 'used' },
    ]);
  });

  it('stationary above the median is removed and kept apart', () => {
    const quick = stopWith(0, { inMs: 92_000, outMs: 95_000, refs: [80_000, 80_400, 80_200], stationaryMs: 2_400 });
    const slow = stopWith(1, { inMs: 92_000, outMs: 95_000, refs: [80_000, 80_400, 80_200], stationaryMs: 5_400 });
    const out = compute(viewOf([quick, slow]));
    const byCar = (car: number) => out.stops.find((s) => s.carId === carId(car));
    // the session's median stationary time is 3 900: the slow stop's 1 500 above it are not the pit lane's loss
    expect(out.conditions.green.stationaryMedianMs).toMatchObject({ known: true, value: 3_900 });
    expect(byCar(0)).toMatchObject({ lossMs: { known: true, value: 26_600 }, stationaryMs: 2_400, use: 'used' });
    expect(byCar(1)).toMatchObject({ lossMs: { known: true, value: 25_100 }, stationaryMs: 5_400, use: 'used' });
  });

  it('a stop without a clean reference is noReference and not counted', () => {
    const unreferenced = stopWith(0, { lossMs: 30_000, refsValid: false });
    const clean = stopWith(1, { lossMs: 24_000 });
    const out = compute(viewOf([unreferenced, clean]));
    expect(out.stops.find((s) => s.carId === carId(0))).toEqual({
      carId: carId(0), lap: 10, condition: 'green', lossMs: unknown('insufficientData'), stationaryMs: 2_500, use: 'noReference',
    });
    expect(out.conditions.green.sessionStops).toBe(1);
  });

  it("condition from the record's flag", () => {
    const out = compute(viewOf([stopWith(0, { lossMs: 12_000, flag: 'vsc' })]));
    expect(out.stops.map((s) => s.condition)).toEqual(['vsc']);
    expect(out.conditions.vsc.sessionStops).toBe(1);
    expect(out.conditions.green.sessionStops).toBe(0);
    expect(out.conditions.sc.sessionStops).toBe(0);
  });

  it('no stop: no stops, no counted stop and no median stationary time in any condition', () => {
    const out = compute(viewOf([]));
    expect(out.stops).toEqual([]);
    for (const condition of ['green', 'vsc', 'sc'] as const) {
      expect(out.conditions[condition].sessionStops).toBe(0);
      expect(out.conditions[condition].stationaryMedianMs).toEqual(unknown('insufficientData'));
    }
  });

  it("every car's stops count", () => {
    const ours = stopWith(0, { lossMs: 24_000 });
    const rival = stopWith(5, { lap: 12, lossMs: 26_000 });
    const out = compute(viewOf([ours, rival]));
    expect(out.stops.map((s) => [s.carId, s.lap, s.use])).toEqual([
      [carId(0), 10, 'used'],
      [carId(5), 12, 'used'],
    ]);
    expect(out.conditions.green.sessionStops).toBe(2);
  });

  // R12: a stop that served a penalty (a drive-through or stop-go in the pit lane) is no pit-lane loss.
  it('a stop that served a penalty is not counted', () => {
    const penalty = stopWith(0, { lossMs: 40_000, penaltyServed: true });
    const normal = stopWith(1, { lap: 12, lossMs: 23_000 });
    const out = compute(viewOf([penalty, normal]));
    // its loss may stay known: it is kept for the record but counts for no observation
    expect(out.stops.find((s) => s.carId === carId(0))).toMatchObject({ carId: carId(0), lap: 10, condition: 'green', use: 'penalty' });
    expect(out.stops.find((s) => s.carId === carId(1))).toMatchObject({ lossMs: { known: true, value: 23_000 }, use: 'used' });
    expect(out.conditions.green.sessionStops).toBe(1);
  });

  it('a penalty stop is left out of the median stationary time', () => {
    const quick = stopWith(1, { inMs: 92_000, outMs: 95_000, refs: [80_000, 80_400, 80_200], stationaryMs: 2_400 });
    const slow = stopWith(2, { inMs: 92_000, outMs: 95_000, refs: [80_000, 80_400, 80_200], stationaryMs: 5_400 });
    // a stop-go: 10 s stationary for the penalty and the service; counted, it would lift the median to 5 400
    const stopGo = stopWith(0, { lap: 14, lossMs: 38_000, stationaryMs: 12_400, penaltyServed: true });
    const without = compute(viewOf([quick, slow]));
    const withPenalty = compute(viewOf([quick, slow, stopGo]));
    const normalStops = (out: PitLossOutput) => out.stops.filter((s) => s.carId !== carId(0));
    // the normal stops' median is 3 900: the slow stop's 1 500 above it are removed (26 600 − 1 500)
    expect(normalStops(without)).toMatchObject([
      { carId: carId(1), lossMs: { known: true, value: 26_600 }, use: 'used' },
      { carId: carId(2), lossMs: { known: true, value: 25_100 }, use: 'used' },
    ]);
    expect(normalStops(withPenalty)).toEqual(normalStops(without));
    expect(withPenalty.conditions.green.stationaryMedianMs).toMatchObject({ known: true, value: 3_900 });
    expect(withPenalty.conditions.green.sessionStops).toBe(without.conditions.green.sessionStops);
  });
});

// SP4.3c Task 7 (O12, B11, C43): the car's reference lap is `pace-delta`'s `referencePaceMs` (the mean of the last three
// pace laps before the in-lap), not a reference of `pit-loss`'s own. The pit loss moves only where they differ.
describe('pit-loss: the reference is pace-delta\'s (SP4.3c Task 7)', () => {
  const classes = { isRace: true, ...LAP_CLASSES_CONFIG.defaults };
  /** The one stop's loss in the output (one stop: no stationary time above the median). */
  const lossOf = (s: { laps: LapRecord[]; stop: PitStopRecord }): Known<Ms> => {
    const [stop] = compute(viewOf([s])).stops;
    if (stop === undefined) throw new Error('no stop');
    return stop.lossMs;
  };
  /** in-lap + out-lap − 2 × `referencePaceMs` over the stop's laps before its in-lap. */
  const expected = (s: { laps: LapRecord[]; stop: PitStopRecord }, inMs: Ms, outMs: Ms): Ms => {
    const ref = referencePaceMs(s.laps, s.stop.lap, { window: 3, ...classes });
    if (!ref.known) throw new Error('no reference');
    return inMs + outMs - 2 * ref.value;
  };

  it('B11: references 80 000, 80 000, 83 000 give the mean 81 000 (the median was 80 000): 92 000 + 95 000 − 162 000', () => {
    const s = stopWith(0, { inMs: 92_000, outMs: 95_000, refs: [80_000, 80_000, 83_000] });
    expect(lossOf(s)).toMatchObject({ known: true, value: 25_000 });
    expect(lossOf(s)).toMatchObject({ known: true, value: expected(s, 92_000, 95_000) });
  });

  it('an invalid lap among the three before the in-lap: the last three pace laps reach one lap further back', () => {
    // laps 6, 7, 9 are pace laps (79 000, 80 000, 81 000: mean 80 000); lap 8 is invalid
    const s = stopWith(0, { inMs: 92_000, outMs: 95_000, refs: [80_000, 70_000, 81_000] });
    const laps = s.laps.map((l) => (l.lapNumber === 8 ? { ...l, valid: { lap: false, sectors: [false, false, false] as [boolean, boolean, boolean] } } : l));
    const gap = { laps: [lapOf(0, 6, 79_000), ...laps], stop: s.stop };
    expect(lossOf(gap)).toMatchObject({ known: true, value: 27_000 });
    expect(lossOf(gap)).toMatchObject({ known: true, value: expected(gap, 92_000, 95_000) });
  });
});

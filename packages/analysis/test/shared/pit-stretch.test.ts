// `shared/pit-stretch` (race-model Plan 1, Task F7; research 26 §7b, §7c.6): a stop's lane loss over the stretch
// against the field, on hand-built stops. The stopping car's elapsed time between its last mini-sector boundary at or
// before pit-lane entry and its first at or after pit-lane exit, minus the field's median over the same two segments
// (scaled by the car's pace ratio over its last clean green laps), minus stationary. Raw values only (C31); a stop it
// cannot measure has no entry, never 0 (C3).
import { carId, type LapRecord, type MiniSectorCrossing, type PitStopRecord } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { lap } from '../../../../test-support/builders/index.ts';
import { STRETCH_DEFAULTS, stretchLosses } from '../../src/shared/pit-stretch/index.ts';

const LAP = 90_000;
const SEG = LAP / 50;
/** Crossings of laps 9–12 for `car`, every segment, shifted by `delay` from `after` on. */
const crossingsOf = (car: number, delay = 0, after = Infinity): MiniSectorCrossing[] => {
  const out: MiniSectorCrossing[] = [];
  for (let n = 9; n <= 12; n++)
    for (let seg = 0; seg < 50; seg++) {
      const t = (n - 1) * LAP + seg * SEG;
      out.push({ carId: carId(car), lap: n, segment: seg, at: t >= after ? t + delay : t, frame: 0 });
    }
  return out;
};
const byTime = (a: MiniSectorCrossing, b: MiniSectorCrossing): number => a.at - b.at;

describe('stretchLosses', () => {
  const entry = 9 * LAP + 45 * SEG + 500; // lap 10, after segment 45
  const exit = 10 * LAP + 2 * SEG + 22_000 + 100; // lap 11, after the delayed segment 2
  const stop: PitStopRecord = {
    carId: carId(0),
    lap: 10,
    pitLaneEntry: entry,
    pitLaneExit: exit,
    pitLaneTimeMs: 20_000,
    stationaryTimeMs: 3_000,
    flag: 'green',
    penaltyServed: false,
    frame: 0,
  };
  /** Car 0 loses 22 s from pit-lane entry on; cars 1 … `field` run undelayed. */
  const all = (field: number): MiniSectorCrossing[] =>
    [...crossingsOf(0, 22_000, entry), ...Array.from({ length: field }, (_, i) => crossingsOf(i + 1)).flat()].sort(byTime);

  it('the defaults: a window of 200 s, at least 3 cars, 3 pace laps, at most 2 s neutralised', () => {
    expect(STRETCH_DEFAULTS).toEqual({ windowMs: 200_000, minField: 3, paceLaps: 3, maxNeutralisedMs: 2000 });
  });

  it('lane loss = car elapsed − field elapsed − stationary; the part before the line includes the box', () => {
    const out = stretchLosses([stop], all(4), []);
    // car: segment 45 of lap 10 → segment 3 of lap 11 = 8 segments + 22 s; field: 8 segments
    expect(out.get('0/10')).toEqual({ laneMs: 8 * SEG + 22_000 - 8 * SEG - 3_000, inLapMs: 22_000 });
  });

  it('fewer than 3 cars to compare with: none', () => {
    expect(stretchLosses([stop], all(2), []).get('0/10')).toBeUndefined();
  });

  it('a penalty stop: none', () => {
    expect(stretchLosses([{ ...stop, penaltyServed: true }], all(4), []).size).toBe(0);
  });

  it('a car that pits in the same lap is left out of the field', () => {
    const other: PitStopRecord = { ...stop, carId: carId(1) };
    const crossings = [...crossingsOf(0, 22_000, entry), ...crossingsOf(1, 40_000, entry), ...crossingsOf(2), ...crossingsOf(3), ...crossingsOf(4)].sort(byTime);
    expect(stretchLosses([stop, other], crossings, []).get('0/10')?.laneMs).toBe(19_000);
  });

  it('no crossings at all: an empty map', () => {
    const laps = [lap({ carId: carId(0), lapNumber: 9 }), lap({ carId: carId(1), lapNumber: 9 })];
    expect(stretchLosses([stop], [], laps).size).toBe(0);
  });

  it('a car 0.5 % slower than the field is scaled (exact ms); laps not clean and green are no pace laps', () => {
    // laps 5–9: car 0 at 90 450 ms (0.5 % slower) on its clean laps 5–7; lap 8 half under SC and lap 9 invalid, both
    // far off, so read as pace laps they would move the median; cars 1–5 at 90 000 ms on every lap
    const laps: LapRecord[] = [];
    for (let n = 5; n <= 9; n++) {
      if (n === 8) laps.push(lap({ carId: carId(0), lapNumber: n, lapTimeMs: 100_000, scShare: 0.5 }));
      else if (n === 9) laps.push(lap({ carId: carId(0), lapNumber: n, lapTimeMs: 95_000, valid: { lap: false, sectors: [true, true, false] } }));
      else laps.push(lap({ carId: carId(0), lapNumber: n, lapTimeMs: 90_450 }));
      for (let car = 1; car <= 5; car++) laps.push(lap({ carId: carId(car), lapNumber: n, lapTimeMs: 90_000 }));
    }
    const out = stretchLosses([stop], all(5), laps);
    // lane: 8 segments + 22 s − 1.005 × 8 segments − 3 s = 14 400 + 22 000 − 14 472 − 3 000
    // in-lap: 5 segments + 22 s − 1.005 × 5 segments = 9 000 + 22 000 − 9 045
    expect(out.get('0/10')).toEqual({ laneMs: 18_928, inLapMs: 21_955 });
  });

  it('superseded crossings are ignored (currentCrossings)', () => {
    // an earlier crossing of car 0's lap 11 segment 3, 10 ms after pit-lane exit, superseded by the real one
    const stale: MiniSectorCrossing = { carId: carId(0), lap: 11, segment: 3, at: exit + 10, frame: 0 };
    const list = [...all(4), stale].sort(byTime);
    const staleAt = list.indexOf(stale);
    const crossings = list.map((c) =>
      c !== stale && c.carId === carId(0) && c.lap === 11 && c.segment === 3 ? { ...c, supersedes: { list: 'crossings' as const, index: staleAt } } : c,
    );
    // read as the car's first boundary after exit, the stale crossing would cut 1 690 ms off the car's elapsed time
    expect(stretchLosses([stop], crossings, []).get('0/10')).toEqual({ laneMs: 19_000, inLapMs: 22_000 });
  });
});

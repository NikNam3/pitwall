// The race start from the grid on the race model (simulator switch Task C; R82; run5 revision §2.1; review A9, Review
// focus 4): the grid start places every car at gap 0 in grid order; lap 1's start term (`lap1Ms + gridSlopeMs · (slot −
// 1) + driverMs`, a pit-lane starter `lap1Ms` only) and lap 2's (`lap2Ms`) replace warm-up, so the gaps at the end of
// lap 1 are `gridSlopeMs` per slot, once; the interaction's hold and passes act from lap 3 of a grid start. Plain
// scenarios, quiet cars, hand-built models (`start.ts`).
import type { StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceForecast } from '../../src/race-forecast/index.ts';
import { interaction, noStops, PACE_MS, PLAIN, startingPoint, traceAt, type CarSpec } from './start.ts';

const START = { lap1Ms: 4_000, gridSlopeMs: 250, lap2Ms: 1_200, driverMs: 0 };

/** A grid start (lap 1, every car at gap 0 in the order given, slots 1…n unless a spec says), no passes, no DRS. */
function grid(cars: CarSpec[], o: { minGapMs?: number; lapsTotal?: number } = {}): StartingPoint {
  return startingPoint({
    lap: 1,
    lapsTotal: o.lapsTotal ?? 6,
    grid: true,
    cars: cars.map((c, i) => ({ gapMs: 0, slot: i + 1, ...c, raceStart: { ...START, ...c.raceStart } })),
    drsZones: [],
    interaction: interaction({ curve: { cap: 0 }, minGapMs: o.minGapMs ?? 500 }),
  });
}

const run = (start: StartingPoint) => raceForecast(start, noStops(start.cars), PLAIN, createRng(1), { trace: true });

describe('race-forecast: the standing start (R82, review A9)', () => {
  it('lap-1 end gaps = gridSlopeMs per slot from gap 0 (once, not twice); lap 2 adds lap2Ms; lap 3 is the formula', () => {
    // a minimum gap below the slope, so the hold from lap 3 never acts on the slots' gaps (test-fix round, ruling Q3 a)
    const r = run(grid(Array.from({ length: 6 }, () => ({})), { minGapMs: START.gridSlopeMs - 50 }));
    const lap1 = traceAt(r, 1);
    for (let car = 0; car < 6; car++) {
      expect(Math.abs(lap1.gapMs[car]! - START.gridSlopeMs * car), `car ${car}'s gap`).toBeLessThanOrEqual(1);
      expect(Math.abs(lap1.lapTimeMs[car]! - (PACE_MS + START.lap1Ms + START.gridSlopeMs * car)), `car ${car}'s lap 1`).toBeLessThanOrEqual(1);
      expect(lap1.position[car]).toBe(car + 1);
      expect(Math.abs(traceAt(r, 2).lapTimeMs[car]! - (PACE_MS + START.lap2Ms)), `car ${car}'s lap 2`).toBeLessThanOrEqual(1);
      expect(Math.abs(traceAt(r, 3).lapTimeMs[car]! - PACE_MS), `car ${car}'s lap 3`).toBeLessThanOrEqual(1);
    }
  });

  it("lap 1 holds the driver role's own start (driverMs) on top of its slot's", () => {
    const r = run(grid([{}, {}, { raceStart: { driverMs: 300 } }]));
    const lap1 = traceAt(r, 1);
    expect(Math.abs(lap1.lapTimeMs[2]! - (PACE_MS + START.lap1Ms + 2 * START.gridSlopeMs + 300))).toBeLessThanOrEqual(1);
    // lap 2 holds no driverMs
    expect(Math.abs(traceAt(r, 2).lapTimeMs[2]! - (PACE_MS + START.lap2Ms))).toBeLessThanOrEqual(1);
  });

  it('a pit-lane starter gets lap1Ms only: no slope, no driverMs', () => {
    const r = run(grid([{}, {}, { slot: null, raceStart: { driverMs: 300 } }]));
    expect(Math.abs(traceAt(r, 1).lapTimeMs[2]! - (PACE_MS + START.lap1Ms))).toBeLessThanOrEqual(1);
  });

  it('no hold on laps 1–2, hold from lap 3', () => {
    // B 400 ms a lap faster than A, slot 2 at a slope of 1 s: 600 ms behind after lap 1, 200 ms after lap 2 (no hold
    // at the 500 ms minimum gap), held 500 ms behind from lap 3 (no pass: cap 0)
    const start = grid([{ raceStart: { gridSlopeMs: 1_000 } }, { paceMs: PACE_MS - 400, raceStart: { gridSlopeMs: 1_000 } }], { minGapMs: 500, lapsTotal: 5 });
    const held = run(start);
    const gapAt = (lap: number): number => traceAt(held, lap).gapMs[1]!;
    expect(Math.abs(gapAt(1) - 600)).toBeLessThanOrEqual(1);
    expect(Math.abs(gapAt(2) - 200)).toBeLessThanOrEqual(1);
    expect(Math.abs(gapAt(3) - 500)).toBeLessThanOrEqual(1);
    expect(Math.abs(gapAt(4) - 500)).toBeLessThanOrEqual(1);
    for (const lap of [1, 2, 3, 4]) expect(Array.from(traceAt(held, lap).position)).toEqual([1, 2]);
  });

  it('a start inside the race (no grid start) holds on lap 1 and has no start term', () => {
    // the same two cars on lap 1 of a race already running (start.start null): B 200 ms behind is held at once
    const inside = startingPoint({
      lap: 1,
      lapsTotal: 4,
      cars: [{ gapMs: 0, raceStart: START, slot: 1 }, { gapMs: 600, paceMs: PACE_MS - 400, raceStart: START, slot: 2 }],
      drsZones: [],
      interaction: interaction({ curve: { cap: 0 }, minGapMs: 500 }),
    });
    const r = run(inside);
    expect(Math.abs(traceAt(r, 1).lapTimeMs[0]! - PACE_MS)).toBeLessThanOrEqual(1);
    expect(Math.abs(traceAt(r, 1).gapMs[1]! - 500)).toBeLessThanOrEqual(1);
  });
});

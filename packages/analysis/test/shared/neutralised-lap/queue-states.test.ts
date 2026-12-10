// `queueStates` (race model run5 revision §2.2, R83; user 2026-12-08 "queue laps chain from the leader"; supervisor
// rulings 2026-12-09; C43, C45; FIXRUN5 review finding 2): the one rule for a lap's queue state, over a race's current
// laps. A car's gap to the car ahead (the car one position ahead at the line, `positionAtEnd`) at a lap's end is the
// difference of the two cars' crossings of the line on that lap, at its start the previous lap's; `null` for the
// queue's leader (no car ahead) and where a crossing is missing. A fully SC lap is in the queue when the gap rule holds
// (both gaps at most `maxGapMs`, their change at most `maxGapChangeMs`) and the car ahead's same lap is in the queue
// (the chain from the leader); the leader's fully SC lap is in the queue; a green lap is in no queue. The rule reads
// positions on track, whoever drives (a human car ahead is a link; race-hazard's test of it: `race-hazard/pace.test.ts`).
// Every number is this test's own.
import { carId, type CarId, type LapRecord } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { lap } from '../../../../../test-support/builders/index.ts';
import { queueStates } from '../../../src/shared/neutralised-lap/index.ts';

const KNOBS = { maxGapMs: 2_000, maxGapChangeMs: 300 } as const;
const SPACING_MS = 100_000;
const GAP_MS = 800;

/** Car `car`'s lap `n` at position `position`, completing at `at` (frame = at), fully SC unless `green`. */
const lapOf = (car: number, n: number, position: number, at: number, green = false): LapRecord =>
  lap({ carId: carId(car), lapNumber: n, lapTimeMs: 120_000, completedAt: at, frame: at as LapRecord['frame'], positionAtEnd: position, scShare: green ? 0 : 1 });

/**
 * `cars` cars in a line, car c at position c + 1, `GAP_MS` apart at every crossing; lap 1 green, laps 2 to `laps` fully
 * SC; `delay(c, n)` moves car c's crossing of lap n back (ms); `drop(c, n)` leaves car c's lap n out.
 */
const line = (o: { cars: number; laps: number; delay?: (c: number, n: number) => number; drop?: (c: number, n: number) => boolean }): LapRecord[] =>
  Array.from({ length: o.cars }, (_, c) =>
    Array.from({ length: o.laps }, (_, i) => i + 1)
      .filter((n) => !(o.drop?.(c, n) ?? false))
      .map((n) => lapOf(c, n, c + 1, n * SPACING_MS + GAP_MS * c + (o.delay?.(c, n) ?? 0), n === 1)),
  ).flat();

const stateOf = (states: ReturnType<typeof queueStates>, car: number, n: number) => states.get(carId(car) as CarId)?.get(n);

describe('queueStates: the gaps to the car one position ahead', () => {
  const states = queueStates(line({ cars: 4, laps: 3 }), KNOBS);

  it('every lap has a state; the leader has no gap, a car behind its gaps at the lap’s start (the previous lap’s crossings) and end', () => {
    for (let c = 0; c < 4; c++) for (let n = 1; n <= 3; n++) expect(stateOf(states, c, n), `car ${c} lap ${n}`).toBeDefined();
    for (let n = 1; n <= 3; n++) {
      expect(stateOf(states, 0, n)?.gapAheadMs, `leader lap ${n}`).toBeNull();
      expect(stateOf(states, 0, n)?.gapEndMs, `leader lap ${n}`).toBeNull();
    }
    for (let c = 1; c < 4; c++) {
      for (const n of [2, 3]) {
        expect(stateOf(states, c, n)?.gapAheadMs, `car ${c} lap ${n} start`).toBeCloseTo(GAP_MS, 9);
        expect(stateOf(states, c, n)?.gapEndMs, `car ${c} lap ${n} end`).toBeCloseTo(GAP_MS, 9);
      }
      // lap 1 starts at no crossing
      expect(stateOf(states, c, 1)?.gapAheadMs, `car ${c} lap 1 start`).toBeNull();
      expect(stateOf(states, c, 1)?.gapEndMs, `car ${c} lap 1 end`).toBeCloseTo(GAP_MS, 9);
    }
  });

  it('the gaps follow the crossings: a car 1 200 ms further back at lap 2’s line has that much more at lap 2’s end and lap 3’s start', () => {
    const moved = queueStates(line({ cars: 3, laps: 3, delay: (c, n) => (c === 2 && n >= 2 ? 1_200 : 0) }), KNOBS);
    expect(stateOf(moved, 2, 2)?.gapAheadMs).toBeCloseTo(GAP_MS, 9);
    expect(stateOf(moved, 2, 2)?.gapEndMs).toBeCloseTo(GAP_MS + 1_200, 9);
    expect(stateOf(moved, 2, 3)?.gapAheadMs).toBeCloseTo(GAP_MS + 1_200, 9);
  });
});

describe('queueStates: the queue chains from the leader', () => {
  it('a chain: every fully SC lap with its gaps within the knobs, behind a queued car, is in the queue; the leader’s fully SC laps are', () => {
    const states = queueStates(line({ cars: 4, laps: 3 }), KNOBS);
    for (let c = 0; c < 4; c++) for (const n of [2, 3]) expect(stateOf(states, c, n)?.inQueue, `car ${c} lap ${n}`).toBe(true);
  });

  it('a green lap is in no queue, the leader’s neither', () => {
    const states = queueStates(line({ cars: 4, laps: 3 }), KNOBS);
    for (let c = 0; c < 4; c++) expect(stateOf(states, c, 1)?.inQueue, `car ${c} lap 1`).toBe(false);
  });

  it('a broken chain at position k: k’s lap fails the gap rule, so k + 1 … are out though their own gaps hold', () => {
    // lap 3: car 1 (position 2) drops 1 000 ms back (change > 300), every car behind it with it (their gaps stay 800)
    const states = queueStates(line({ cars: 4, laps: 3, delay: (c, n) => (c >= 1 && n === 3 ? 1_000 : 0) }), KNOBS);
    expect(stateOf(states, 0, 3)?.inQueue).toBe(true);
    expect(stateOf(states, 1, 3)?.inQueue).toBe(false);
    for (const c of [2, 3]) {
      expect(stateOf(states, c, 3)?.gapAheadMs, `car ${c}`).toBeCloseTo(GAP_MS, 9);
      expect(stateOf(states, c, 3)?.gapEndMs, `car ${c}`).toBeCloseTo(GAP_MS, 9);
      expect(stateOf(states, c, 3)?.inQueue, `car ${c}`).toBe(false);
    }
    // lap 2 is untouched
    for (let c = 0; c < 4; c++) expect(stateOf(states, c, 2)?.inQueue, `car ${c} lap 2`).toBe(true);
  });

  it('a missing crossing: its gap is null and the lap out of the queue, and so every lap the chain passes through it', () => {
    // car 1's lap 2 is missing: car 1's lap 3 has no start gap, car 2's lap 2 no end gap (position 2's lap-2 crossing)
    const states = queueStates(line({ cars: 4, laps: 3, drop: (c, n) => c === 1 && n === 2 }), KNOBS);
    expect(stateOf(states, 1, 2)).toBeUndefined();
    expect(stateOf(states, 1, 3)?.gapAheadMs).toBeNull();
    expect(stateOf(states, 1, 3)?.inQueue).toBe(false);
    expect(stateOf(states, 2, 2)?.gapEndMs).toBeNull();
    expect(stateOf(states, 2, 2)?.inQueue).toBe(false);
    // car 3's lap 2: its own gaps hold, but the car ahead's lap is out of the queue
    expect(stateOf(states, 3, 2)?.gapEndMs).toBeCloseTo(GAP_MS, 9);
    expect(stateOf(states, 3, 2)?.inQueue).toBe(false);
    // the leader's laps stay in the queue
    for (const n of [2, 3]) expect(stateOf(states, 0, n)?.inQueue, `leader lap ${n}`).toBe(true);
  });
});

describe('queueStates: the knobs are the caller’s (C47 measuring knobs)', () => {
  /** Two cars: car 1 `gap0` behind at lap 1’s line, `gap1` behind at lap 2’s (lap 2 fully SC). */
  const pair = (gap0: number, gap1: number): LapRecord[] => [
    lapOf(0, 1, 1, SPACING_MS, true),
    lapOf(1, 1, 2, SPACING_MS + gap0, true),
    lapOf(0, 2, 1, 2 * SPACING_MS),
    lapOf(1, 2, 2, 2 * SPACING_MS + gap1),
  ];
  const inQueue = (gap0: number, gap1: number, knobs: { maxGapMs: number; maxGapChangeMs: number } = KNOBS): boolean | undefined =>
    queueStates(pair(gap0, gap1), knobs).get(carId(1) as CarId)?.get(2)?.inQueue;

  it('both gaps at most maxGapMs: at the knob in, past it out (at either end)', () => {
    expect(inQueue(KNOBS.maxGapMs, KNOBS.maxGapMs)).toBe(true);
    expect(inQueue(KNOBS.maxGapMs + 1, KNOBS.maxGapMs)).toBe(false);
    expect(inQueue(KNOBS.maxGapMs, KNOBS.maxGapMs + 1)).toBe(false);
  });

  it('the change at most maxGapChangeMs: at the knob in, past it out (either way)', () => {
    expect(inQueue(1_000, 1_000 + KNOBS.maxGapChangeMs)).toBe(true);
    expect(inQueue(1_000, 1_000 - KNOBS.maxGapChangeMs)).toBe(true);
    expect(inQueue(1_000, 1_000 + KNOBS.maxGapChangeMs + 1)).toBe(false);
    expect(inQueue(1_000, 1_000 - KNOBS.maxGapChangeMs - 1)).toBe(false);
  });

  it('other knobs, other queue: the same laps in under wider knobs', () => {
    expect(inQueue(2_500, 3_100)).toBe(false);
    expect(inQueue(2_500, 3_100, { maxGapMs: 3_500, maxGapChangeMs: 700 })).toBe(true);
  });
});

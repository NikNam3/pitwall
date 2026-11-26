// `shared/pit-stretch`'s pit-exit boundary (race model Plan 2 Task X1, round 2 ruling Q1 b; design §8; C3, C25, C26):
// the out-lap's first mini-sector boundary after pit exit, as a fraction of the lap from the timing line, found among
// the out-lap's current crossings through the car-location spans' coverage (a pit-lane or garage span of the car);
// unknown when no crossing locates it. Hand-built crossings with `frame = at` (C26: frames and times in one order). The
// boundary's fraction is the share of the lap's time before it over the session's clean laps (round 2 ruling Q1 b): every
// source holds a few evenly timed clean laps of cars 0 and 1 with their crossings, so the share is `segment / MINI_SECTORS`.
import { carId, carLocationSpans, MINI_SECTORS, type CarId, type LapRecord, type MiniSectorCrossing, type Span } from '@pitwall/domain';
import type { MembershipSource } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { crossings, history, lap } from '../../../../../test-support/builders/index.ts';
import { pitExitBoundaryOf } from '../../../src/shared/pit-stretch/exit-boundary.ts';

const LAP_MS = 100_000;
const SEG_MS = LAP_MS / MINI_SECTORS;
/** The stop's in-lap; the out-lap is the next. */
const IN_LAP = 10;
const OUT_LAP = IN_LAP + 1;
/** The out-lap's start on the race clock (its line crossing, in the pit lane). */
const OUT_START = 1_000_000;
/** Pit-lane entry, on the in-lap before the line. */
const ENTRY = OUT_START - 6_000;

/** A car's out-lap crossings, every segment, `frame = at`. */
const outLapCrossings = (car: CarId): MiniSectorCrossing[] => crossings(car, OUT_LAP, LAP_MS, OUT_START).map((c) => ({ ...c, frame: c.at }));

/** A closed car-location span of `car` from frame `from` to frame `to` (times = frames). */
const location = (car: CarId, kind: 'pitLane' | 'garage' | 'track', from: number, to: number, id = 0): Span =>
  ({ machine: carLocationSpans.machine, id, carId: car, kind, start: from, end: to, confirmed: true, detail: null, startFrame: from, endFrame: to }) as Span;

/** The clean laps every source holds: laps 1–3 of cars 0 and 1, each `LAP_MS` long from the race clock's 0. */
const CLEAN_LAPS = [1, 2, 3] as const;
const cleanLaps: LapRecord[] = [carId(0), carId(1)].flatMap((car) => CLEAN_LAPS.map((n) => lap({ carId: car, lapNumber: n, lapTimeMs: LAP_MS, completedAt: n * LAP_MS })));
/** The clean laps' crossings, every segment, evenly timed, `frame = at`. */
const cleanCrossings: MiniSectorCrossing[] = cleanLaps.flatMap((l) => crossings(l.carId, l.lapNumber, LAP_MS, l.completedAt - LAP_MS).map((c) => ({ ...c, frame: c.at })));

const sourceOf = (list: readonly MiniSectorCrossing[], spans: readonly Span[]): MembershipSource => ({
  history: history({
    laps: cleanLaps,
    crossings: [...cleanCrossings, ...list].sort((a, b) => a.at - b.at),
    spans: { [carLocationSpans.machine]: [...spans] },
  }),
});

const stop = { carId: carId(0), lap: IN_LAP };

const valueOf = (k: ReturnType<typeof pitExitBoundaryOf>): number => {
  expect(k.known).toBe(true);
  return (k as { value: number }).value;
};

describe('pitExitBoundaryOf', () => {
  it("a pit exit between two boundaries gives the next boundary's fraction of the lap", () => {
    const exit = OUT_START + 7.5 * SEG_MS; // between segment 7's boundary and segment 8's
    const source = sourceOf(outLapCrossings(carId(0)), [location(carId(0), 'pitLane', ENTRY, exit), location(carId(0), 'track', exit, OUT_START + LAP_MS, 1)]);
    expect(valueOf(pitExitBoundaryOf(source, stop))).toBeCloseTo(8 / MINI_SECTORS, 12);
  });

  it('another planted pit exit gives its own next boundary', () => {
    const exit = OUT_START + 13.2 * SEG_MS;
    const source = sourceOf(outLapCrossings(carId(0)), [location(carId(0), 'pitLane', ENTRY, exit)]);
    expect(valueOf(pitExitBoundaryOf(source, stop))).toBeCloseTo(14 / MINI_SECTORS, 12);
  });

  it("a pit exit on a boundary's frame gives that boundary (the span covers frames up to, not including, its end; C26)", () => {
    const exit = OUT_START + 8 * SEG_MS;
    const source = sourceOf(outLapCrossings(carId(0)), [location(carId(0), 'pitLane', ENTRY, exit)]);
    expect(valueOf(pitExitBoundaryOf(source, stop))).toBeCloseTo(8 / MINI_SECTORS, 12);
  });

  it('a garage spell counts as the pit lane does (pitAwayCoverage)', () => {
    const exit = OUT_START + 4.5 * SEG_MS;
    const source = sourceOf(outLapCrossings(carId(0)), [location(carId(0), 'garage', ENTRY, exit)]);
    expect(valueOf(pitExitBoundaryOf(source, stop))).toBeCloseTo(5 / MINI_SECTORS, 12);
  });

  it("only the stopping car's crossings and spans count", () => {
    const exit = OUT_START + 7.5 * SEG_MS;
    const other = carId(1);
    // car 1 runs the same lap 50 ms earlier through its own pit lane, which ends later (its crossing 30 inside the lane,
    // 31 after it: the span covers frames up to, not including, its end; C26); car 0's exit stays its own
    const source = sourceOf(
      [...outLapCrossings(carId(0)), ...outLapCrossings(other).map((c) => ({ ...c, at: c.at - 50, frame: c.frame - 50 }))],
      [location(carId(0), 'pitLane', ENTRY, exit), location(other, 'pitLane', ENTRY, OUT_START + 30 * SEG_MS)],
    );
    expect(valueOf(pitExitBoundaryOf(source, stop))).toBeCloseTo(8 / MINI_SECTORS, 12);
    expect(valueOf(pitExitBoundaryOf(source, { carId: other, lap: IN_LAP }))).toBeCloseTo(31 / MINI_SECTORS, 12);
  });

  it('no crossing after pit exit: unknown (C3)', () => {
    // the pit lane covers every crossing of the out-lap
    const source = sourceOf(outLapCrossings(carId(0)), [location(carId(0), 'pitLane', ENTRY, OUT_START + LAP_MS + 1)]);
    expect(pitExitBoundaryOf(source, stop).known).toBe(false);
  });

  it('no crossing of the out-lap: unknown (C3)', () => {
    const source = sourceOf(outLapCrossings(carId(1)), [location(carId(0), 'pitLane', ENTRY, OUT_START + 7.5 * SEG_MS)]);
    expect(pitExitBoundaryOf(source, stop).known).toBe(false);
  });

  it('no crossing of the out-lap in the pit lane (no lane span covers one): unknown, never the line (C3)', () => {
    const source = sourceOf(outLapCrossings(carId(0)), [location(carId(0), 'pitLane', ENTRY, OUT_START - 1)]);
    expect(pitExitBoundaryOf(source, stop).known).toBe(false);
    expect(pitExitBoundaryOf(sourceOf(outLapCrossings(carId(0)), []), stop).known).toBe(false);
  });
});

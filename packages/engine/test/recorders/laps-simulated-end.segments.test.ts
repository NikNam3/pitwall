// The laps recorder at a simulated end, on a committed segment (contract C10, C13, C24, C26, C84; CHECKSPEED, supervisor
// ruling 2026-11-29): race-simulated-end (track 31, 50 laps; session time 1611 s to the end), cut from a bridge
// recording of 2026-11-21. The player (car 19) retires on lap 16 (RTMT); in the next LapData every AI car's lap number
// jumps from 16 to 50 in one frame (the game simulates the rest of the race), SEND follows. A lap gets a record only if
// the feed saw it driven: the car's lap number rose by one at a crossing of the line. Every expected frame and lap is
// read from the segment's own values, never a fact of the recording. No car crosses the line inside the segment (every
// car is on lap 16 until the jump); a normal crossing is pinned by laps-lap-jump.test.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import type { LapRecord } from '@pitwall/domain';
import type { StepResult } from '../../src/index.ts';
import type { DeepReadonly } from '../../src/util/deep-readonly.ts';
import { replaySegment, type SegmentRun } from '../support/segment-run.ts';

const FILE = 'race-simulated-end.pwrec.gz';
const PLAYER = 19;
type Seen = { lap: number[]; laps: ReadonlyArray<DeepReadonly<LapRecord>> };
const seenOf = (state: StepResult['state']): Seen => ({ lap: state.cars.map((c) => c.timing.lap), laps: state.history.laps });

describe('laps: race-simulated-end (the player retires on lap 16; every AI car jumps from lap 16 to 50 in one frame)', () => {
  let seg: SegmentRun<Seen>;
  let laps: ReadonlyArray<DeepReadonly<LapRecord>>;
  beforeAll(async () => {
    seg = await replaySegment(FILE, seenOf);
    laps = seg.frames.at(-1)!.value.laps;
  });
  /** Index into `seg.frames` of the frame on which car `car`'s lap number rises by more than one; -1 when none does. */
  const jumpOf = (car: number): number => seg.frames.findIndex((f, i) => i > 0 && f.value.lap[car]! > seg.frames[i - 1]!.value.lap[car]! + 1);
  /** The lap numbers car `car` completed in the segment: its lap number rose by exactly one from them. */
  const seenDriven = (car: number): number[] => seg.frames.flatMap((f, i) => {
    const before = i > 0 ? seg.frames[i - 1]!.value.lap[car]! : undefined;
    return before !== undefined && f.value.lap[car] === before + 1 ? [before] : [];
  });

  it('the segment holds the jump: car 0 goes from lap 16 to lap 50 in one frame', () => {
    const k = jumpOf(0);
    expect(k).toBeGreaterThan(0);
    expect([seg.frames[k - 1]!.value.lap[0], seg.frames[k]!.value.lap[0]]).toEqual([16, 50]);
  });
  it('car 0 has no lap record of lap 16 or later: lap 16 never completed, laps 17 to 50 were never driven', () => {
    expect(laps.filter((l) => l.carId === 0 && l.lapNumber >= 16).map((l) => [l.lapNumber, l.status])).toEqual([]);
  });
  it('no lap record describes the frame of the jump or a later one (C26): the game simulated everything after it', () => {
    const jumpFrame = seg.frames[jumpOf(0)]!.frameNumber;
    expect(laps.filter((l) => l.frame >= jumpFrame).map((l) => [l.carId, l.lapNumber, l.status])).toEqual([]);
  });
  it('every lap record is of a lap the feed saw driven: the car\'s lap number rose by one from it in the segment', () => {
    const unseen = laps.filter((l) => !seenDriven(l.carId).includes(l.lapNumber));
    expect(unseen.map((l) => [l.carId, l.lapNumber, l.status])).toEqual([]);
  });
  it('the player retires on lap 16: no lap record of it, and its car status turns retired', () => {
    expect(seg.frames.at(-1)!.value.lap[PLAYER]).toBe(16);
    expect(laps.filter((l) => l.carId === PLAYER).map((l) => [l.lapNumber, l.status])).toEqual([]);
    expect(seg.spans('car-status').filter((s) => s.carId === PLAYER).map((s) => s.kind)).toContain('retired');
  });
});

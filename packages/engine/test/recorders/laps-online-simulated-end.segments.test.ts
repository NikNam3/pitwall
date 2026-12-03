// The laps recorder at an online race's simulated end, on a committed segment (SIMLAPS2; contract C10, C24, C26, C84):
// race-online-simulated-end (585.6 s to the session's end at 588.3 s), cut from the last run of the 25 Nov online race.
// From 586.761 the game simulates the rest of the race: AI cars 0-8 step through their laps in jumps of more than one
// and in rises of one a frame or up to 16 frames apart, the lap distance standing still. A lap gets a record only if
// the feed saw it driven over its own frames (ruling Q1 B): its frames span under a share of the game's own lap time
// for it, so none gets one, neither provisional nor confirmed. No lap in the segment is one the feed saw driven, so the
// rule judges each by the game's time for it, never by an earlier lap of the session. Each such lap here begins on the
// frame of a jump (open question: a lap a jump lands on counts as seen from its start, the jump's frame). Every
// expected frame and lap is read from the segment's own values, never a fact of the recording (C84).
import { beforeAll, describe, expect, it } from 'vitest';
import type { LapRecord } from '@pitwall/domain';
import type { StepResult } from '../../src/index.ts';
import type { DeepReadonly } from '../../src/util/deep-readonly.ts';
import { replaySegment, type SegmentRun } from '../support/segment-run.ts';

const FILE = 'race-online-simulated-end.pwrec.gz';
/** A few frames: no lap of the session ends within this many frames of the lap before it while the car drives it. */
const FEW_FRAMES = 20;
type Seen = { lap: number[]; distanceM: number[]; laps: ReadonlyArray<DeepReadonly<LapRecord>> };
const seenOf = (state: StepResult['state']): Seen => ({
  lap: state.cars.map((c) => c.timing.lap),
  distanceM: state.cars.map((c) => c.timing.lapDistanceM),
  laps: state.history.laps,
});
/** A lap of car `car` that ended `frames` frames after the lap before it ended (a rise or a jump of its lap number). */
type ShortLap = { car: number; lapNumber: number; frames: number; distanceM: [number, number] };

describe('laps: race-online-simulated-end (AI cars step through their laps a frame or a few frames apart)', () => {
  let seg: SegmentRun<Seen>;
  let laps: ReadonlyArray<DeepReadonly<LapRecord>>;
  /** Every rise by one of a car's lap number that came within `FEW_FRAMES` frames of the previous rise or jump in the segment. */
  let short: ShortLap[];
  beforeAll(async () => {
    seg = await replaySegment(FILE, seenOf);
    laps = seg.frames.at(-1)!.value.laps;
    short = [];
    const cars = seg.frames[0]!.value.lap.length;
    for (let car = 0; car < cars; car++) {
      let boundary: number | undefined;
      seg.frames.forEach((f, i) => {
        const before = i > 0 ? seg.frames[i - 1]!.value : undefined;
        if (!before || f.value.lap[car]! <= before.lap[car]!) return;
        if (f.value.lap[car] === before.lap[car]! + 1 && boundary !== undefined && i - boundary <= FEW_FRAMES) {
          short.push({ car, lapNumber: before.lap[car]!, frames: i - boundary, distanceM: [before.distanceM[car]!, f.value.distanceM[car]!] });
        }
        boundary = i;
      });
    }
  });

  it('the segment holds such laps: cars 0-8 complete laps one frame after the lap before, the lap distance at 0 throughout', () => {
    expect(short.length).toBeGreaterThan(10);
    expect(new Set(short.map((s) => s.car))).toEqual(new Set([0, 1, 2, 3, 4, 5, 6, 7, 8]));
    expect(short.some((s) => s.frames === 1)).toBe(true);
    expect(short.filter((s) => s.distanceM[0] === 0 && s.distanceM[1] === 0).length).toBeGreaterThan(10);
  });
  it('none of them gets a lap record, provisional or confirmed', () => {
    const recorded = short.filter((s) => laps.some((l) => l.carId === s.car && l.lapNumber === s.lapNumber));
    expect(recorded.map((s) => [s.car, s.lapNumber, s.frames])).toEqual([]);
  });
});

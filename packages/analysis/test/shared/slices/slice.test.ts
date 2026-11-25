// One session's slice, its role frames and the one feed it is read from (race model Plan 1 Task M3; C39, C62c; Review
// focus 5). `sliceOf` takes its role frames from the engine's one role reader (M1's `roleFramesOf`, C39); M3 never reads
// the car-driver spans itself. These tests build the projection with car-driver spans and expect the frames that reader
// gives: a closed span covers `[startFrame, endFrame)` (C26), so its range is `{ from: startFrame, to: endFrame }`.
import { carId, unknown, type Association, type CarId, type LapRecord, type Span } from '@pitwall/domain';
import type { SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { history, lap } from '../../../../../test-support/builders/index.ts';
import { feedOf, isDriven, sliceOf, type SliceInput } from '../../../src/shared/slices/index.ts';

const HANDOVER = 500;
const END = 1_000;
const CAR0 = carId(0);
const CAR1 = carId(1);

const driverSpan = (car: CarId, id: number, kind: 'ai' | 'human', startFrame: number, endFrame: number): Span => ({
  machine: 'car-driver',
  id,
  carId: car,
  kind,
  start: startFrame * 100,
  end: endFrame * 100,
  confirmed: true,
  detail: null,
  startFrame,
  endFrame,
});

const ASSOCIATION: Association = {
  track: 'track:3',
  car: ['car:0', 'car:1'],
  tyre: { 18: 'tyre:18' },
  aiDriver: ['driver:ai:9', 'driver:ai:14'],
  humanDriver: ['driver:person:nik', null],
};

/** Car 0: the AI drives frames 0–499, a human takes over at frame 500. Car 1: the AI throughout. */
function input(laps: LapRecord[] = []): SliceInput {
  return {
    ref: { sessionUid: '123', weekendId: 'w1' },
    feedCar: CAR0,
    kind: 'race',
    startedAt: '2026-11-17T20:00:00.000Z',
    projection: history({
      laps,
      spans: {
        'car-driver': [driverSpan(CAR0, 0, 'ai', 0, HANDOVER), driverSpan(CAR1, 0, 'ai', 0, END), driverSpan(CAR0, 1, 'human', HANDOVER, END)],
      },
    }),
    settings: { aiDifficulty: unknown('notReceived'), equalCars: unknown('notReceived'), totalLaps: unknown('notReceived'), raceLength: 'unknown' },
    track: unknown('notApplicable'),
    association: ASSOCIATION,
    gameVersion: null,
    round: 'round:123@w1',
  };
}

describe('sliceOf', () => {
  it('keeps what it is given', () => {
    const given = input();
    const slice = sliceOf(given);
    const { roleFrames, ...rest } = slice;
    expect(rest).toEqual(given);
    expect(roleFrames).toHaveLength(2);
  });

  it('a handover: frames before go to the AI role, after to the human', () => {
    const slice = sliceOf(input());
    expect(slice.roleFrames).toEqual([
      { car: CAR0, ai: [{ from: 0, to: HANDOVER }], human: [{ from: HANDOVER, to: END }] },
      { car: CAR1, ai: [{ from: 0, to: END }], human: [] },
    ]);
  });
});

describe('isDriven', () => {
  /** Car 0's laps: three completed in the AI's frames, two in the human's. */
  const carLaps = (over: Record<number, Partial<LapRecord>> = {}): LapRecord[] =>
    [1, 2, 3, 4, 5].map((n) => lap({ carId: CAR0, lapNumber: n, frame: [100, 200, 300, 600, 700][n - 1] as number, ...over[n] }));

  /** The slice as `sliceOf` gives it for `input`: the role frames written out, so `isDriven` is tested on its own. */
  const sliced = (laps: LapRecord[]): SessionSlice => ({
    ...input(laps),
    roleFrames: [
      { car: CAR0, ai: [{ from: 0, to: HANDOVER }], human: [{ from: HANDOVER, to: END }] },
      { car: CAR1, ai: [{ from: 0, to: END }], human: [] },
    ],
  });

  it('a handover: laps completed before go to the AI role, after to the human', () => {
    const slice = sliced(carLaps());
    expect(isDriven(slice, CAR0, 'ai', 3)).toBe(true);
    expect(isDriven(slice, CAR0, 'ai', 4)).toBe(false);
    expect(isDriven(slice, CAR0, 'human', 2)).toBe(true);
    expect(isDriven(slice, CAR0, 'human', 3)).toBe(false);
  });

  it('only clean laps count', () => {
    const slice = sliced(carLaps({ 4: { inLap: true } }));
    expect(isDriven(slice, CAR0, 'human', 2)).toBe(false);
    expect(isDriven(slice, CAR0, 'human', 1)).toBe(true);
  });

  it('a lap recorded provisional, then confirmed, counts once (C25)', () => {
    const provisional = lap({ carId: CAR0, lapNumber: 4, frame: 600, status: 'provisional' });
    const slice = sliced([...carLaps(), provisional].sort((a, b) => a.frame - b.frame));
    expect(isDriven(slice, CAR0, 'human', 2)).toBe(true);
    expect(isDriven(slice, CAR0, 'human', 3)).toBe(false);
  });

  it('another car’s laps do not count; a car never driven by a role is not driven', () => {
    const slice = sliced(carLaps());
    expect(isDriven(slice, CAR1, 'ai', 1)).toBe(false);
    expect(isDriven(slice, CAR1, 'human', 1)).toBe(false);
  });

  it('a car the slice has no role frames for is not driven', () => {
    expect(isDriven(sliced(carLaps()), carId(7), 'ai', 1)).toBe(false);
  });
});

describe('feedOf', () => {
  it('feedOf: most laps wins, a tie goes to the lower player car', () => {
    expect(feedOf([{ playerCar: carId(4), laps: 30 }, { playerCar: carId(2), laps: 31 }])).toBe(carId(2));
    expect(feedOf([{ playerCar: carId(2), laps: 29 }, { playerCar: carId(4), laps: 31 }])).toBe(carId(4));
    expect(feedOf([{ playerCar: carId(9), laps: 31 }, { playerCar: carId(4), laps: 31 }])).toBe(carId(4));
    expect(feedOf([{ playerCar: carId(4), laps: 31 }, { playerCar: carId(9), laps: 31 }])).toBe(carId(4));
  });

  it('one feed: its player car', () => {
    expect(feedOf([{ playerCar: carId(11), laps: 0 }])).toBe(carId(11));
  });
});

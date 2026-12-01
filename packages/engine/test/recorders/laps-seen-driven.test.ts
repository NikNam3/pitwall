// A lap gets a record only if the feed saw it driven over its own frames (SIMLAPS2; contract C10, C24, C26, C47): its
// race-clock duration covers a plausible share of a lap. At a simulated end the game steps a car's lap number up by one
// (or jumps it) a frame or a few frames after the previous one, the lap distance standing still (the 25 Nov online
// race: in each of its 9 runs, 102 to 184 such laps of AI cars 0-8 in the run's last 1.5 to 3.3 s, 13 to 495 ms each,
// at most 0.52 % of the lap time the game reports for them and 0.43 % of the track; laps driven: 65 % of the run's
// median lap or more). Such a lap gets no record, neither provisional nor confirmed; a lap the car drove over its own
// frames keeps its record, a faster or a slower one included. The share is a recorder constant (C47); these tests stay
// clear of it: a one- to five-frame lap here is 1 to 5 % of the lap, a driven one 90 % or more.
import { describe, expect, it } from 'vitest';
import { ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { runScenario } from '../support/run.ts';

const TRACK_M = 5_000;
/** One frame a second; the car drives 50 m a frame: a clean lap is 100 frames, 100 s on the race clock. */
const STEP_MS = 1_000;
const M_PER_FRAME = 50;
const CLEAN_LAP_MS = (TRACK_M / M_PER_FRAME) * STEP_MS;

const car0 = (d: FrameDraft) => d.lapData.lapData[0]!;
const entry = (lapTimeInMs: number) => ({
  lapTimeInMs, sector1TimeMs: 30_000, sector2TimeMs: 30_000, sector3TimeMs: lapTimeInMs - 60_000, lapValidBitFlags: 0b1111,
});
type Lap = { carId: number; lapNumber: number; status: string };
const summary = (laps: readonly Lap[]) => laps.map((l) => [l.carId, l.lapNumber, l.status]);

/** What car 0 shows on one frame: its lap number, lap distance and the lap time the game reports for its last lap. */
type Row = { lap: number; distanceM: number; lastLapMs: number };

/**
 * Car 0 driving laps over their own frames: lap `n` from the line, `framesPerLap[n - 1]` frames each, 50 m a frame
 * (a lap of 100 frames ends at the line; a shorter one is a faster car: the distance per frame scales). Then `tail`.
 */
const driven = (framesPerLap: readonly number[]): Row[] => framesPerLap.flatMap((n, i) =>
  Array.from({ length: n }, (_, k) => ({ lap: i + 1, distanceM: 10 + (k * TRACK_M) / n, lastLapMs: i === 0 ? 0 : framesPerLap[i - 1]! * STEP_MS })));

/** Rows as frames; `history`: from frame `history.from` on, Session History of car 0 lists laps 1 to `history.laps`. */
const scenario = (rows: readonly Row[], history?: { from: number; laps: number }) =>
  new ScenarioBuilder({ cars: 1, stepMs: STEP_MS }).session({ trackLength: TRACK_M }).frames(rows.length, (d) => {
    const r = rows[d.index]!;
    // the lap timer runs from the first frame on: the engine sees lap 1 from its start (frame 0 at the line)
    Object.assign(car0(d), { currentLapNum: r.lap, lapDistance: r.distanceM, currentLapTimeInMs: d.index === 0 ? 0 : STEP_MS, lastLapTimeInMs: r.lastLapMs });
    if (history && d.index >= history.from) {
      d.add('sessionHistory', { carIdx: 0, numLaps: history.laps, lapHistoryData: Array.from({ length: history.laps }, (_, i) => entry(CLEAN_LAP_MS - 1_000 + i)) });
    }
  });

/**
 * Laps 1 and 2 driven over their own frames (100 frames each); lap 3 begins at the line on frame 200, the lap distance
 * set to 0 and standing still there (the game simulating the rest of the session); `k` frames later the lap number
 * rises to 4, the distance unchanged, and the game reports a full lap time for lap 3; then 5 more frames of lap 4.
 */
const simulatedLapAfter = (k: number): Row[] => [
  ...driven([100, 100]),
  ...Array.from({ length: k }, () => ({ lap: 3, distanceM: 0, lastLapMs: CLEAN_LAP_MS })),
  ...Array.from({ length: 5 }, () => ({ lap: 4, distanceM: 0, lastLapMs: CLEAN_LAP_MS - 500 })),
];

describe('a lap completing a frame or a few frames after the lap before it', () => {
  it.each([1, 2, 5])('a lap completing %i frame(s) after the previous one gets no record; the laps driven before keep theirs', (k) => {
    const { st } = runScenario(scenario(simulatedLapAfter(k)));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional']]);
  });
  it('Session History listing it confirms none of it: the laps driven are confirmed, each naming its provisional (C25)', () => {
    const rows = simulatedLapAfter(1);
    // laps 1 to 3 listed from a frame of lap 4 on (lap 4, the lap the car is on, not listed)
    const { st } = runScenario(scenario(rows, { from: rows.length - 3, laps: 3 }));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional'], [0, 1, 'confirmed'], [0, 2, 'confirmed']]);
    expect(st.history.laps.filter((l) => l.status === 'confirmed').map((l) => l.supersedes)).toEqual([{ list: 'laps', index: 0 }, { list: 'laps', index: 1 }]);
  });
  it('the frame it completes on changes no lap list', () => {
    const { results } = runScenario(scenario(simulatedLapAfter(1)));
    // frame 100 and 200 complete laps 1 and 2; frame 201 the one-frame lap 3
    expect(results.flatMap((r, i) => (r.changed.has('laps') ? [i] : []))).toEqual([100, 200]);
  });
  it('several such laps in a row get none: laps 3 to 6 each one frame after the one before', () => {
    const rows: Row[] = [...driven([100, 100]), ...[3, 4, 5, 6, 7].map((lap) => ({ lap, distanceM: 0, lastLapMs: CLEAN_LAP_MS }))];
    const { st } = runScenario(scenario(rows));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional']]);
  });
  it('after a lap-number jump, a lap one frame after it gets no record either (the lap distance standing still at 0)', () => {
    // lap 2 ends at the line on frame 200; on frame 201 the lap number jumps from 3 to 7; on frame 202 it rises to 8
    const rows: Row[] = [
      ...driven([100, 100]),
      { lap: 3, distanceM: 10, lastLapMs: CLEAN_LAP_MS },
      { lap: 7, distanceM: 0, lastLapMs: CLEAN_LAP_MS },
      { lap: 8, distanceM: 0, lastLapMs: CLEAN_LAP_MS },
      { lap: 8, distanceM: 0, lastLapMs: CLEAN_LAP_MS },
    ];
    const { st } = runScenario(scenario(rows));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional']]);
  });
  it('with no lap driven before it in the session: the feed joins near the end of lap 3, lap 4 completes one frame after the line', () => {
    // frame 0: lap 3 at 4 900 m (the feed joins); frame 1: the line, lap 4 at 0 m; frame 2: lap 5, the distance at 0
    const rows: Row[] = [
      { lap: 3, distanceM: 4_900, lastLapMs: CLEAN_LAP_MS },
      { lap: 4, distanceM: 0, lastLapMs: CLEAN_LAP_MS },
      ...Array.from({ length: 5 }, () => ({ lap: 5, distanceM: 0, lastLapMs: CLEAN_LAP_MS })),
    ];
    const { st } = runScenario(scenario(rows));
    expect(summary(st.history.laps.filter((l) => l.lapNumber === 4))).toEqual([]);
  });
});

describe('a lap the car drove over its own frames keeps its record', () => {
  it('laps of a clean lap\'s length are recorded, each at its line', () => {
    const { st } = runScenario(scenario([...driven([100, 100, 100]), { lap: 4, distanceM: 10, lastLapMs: CLEAN_LAP_MS }]));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional'], [0, 3, 'provisional']]);
  });
  it('a faster lap (90 % of the car\'s clean lap) is recorded', () => {
    const { st } = runScenario(scenario([...driven([100, 100, 90]), { lap: 4, distanceM: 10, lastLapMs: 90 * STEP_MS }]));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional'], [0, 3, 'provisional']]);
  });
  it('a slower lap (a neutralised one, 150 % of the clean lap) is recorded', () => {
    const { st } = runScenario(scenario([...driven([100, 100, 150]), { lap: 4, distanceM: 10, lastLapMs: 150 * STEP_MS }]));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional'], [0, 3, 'provisional']]);
  });
  it('the lap after a one-frame lap, driven over its own frames, is recorded again', () => {
    // lap 3 one frame long (frame 200), lap 4 from frame 201 driven 100 frames to the line
    const rows: Row[] = [
      ...driven([100, 100]),
      { lap: 3, distanceM: 0, lastLapMs: CLEAN_LAP_MS },
      ...Array.from({ length: 100 }, (_, k) => ({ lap: 4, distanceM: 10 + k * M_PER_FRAME, lastLapMs: CLEAN_LAP_MS })),
      { lap: 5, distanceM: 10, lastLapMs: CLEAN_LAP_MS },
    ];
    const { st } = runScenario(scenario(rows));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional'], [0, 4, 'provisional']]);
  });
});

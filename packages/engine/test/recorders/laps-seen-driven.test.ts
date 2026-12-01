// A lap gets a record only if the feed saw it driven over its own frames (SIMLAPS2, supervisor ruling Q1 B; contract C10,
// C24, C26, C47): a lap the feed saw from its start whose race-clock duration (its frames, start to end as the feed saw
// them) is under a share of the game's own lap time for that lap (LapData's last lap time at the rise of the lap number,
// or Session History's time when it confirms the open lap) gets no record, neither provisional nor confirmed. The
// reference is the game's time for the lap itself, never the car's or the field's earlier laps: it exists on every
// frame, also with no lap driven before. At a simulated end the game steps a car's lap number up by one (or jumps it) a
// frame or a few frames after the previous one, the lap distance standing still (the 25 Nov online race: in each of its
// 9 runs, 102 to 184 such laps of AI cars 0-8 in the run's last 1.5 to 3.3 s, 13 to 495 ms each, at most 0.52 % of the
// lap time the game reports for them; laps driven: 62 % or more). A lap the car drove over its own frames keeps its
// record, a faster or a slower one included. A lap the feed joined late (did not see from its start) is not judged by
// this rule (ruling Q2 b). The share is a recorder constant (C47, ruled at 25 %); these tests stay clear of it: a short
// lap here is at most 10 % of the game's time for it, a driven one 89 % or more.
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

/**
 * What car 0 shows on one frame: its lap number, lap distance and the lap time the game reports for its last lap;
 * `timerMs`, its lap timer (default: 0 on the first frame, the lap seen from its start, then running).
 */
type Row = { lap: number; distanceM: number; lastLapMs: number; timerMs?: number };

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
    Object.assign(car0(d), { currentLapNum: r.lap, lapDistance: r.distanceM, currentLapTimeInMs: r.timerMs ?? (d.index === 0 ? 0 : STEP_MS), lastLapTimeInMs: r.lastLapMs });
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
    // lap 2 ends at the line on frame 200; on frame 201 the lap number jumps from 3 to 7; on frame 202 it rises to 8.
    // Lap 7 begins on the jump's frame, which the feed saw: its 1 s is 1 % of the game's 100 s for it (open question:
    // is a lap a jump lands on seen from its start? the segment's short laps all are such laps).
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
  it('a lap a jump lands on mid-lap (a feed outage) and then driven to the line is judged and recorded, its start readings unknown (the jump frame is not its start)', () => {
    // lap 2 ends at the line on frame 200; frame 201 on lap 3; the feed loses frames, then lands on lap 7 at 2 500 m
    // (half a lap: 50 % of the game's time for it, above the 25 %), driven to the line; lap 8 begins there.
    const rows: Row[] = [
      ...driven([100, 100]),
      { lap: 3, distanceM: 10, lastLapMs: CLEAN_LAP_MS },
      ...Array.from({ length: 50 }, (_, k) => ({ lap: 7, distanceM: 2_500 + k * M_PER_FRAME, lastLapMs: CLEAN_LAP_MS })),
      { lap: 8, distanceM: 10, lastLapMs: CLEAN_LAP_MS },
      { lap: 8, distanceM: 60, lastLapMs: CLEAN_LAP_MS },
    ];
    const { st } = runScenario(scenario(rows));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional'], [0, 7, 'provisional']]);
    const lap7 = st.history.laps.find((l) => l.lapNumber === 7)!;
    expect(lap7.fuelAtStartKg).toEqual({ known: false, reason: 'notReceived' });
    expect(lap7.ersStoreAtStartJ).toEqual({ known: false, reason: 'notReceived' });
  });

  it('with no lap driven before it in the session: the feed joins near the end of lap 3, lap 4 completes one frame after the line', () => {
    // frame 0: lap 3 at 4 900 m, its timer running (the feed joins late); frame 1: the line, lap 4 at 0 m, seen from its
    // start; frame 2: lap 5, the distance at 0. The reference is the game's 100 s for lap 4, not an earlier lap.
    const rows: Row[] = [
      { lap: 3, distanceM: 4_900, lastLapMs: CLEAN_LAP_MS, timerMs: 98_000 },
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

describe('the reference is the game\'s own lap time for that lap, never the car\'s earlier laps', () => {
  it('a lap whose frames span 10 s while the game times it at 100 s gets no record, though the car\'s earlier laps were 30 s', () => {
    // laps 1 and 2 over 30 frames each (30 s, the game timing them so); lap 3 over 10 frames, timed by the game at 100 s
    const { st } = runScenario(scenario([...driven([30, 30, 10]), { lap: 4, distanceM: 10, lastLapMs: CLEAN_LAP_MS }]));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional']]);
  });
  it('a lap whose frames span 20 s while the game times it at 22 s is recorded, though the car\'s earlier laps were 100 s', () => {
    const { st } = runScenario(scenario([...driven([100, 100, 20]), { lap: 4, distanceM: 10, lastLapMs: 22 * STEP_MS }]));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional'], [0, 3, 'provisional']]);
  });
  it('the first lap of the session, seen from its start, is judged by the game\'s time for it alone', () => {
    // lap 1 from the line on frame 0, 5 frames; the game times it at 100 s
    const rows: Row[] = [...driven([5]), ...Array.from({ length: 3 }, () => ({ lap: 2, distanceM: 10, lastLapMs: CLEAN_LAP_MS }))];
    const { st } = runScenario(scenario(rows));
    expect(summary(st.history.laps)).toEqual([]);
  });
});

describe('a lap Session History confirms while the car is still on it (the open lap)', () => {
  it('its frames up to the confirming frame span 1 s of Session History\'s time for it: no record', () => {
    // laps 1 and 2 driven; lap 3 begins at the line on frame 200, the distance standing still; from frame 201 on Session
    // History lists laps 1 to 3 (lap 3 at 99 s), the lap number never rising
    const rows: Row[] = [...driven([100, 100]), ...Array.from({ length: 4 }, () => ({ lap: 3, distanceM: 0, lastLapMs: CLEAN_LAP_MS }))];
    const { st } = runScenario(scenario(rows, { from: 201, laps: 3 }));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional'], [0, 1, 'confirmed'], [0, 2, 'confirmed']]);
  });
  it('driven over its own frames (the final lap the game never rolls over), it is confirmed from the open lap', () => {
    // lap 3 driven 100 frames from the line on frame 200; Session History lists laps 1 to 3 on the last frame
    const rows: Row[] = [...driven([100, 100]), ...Array.from({ length: 100 }, (_, k) => ({ lap: 3, distanceM: 10 + k * M_PER_FRAME, lastLapMs: CLEAN_LAP_MS }))];
    const { st } = runScenario(scenario(rows, { from: rows.length - 1, laps: 3 }));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional'], [0, 1, 'confirmed'], [0, 2, 'confirmed'], [0, 3, 'confirmed']]);
  });
});

describe('a lap the feed joined late is not judged by this rule (ruling Q2 b)', () => {
  it('the feed joins lap 1 at 4 900 m, its timer running: the 1 s it sees of it before the line keeps the lap\'s record', () => {
    const rows: Row[] = [
      { lap: 1, distanceM: 4_900, lastLapMs: 0, timerMs: 98_000 },
      ...driven([100]).map((r) => ({ ...r, lap: 2, lastLapMs: CLEAN_LAP_MS })),
      { lap: 3, distanceM: 10, lastLapMs: CLEAN_LAP_MS },
    ];
    const { st } = runScenario(scenario(rows));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional']]);
  });
});

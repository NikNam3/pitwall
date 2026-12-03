// A lap gets a record only if the feed saw it driven (CHECKSPEED, supervisor ruling 2026-11-29; contract C10, C13, C24,
// C26, C27, C33): the car's lap number rose by one at a crossing of the line the feed observed. A lap number that jumps
// by more than one in one frame (the game simulating the rest of a session: every other car set to its final lap in
// one packet) records none of the laps it skips, nor the lap the car was on (a lap never completed, as `completed:
// false`), and Session History's entries for laps never seen driven confirm nothing, the open lap after the jump
// included. Laps seen driven before the jump keep their records; a flashback stays as it was.
import { describe, expect, it } from 'vitest';
import { SessionRunner, type Frame } from '../../src/index.ts';
import { ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { initFor, runScenario } from '../support/run.ts';
import { after, runAll, shown, STEP } from '../support/runner.ts';

const car0 = (d: FrameDraft) => d.lapData.lapData[0]!;
const entry = (lapTimeInMs: number) => ({
  lapTimeInMs, sector1TimeMs: 30_000, sector2TimeMs: 30_000, sector3TimeMs: lapTimeInMs - 60_000, lapValidBitFlags: 0b1111,
});
/** Session History of car 0 holding laps 1 to `numLaps`, each with a time. */
const history = (numLaps: number) => ({ carIdx: 0, numLaps, lapHistoryData: Array.from({ length: numLaps }, (_, i) => entry(90_000 + i)) });
type Lap = { carId: number; lapNumber: number; status: string };
const summary = (laps: readonly Lap[]) => laps.map((l) => [l.carId, l.lapNumber, l.status]);

/**
 * Car 0 on lap 1 for two frames, then its lap number jumps to `1 + k` on frame 2; `crossing`: the lap distance falls at
 * the jump (the line crossed), else it keeps rising. Session History lists every lap up to the new one from frame 3 on.
 */
const jumpOf = (k: number, crossing: boolean) => new ScenarioBuilder({ cars: 1 }).frames(5, (d) => {
  const jumped = d.index >= 2;
  Object.assign(car0(d), {
    currentLapNum: jumped ? 1 + k : 1,
    lapDistance: jumped ? (crossing ? 10 : 4_900 + d.index) : 4_800 + d.index,
    lastLapTimeInMs: jumped ? 89_000 : 0,
  });
  if (d.index >= 3) d.add('sessionHistory', history(1 + k));
});

describe('a lap-number jump of more than one', () => {
  it.each([
    [2, true], [2, false], [3, true], [5, true], [34, true],
  ])('a jump of %i laps (line crossed: %s) records none of them, and Session History confirms none', (k, crossing) => {
    const { st } = runScenario(jumpOf(k, crossing));
    expect(summary(st.history.laps)).toEqual([]);
  });
  it('the jump changes no lap list on its frame or the Session History frames after it', () => {
    const { results } = runScenario(jumpOf(3, true));
    expect(results.map((r) => r.changed.has('laps'))).toEqual([false, false, false, false, false]);
  });
  it('a lap number rising by one at a crossing still records the lap, and Session History confirms it', () => {
    // a frame every 45 s: lap 1 spans 90 s on the race clock
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: 45_000 }).frames(5, (d) => {
      Object.assign(car0(d), { currentLapNum: d.index >= 2 ? 2 : 1, lapDistance: d.index >= 2 ? 10 : 4_800 + d.index, lastLapTimeInMs: d.index >= 2 ? 90_000 : 0 });
      // lap 2 is the partial current lap (time 0)
      if (d.index >= 3) d.add('sessionHistory', { carIdx: 0, numLaps: 2, lapHistoryData: [entry(90_000), { lapValidBitFlags: 0b1111 }] });
    }));
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 1, 'confirmed']]);
  });

  /**
   * Car 0 completes lap 1 at frame 2 (rise by one, at the line), drives lap 2, and jumps from 2 to 6 at frame 5;
   * Session History lists laps 1 to 6 from frame 6 on (the simulated laps with their times), and SEND ends the session.
   * A frame every 45 s: lap 1 spans 90 s on the race clock.
   */
  const lapThenJump = () => new ScenarioBuilder({ cars: 1, stepMs: 45_000 }).frames(8, (d) => {
    const lapNum = d.index < 2 ? 1 : d.index < 5 ? 2 : 6;
    const atLine = d.index === 2 || d.index === 5;
    Object.assign(car0(d), { currentLapNum: lapNum, lapDistance: atLine ? 10 : 100 * (d.index + 1), lastLapTimeInMs: lapNum === 1 ? 0 : 90_000 });
    if (d.index >= 6) d.add('sessionHistory', history(6));
  }).event({ code: 'SEND' }).frames(1, (d) => {
    Object.assign(car0(d), { currentLapNum: 6, lapDistance: 900, lastLapTimeInMs: 90_000 });
    d.add('sessionHistory', history(6));
  });

  it('the lap seen driven before the jump keeps its provisional and confirmed records; the laps the jump skipped, the lap it interrupted and the open lap after it get none', () => {
    const { st } = runScenario(lapThenJump());
    expect(summary(st.history.laps)).toEqual([[0, 1, 'provisional'], [0, 1, 'confirmed']]);
  });
  it('the confirmed lap seen driven names its provisional (C25); nothing else names a lap', () => {
    const { st } = runScenario(lapThenJump());
    expect(st.history.laps.map((l) => l.supersedes)).toEqual([undefined, { list: 'laps', index: 0 }]);
  });
  it('the session end after a jump (SEND, the final Session History) confirms no lap of the jump', () => {
    const { st } = runScenario(lapThenJump());
    expect(st.history.laps.filter((l) => l.lapNumber >= 2)).toEqual([]);
  });
});

describe('a flashback around a lap-number jump (C27, C33)', () => {
  /** Car 0 drives 40 m a frame on a 4000 m track; `lapAt(i)` is its lap number on frame i, a new lap starting at the line. */
  const timeline = (frames: number, lapAt: (i: number) => number): Frame[] => {
    const b = new ScenarioBuilder({ cars: 2, stepMs: STEP }).session({ trackLength: 4000 });
    let start = 0;
    for (let i = 0; i < frames; i++) {
      if (i > 0 && lapAt(i) !== lapAt(i - 1)) start = i;
      const lapStart = start;
      b.frame((d) => {
        Object.assign(car0(d), { currentLapNum: lapAt(i), lapDistance: (i - lapStart) * 40 + 10, totalDistance: i * 40 + 10, lastLapTimeInMs: lapAt(i) === 1 ? 0 : 100 * STEP });
      });
    }
    return b.build();
  };
  const sameAs = (frames: Frame[]) => {
    const reference = new SessionRunner(initFor(frames));
    runAll(reference, frames);
    return shown(reference.state);
  };
  const normal = (i: number) => (i < 100 ? 1 : i < 330 ? 2 : 3);
  const jumping = (i: number) => (i < 100 ? 1 : i < 250 ? 2 : 5);

  it('a flashback from after a jump to before it: the jump never happened; the projection equals a run without it', () => {
    const original = timeline(300, jumping);
    const fork = timeline(400, normal);
    const a = new SessionRunner(initFor(original));
    runAll(a, original);
    runAll(a, after(fork, 201, 300));
    expect(shown(a.state)).toEqual(sameAs(fork));
    expect(summary(a.state.history.laps)).toEqual([[0, 1, 'provisional'], [0, 2, 'provisional']]);
  });
  it('a flashback whose new timeline jumps: the jump records nothing there either; the projection equals a run of the new timeline alone', () => {
    const original = timeline(300, normal);
    const fork = timeline(400, (i) => (i < 100 ? 1 : i < 260 ? 2 : 5));
    const a = new SessionRunner(initFor(original));
    runAll(a, original);
    runAll(a, after(fork, 201, 300));
    expect(shown(a.state)).toEqual(sameAs(fork));
    expect(summary(a.state.history.laps)).toEqual([[0, 1, 'provisional']]);
  });
});

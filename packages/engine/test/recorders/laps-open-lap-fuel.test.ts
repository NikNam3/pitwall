// The fuel of a lap whose end the feed never saw (contract C3, C8, C10, C24, C26; MEASUREQ): a lap Session History
// confirms while the car is still on it in LapData (the lap number never rose and no crossing of the line ended it, the
// open-lap path of `unconfirmedLap`) has no observed fuel at its end. The fuel the car holds on the frame Session History
// arrives is not the lap's: on real data that frame came after a race restart and the session's end, 14 s into a lap of
// 111 s (2026-11-10 23:17 recording, session 13574246541524776021, car 15: fuel 42.80 → 42.60 kg, the one counted lap of
// that session's `fuel.base` statistic). Missing data is `unknown(reason)`, never a number of another frame (C3): its fuel
// at end is `unknown('notReceived')`; its fuel at start is what the cursor saw at the lap's start. A lap that ended at a
// crossing keeps both readings.
import { describe, expect, it } from 'vitest';
import { known, unknown } from '@pitwall/domain';
import { ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { runScenario } from '../support/run.ts';

const car0 = (d: FrameDraft) => d.lapData.lapData[0]!;
const entry = (lapTimeInMs: number, s1: number, s2: number, s3: number) => ({
  lapTimeInMs, sector1TimeMs: s1, sector2TimeMs: s2, sector3TimeMs: s3, lapValidBitFlags: 0b1111,
});
/** Fuel per frame: lap 1 on frames 0–1 (50 → 49.2), lap 2 begins on frame 2 (48.5) and is still open on frame 4 (46.9). */
const FUEL = [50, 49.2, 48.5, 47.2, 46.9] as const;

// Lap 2 never rolls over (the game keeps currentLapNum at 2); Session History lists it on frame 4, the car still on it.
// A frame every 45 s: lap 1 spans 90 s on the race clock, lap 2 90 s up to the frame Session History confirms it.
const openLapConfirmed = () => new ScenarioBuilder({ cars: 1, stepMs: 45_000 }).frames(5, (d) => {
  d.status.carStatusData[0]!.fuelInTank = FUEL[d.index]!;
  Object.assign(car0(d), { currentLapNum: d.index < 2 ? 1 : 2, lastLapTimeInMs: d.index < 2 ? 0 : 90_000 });
  if (d.index === 4) d.add('sessionHistory', { carIdx: 0, numLaps: 2, lapHistoryData: [entry(90_000, 30_000, 31_000, 29_000), entry(111_000, 37_000, 37_000, 37_000)] });
});

describe('laps: the fuel of a lap whose end the feed never saw', () => {
  it('the scenario: lap 2 is confirmed from the open lap, with no provisional (unconfirmedLap\'s open-lap path)', () => {
    const { st } = runScenario(openLapConfirmed());
    expect(st.history.laps.map((l) => [l.lapNumber, l.status, l.supersedes])).toEqual([
      [1, 'provisional', undefined], [1, 'confirmed', { list: 'laps', index: 0 }], [2, 'confirmed', undefined]]);
  });
  it('its fuel at end is unknown (notReceived): the fuel on the Session History frame is not the lap\'s end (C3)', () => {
    const lap2 = runScenario(openLapConfirmed()).st.history.laps[2]!;
    expect(lap2.fuelAtEndKg).toEqual(unknown('notReceived'));
  });
  it('its fuel at start stays what the lap\'s first frame held', () => {
    const { st, frames } = runScenario(openLapConfirmed());
    expect(st.history.laps[2]!.fuelAtStartKg).toEqual(known(48.5, frames[2]!.sessionTime));
  });
  it('a lap that ended at the rise of the lap number keeps its fuel at both ends, provisional and confirmed', () => {
    const { st, frames } = runScenario(openLapConfirmed());
    const lap1 = st.history.laps.filter((l) => l.lapNumber === 1).map((l) => [l.status, l.fuelAtStartKg, l.fuelAtEndKg]);
    expect(lap1).toEqual([
      ['provisional', known(50, frames[0]!.sessionTime), known(48.5, frames[2]!.sessionTime)],
      ['confirmed', known(50, frames[0]!.sessionTime), known(48.5, frames[2]!.sessionTime)]]);
  });
});

// Laps LapData never completed: the final lap the game never rolls over, confirmed from Session History (contract C10,
// C25, C26). The final lap's Session History arrives with the session's end (SEND, the postSession span): a confirmation
// of a lap driven before is still recorded then (ruling 4 of migration Task 17 stops only new laps). Laps a lap-number
// jump skipped get no record (CHECKSPEED ruling 2026-11-29): laps-lap-jump.test.ts. Ported from
// test/history/laps-unrecorded.test.ts.
import { describe, expect, it } from 'vitest';
import { ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { runScenario } from '../support/run.ts';

const car0 = (d: FrameDraft) => d.lapData.lapData[0]!;
/** A frame every 45 s: a lap of one or two frames spans 45 or 90 s on the race clock, about the lap time the game reports. */
const FRAME_MS = 45_000;
const entry = (lapTimeInMs: number, s1: number, s2: number, s3: number) => ({
  lapTimeInMs, sector1TimeMs: s1, sector2TimeMs: s2, sector3TimeMs: s3, lapValidBitFlags: 0b1111,
});

describe('laps that LapData did not record', () => {
  // Lap 2 is the last lap: the game keeps currentLapNum at 2 after the flag, so lap 2 never rolls over.
  const finalLap = () => new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(4, (d) => {
    Object.assign(car0(d), { currentLapNum: d.index === 0 ? 1 : 2, lastLapTimeInMs: d.index === 0 ? 0 : 90_000 });
    if (d.index >= 2) Object.assign(car0(d), { sector1TimeMs: 30_100, sector2TimeMs: 31_200 });
    if (d.index === 3) d.add('sessionHistory', { carIdx: 0, numLaps: 2, lapHistoryData: [entry(90_000, 30_000, 31_000, 29_000), entry(91_000, 30_100, 31_200, 29_700)] });
  }).event({ code: 'SEND' });

  it('confirms a final lap the game never rolled over, from the history entry', () => {
    const { st } = runScenario(finalLap());
    expect(st.history.laps.map((l) => [l.lapNumber, l.status, l.lapTimeMs])).toEqual([[1, 'provisional', 90_000], [1, 'confirmed', 90_000], [2, 'confirmed', 91_000]]);
    expect(st.history.laps[2]).toMatchObject({ sectorTimesMs: [30_100, 31_200, 29_700], valid: { lap: true, sectors: [true, true, true] } });
  });
  it('a lap confirmed from the open lap (no provisional in the log) names no lap it supersedes; the one with a provisional names it (C25)', () => {
    const { st } = runScenario(finalLap());
    expect(st.history.laps.map((l) => [l.lapNumber, l.status, l.supersedes])).toEqual([[1, 'provisional', undefined], [1, 'confirmed', { list: 'laps', index: 0 }], [2, 'confirmed', undefined]]);
    expect(st.history.laps[2]).not.toHaveProperty('supersedes');
  });
  it('ends the last stint on the final lap', () => {
    expect(runScenario(finalLap()).st.history.stints).toMatchObject([{ firstLap: 1, lastLap: 2 }]);
  });
  it('reports no sector corrections when the provisional sectors were missing', () => {
    const { results } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(3, (d) => {
      Object.assign(car0(d), { currentLapNum: d.index === 0 ? 1 : 2, lastLapTimeInMs: 80_000 });
      if (d.index === 2) d.add('sessionHistory', { carIdx: 0, numLaps: 1, lapHistoryData: [entry(80_000, 26_000, 27_000, 27_000)] });
    }));
    expect(results[2]!.corrections).toEqual([]);
  });
});

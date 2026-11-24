// The weather recorder (contract C8, C10, C11, C12, C26, C27, C29; race model Plan 2 Task W1, review C4): a step-3
// recorder that appends a `WeatherRecord` (the current weather, the track's and the air's temperature, as the live
// state holds them from the Session packet) to the `weather` list at the first frame with the weather known, at every
// frame one of its three fields changes, and at the first frame after a formation span closes: C29 hides a record
// described inside the formation span, so without that record a race whose weather never changes would show none.
// A frame that changes nothing appends nothing. Its change tag is `weather` (C40). The weather is session-wide: realism
// hides none of it (C8). A flashback voids the records after its target through the runner's void fact (C27).
// Real data: `race-singapore-wet-start` (a wet race's grid, formation lap and start; the track temperature changes in
// it), checked against the live state frame by frame, never against the recording's own facts (C84).
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { feedId, type FeedId } from '@pitwall/domain';
import type { Packet, SessionPacket } from '@pitwall/protocol';
import { SessionRunner, SessionTracker, type EngineState, type Frame, type StepResult } from '../../src/index.ts';
import { RECORDERS } from '../../src/step/step.ts';
import { segmentPackets } from '../../../../test-support/segments.ts';
import { ScenarioBuilder } from '../builders/index.ts';
import type { DeepPartial } from '../builders/packet.ts';
import { beats, LGOT, script, status, stlg } from '../situations/script.ts';
import { inOrder } from '../support/module-order.ts';
import { initFor } from '../support/run.ts';
import { after, drive, runAll, STEP } from '../support/runner.ts';

/** The Session packet's weather codes (0 clear, 1 light cloud, 2 overcast, 3 light rain, 4 heavy rain, 5 storm). */
const LIGHT_RAIN = 3;
const OVERCAST = 2;
/** The builder's default Session packet: clear, track 30 °C, air 22 °C. */
const DEFAULT = { weather: 'clear', trackTempC: 30, airTempC: 22 } as const;

type Triple = { weather: string; trackTempC: number; airTempC: number };
/** A record's three values, each known (the weather is session-wide, so never `unknown('realism')`). */
const valuesOf = (r: { weather: unknown; trackTempC: unknown; airTempC: unknown }): Triple => {
  const value = (k: unknown) => {
    expect(k).toMatchObject({ known: true });
    return (k as { value: never }).value;
  };
  return { weather: value(r.weather), trackTempC: value(r.trackTempC), airTempC: value(r.airTempC) };
};

/**
 * A 2-car session on a 4000 m track (car 0 drives, a lap starting at each index of `lapStarts`), one frame per `STEP`;
 * frame index i is frame number i + 1 (C26). `changes[i]`: Session packet fields sent with frame i (the builder's Session
 * packet is the default's plus these, so each change names every field that differs from the default).
 */
const session = (frames: number, changes: Readonly<Record<number, DeepPartial<SessionPacket>>> = {}, lapStarts: number[] = [100]): Frame[] => {
  const b = new ScenarioBuilder({ cars: 2, stepMs: STEP }).session({ trackLength: 4000 });
  for (let i = 0; i < frames; i++) {
    const change = changes[i];
    if (change) b.session({ trackLength: 4000, ...change });
    b.frame(drive(lapStarts));
  }
  return b.build();
};

/** Runs `frames` through a `SessionRunner`; `realism` as the session's setting. */
const runWith = (frames: Frame[], realism = false) => {
  const runner = new SessionRunner({ ...initFor(frames), realism });
  return { runner, results: runCapturing(runner, frames) };
};
/** A result's change tags with the frame number as it was when the result arrived (`StepResult.state` is the runner's live state). */
type Captured = { changed: ReadonlySet<string>; frameNumber: number };
const runCapturing = (runner: SessionRunner, frames: Frame[]): Captured[] => {
  const out: Captured[] = [];
  for (const f of frames) runner.apply(f, (r: StepResult) => out.push({ changed: new Set(r.changed), frameNumber: r.state.frameNumber }));
  return out;
};
/** The frame numbers of the applied frames whose step changed `weather`. */
const changedOn = (results: readonly Captured[]) => results.flatMap((r) => (r.changed.has('weather') ? [r.frameNumber] : []));

describe('the weather recorder (W1)', () => {
  it('is a registered step-3 recorder with the id `weather` (C10)', () => {
    expect(RECORDERS.map((r) => r.id)).toContain('weather');
  });

  it('one record at the first known weather: the first frame, on the race clock, the live state’s three values', () => {
    const frames = session(20);
    const { runner, results } = runWith(frames);
    expect(runner.state.log.weather).toHaveLength(1);
    const [record] = runner.state.log.weather;
    expect(record).toMatchObject({ frame: 1, at: frames[0]!.sessionTime });
    expect(valuesOf(record!)).toEqual(DEFAULT);
    expect(runner.state.history.weather).toEqual(runner.state.log.weather);
    expect(changedOn(results)).toEqual([1]);
  });

  it('a change of the current weather appends one record, an unchanged frame none', () => {
    // frame 6: light rain; frame 9: the same Session packet again (nothing changes); frame 13: overcast
    const frames = session(20, { 5: { weather: LIGHT_RAIN }, 8: { weather: LIGHT_RAIN }, 12: { weather: OVERCAST } });
    const { runner, results } = runWith(frames);
    expect(runner.state.log.weather.map((r) => r.frame)).toEqual([1, 6, 13]);
    expect(runner.state.log.weather.map(valuesOf)).toEqual([DEFAULT, { ...DEFAULT, weather: 'lightRain' }, { ...DEFAULT, weather: 'overcast' }]);
    expect(runner.state.log.weather[1]!.at).toBe(frames[5]!.sessionTime);
    expect(changedOn(results)).toEqual([1, 6, 13]);
  });

  it('a change of the track or the air temperature appends one record each', () => {
    const frames = session(20, { 4: { trackTemperature: 31 }, 7: { trackTemperature: 31, airTemperature: 21 }, 10: { trackTemperature: 31, airTemperature: 21 } });
    const { runner } = runWith(frames);
    expect(runner.state.log.weather.map((r) => r.frame)).toEqual([1, 5, 8]);
    expect(runner.state.log.weather.map(valuesOf)).toEqual([DEFAULT, { ...DEFAULT, trackTempC: 31 }, { ...DEFAULT, trackTempC: 31, airTempC: 21 }]);
  });

  it('realism hides none of it: the weather is session-wide (C8)', () => {
    const frames = session(20, { 5: { weather: LIGHT_RAIN } });
    const plain = runWith(frames).runner.state.log.weather;
    const realism = runWith(frames, true).runner.state.log.weather;
    expect(realism).toEqual(plain);
    expect(realism.map(valuesOf)).toHaveLength(2);
  });

  it('a flashback voids the records after its target (C27): the projection equals a run without the undone frames', () => {
    // the original timeline turns to light rain at frame 151; it is flashed back to frame 101, and the fork's track
    // temperature changes at frame 201 instead
    const original = session(300, { 150: { weather: LIGHT_RAIN } }, [100, 250]);
    const fork = session(400, { 200: { trackTemperature: 25 } }, [100, 330]);
    const { runner } = runWith(original);
    expect(runner.state.history.weather.map((r) => r.frame)).toEqual([1, 151]);
    runAll(runner, after(fork, 101, 300));
    // nothing is removed: the undone record stays in the log, a void covers it, the fork's change is appended after it
    expect(runner.state.log.weather.map((r) => r.frame)).toEqual([1, 151, 201]);
    expect(runner.state.log.voids.map((v) => v.ranges['weather'])).toEqual([[1, 2]]);
    expect(runner.state.history.weather.map(valuesOf)).toEqual([DEFAULT, { ...DEFAULT, trackTempC: 25 }]);
    expect(runner.state.history).toEqual(runWith(fork).runner.state.history);
  });
});

const runScripted = (frames: Frame[]) => {
  const runner = new SessionRunner(initFor(frames));
  return { runner, results: runCapturing(runner, frames) };
};

describe('the weather recorder and the formation lap (C29; review C4)', () => {
  /**
   * A race whose formation lap runs from the first frame: the first start light (beat 65, frame 66) closes the formation
   * span, lights out at beat 100; the clock holds at 0 from beat 60 on. `change`: Session fields from that beat on.
   */
  const formationRace = (change?: { at: number; fields: DeepPartial<SessionPacket> }) =>
    runScripted(
      script(
        beats(120, (k) => ({
          at: k < 60 ? k * STEP : 0,
          ...(k === 0 && { session: status(3) }),
          ...(k === 70 && { session: status(0) }),
          ...(change && k === change.at && { session: change.fields }),
          events: [...(k === 65 ? [stlg(1)] : []), ...(k === 100 ? [LGOT] : [])],
        })),
      ),
    );
  /** The frame the formation span closed on: the first frame after it. */
  const formationEnd = (runner: SessionRunner): number => {
    const formation = runner.state.history.spans['session-phase-race']?.find((s) => s.kind === 'formation');
    expect(formation?.endFrame).toBeDefined();
    return formation!.endFrame!;
  };

  it('a race whose weather never changes has one visible record, at the first frame after formation', () => {
    const { runner, results } = formationRace();
    const end = formationEnd(runner);
    expect(end).toBe(66);
    // the record of the first frame lies in the formation span: the log keeps it, the projection hides it (C29)
    expect(runner.state.log.weather.map((r) => r.frame)).toEqual([1, end]);
    expect(runner.state.history.weather.map((r) => r.frame)).toEqual([end]);
    expect(runner.state.history.weather.map(valuesOf)).toEqual([DEFAULT]);
    expect(changedOn(results)).toEqual([1, end]);
  });

  it('a change during the formation lap is hidden; the record after formation holds the weather then current', () => {
    const { runner } = formationRace({ at: 30, fields: { weather: LIGHT_RAIN } });
    const end = formationEnd(runner);
    expect(runner.state.log.weather.map((r) => r.frame)).toEqual([1, 31, end]);
    expect(runner.state.history.weather.map((r) => r.frame)).toEqual([end]);
    expect(runner.state.history.weather.map(valuesOf)).toEqual([{ ...DEFAULT, weather: 'lightRain' }]);
  });

  it('a change on the frame formation closes on appends one record, not two', () => {
    const { runner } = formationRace({ at: 65, fields: { weather: LIGHT_RAIN } });
    const end = formationEnd(runner);
    expect(end).toBe(66);
    expect(runner.state.log.weather.map((r) => r.frame)).toEqual([1, end]);
    expect(runner.state.history.weather.map(valuesOf)).toEqual([{ ...DEFAULT, weather: 'lightRain' }]);
  });
});

describe('race-singapore-wet-start: a wet race’s grid, formation lap and start', () => {
  const SEGMENT = 'race-singapore-wet-start';
  let packets: Array<{ packet: Packet; receivedAtMs: number }>;
  beforeAll(async () => {
    packets = await segmentPackets(`${SEGMENT}.pwrec.gz`);
  });

  /** The segment's frames of its first session, assembled afresh for every run. */
  const framesOf = (): Frame[] => {
    const tracker = new SessionTracker({ feedId: feedId(SEGMENT) });
    const events = packets.flatMap(({ packet, receivedAtMs }) => tracker.push(packet, receivedAtMs));
    const frames = [...events, ...tracker.end()].flatMap((e) => (e.type === 'frame' ? [e.frame] : []));
    const first = frames.findIndex((f) => f.session !== undefined);
    return frames.slice(first).filter((f) => f.sessionUid === frames[first]!.sessionUid);
  };
  /** A step's output with its tag set sorted (the set's order is the order the modules ran in). */
  const outputOf = ({ state: _state, changed, ...rest }: StepResult) => ({ ...rest, changed: [...changed].sort() });
  /** The segment through a `SessionRunner`: its state, every applied frame's output and the live weather per frame number. */
  const runSegment = () => {
    const frames = framesOf();
    const runner = new SessionRunner({ feedId: SEGMENT as FeedId, sessionUid: frames[0]!.sessionUid, session: frames[0]!.session! });
    const outputs: Array<ReturnType<typeof outputOf>> = [];
    const live = new Map<number, Triple>();
    const keep = (result: StepResult) => {
      outputs.push(outputOf(result));
      const { weather, trackTempC, airTempC } = result.state.session;
      live.set(result.state.frameNumber, { weather, trackTempC, airTempC });
    };
    for (const f of frames) runner.apply(f, keep);
    runner.end(keep);
    return { state: runner.state as EngineState, outputs, live };
  };

  it('records exactly at the first frame, at each change of the live weather and at the first frame after formation', () => {
    const { state, live } = runSegment();
    const byFrame = [...live.entries()].sort(([a], [b]) => a - b);
    const same = (a: Triple, b: Triple) => a.weather === b.weather && a.trackTempC === b.trackTempC && a.airTempC === b.airTempC;
    const changes = byFrame.filter(([, t], i) => i === 0 || !same(t, byFrame[i - 1]![1])).map(([n]) => n);
    // the segment's premise: the live weather changes in it, and a formation span closes in it
    expect(changes.length).toBeGreaterThan(1);
    const formationEnds = (state.history.spans['session-phase-race'] ?? []).filter((s) => s.kind === 'formation' && s.endFrame !== undefined).map((s) => s.endFrame!);
    expect(formationEnds.length).toBeGreaterThan(0);

    const expected = [...new Set([...changes, ...formationEnds])].sort((a, b) => a - b);
    expect(state.log.weather.map((r) => r.frame)).toEqual(expected);
    for (const record of state.log.weather) expect(valuesOf(record)).toEqual(live.get(record.frame));
    // after formation the weather is visible (C29)
    for (const end of formationEnds) expect(state.history.weather.map((r) => r.frame)).toContain(end);
  });

  it('recorders in shuffled order give identical state and step outputs (C11)', () => {
    const expected = runSegment();
    expect(expected.state.history.weather.length).toBeGreaterThan(0);
    const permutation = fc.shuffledSubarray([...RECORDERS], { minLength: RECORDERS.length, maxLength: RECORDERS.length });
    fc.assert(
      fc.property(permutation, (recorders) => {
        const shuffled = inOrder(RECORDERS, recorders, runSegment);
        expect(shuffled.state).toEqual(expected.state);
        expect(shuffled.outputs).toEqual(expected.outputs);
      }),
      { numRuns: 10 },
    );
  });
});

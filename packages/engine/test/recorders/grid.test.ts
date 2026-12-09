// The grid recorder (contract C10, C11, C26, C27, C29, C33, C40; race model run5 revision §2.1, R82): a step-3
// recorder appending one `GridRecord` per car of a race to `grid` at lights out, the frame the race's `racing` span
// opens on from the start lights that followed the grid or the formation lap (`race-start.ts`'s `raceStartStep`; a red
// flag's standing restart is no race start), each holding the car's grid slot from the live state (`gridPosition`,
// counted from 1; step 1's value, C6, C8). A pit-lane starter is recorded with its slot like every car: a reader tells
// it by its `car-location` span at that frame (R82), so the record holds the slot only. The records describe the frame
// racing opens on (C26), which lies after the formation span, so C29 hides none of them. Its change tag is `grid` (C40).
// Scripted races (`../situations/script.ts`) and a real segment (`race-singapore-wet-start`: a wet race's grid,
// formation lap and start), checked against the live state frame by frame, never against the recording's own facts
// (C84).
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { feedId, type FeedId } from '@pitwall/domain';
import type { Packet } from '@pitwall/protocol';
import { SessionRunner, SessionTracker, situationOf, type EngineState, type Frame, type StepResult } from '../../src/index.ts';
import { CAR_STATUS, carsInSessionOf } from '../../src/situations/car-status/in-session.ts';
import { RECORDERS } from '../../src/step/step.ts';
import { segmentPackets } from '../../../../test-support/segments.ts';
import { ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { beats, gridStart, lap, LGOT, LIGHTS_OUT, RDFL, run, script, status, STEP, stlg, type Beat } from '../situations/script.ts';
import { inOrder } from '../support/module-order.ts';
import { after } from '../support/runner.ts';

const RACE_PHASE = 'session-phase-race';

/** Three cars; the game's grid positions (from 0) of cars 0, 1, 2: car 1 on pole, car 2 second, car 0 third. */
const GAME_GRID = [2, 0, 1] as const;
/** The slots the records hold (from 1, pole is 1). */
const SLOTS = GAME_GRID.map((g) => g + 1);

/** Every car's LapData grid position (the game's, from 0) on every frame; `pitLane`: cars in the pit lane on the grid. */
const gridCars = (pitLane: readonly number[] = []) => (d: FrameDraft) => {
  GAME_GRID.forEach((g, car) => lap(d, car, { gridPosition: g, ...(pitLane.includes(car) && { pitStatus: 1 }) }));
};

/** `beats` with every car's grid position set on every beat (the beat's own cars callback after it). */
const withGrid = (bs: readonly Beat[], pitLane: readonly number[] = []): Beat[] =>
  bs.map((b) => ({
    ...b,
    cars: (d: FrameDraft) => {
      gridCars(pitLane)(d);
      b.cars?.(d);
    },
  }));

/** A race without a formation lap: the grid, five lights, lights out at frame index `LIGHTS_OUT`; `n` race frames. */
const gridRace = (n: number, at: Record<number, Beat> = {}, pitLane: readonly number[] = []): Frame[] =>
  script(withGrid(gridStart(n, (k) => at[k] ?? {}), pitLane), { cars: 3 });

/** The records sorted by car (their order in the list is the recorder's own). */
const byCar = <T extends { carId: number }>(records: readonly T[]): T[] => [...records].sort((a, b) => a.carId - b.carId);

/** The frames whose step changed `grid` (frame numbers: index + 1, C26). */
const changedOn = (results: readonly StepResult[]): number[] => results.flatMap((r, i) => (r.changed.has('grid') ? [i + 1] : []));

/** The race's racing spans (closed and open), in order. */
const racingSpans = (runner: SessionRunner) =>
  [...(runner.state.history.spans[RACE_PHASE] ?? []), ...(situationOf(runner.state).byMachine[RACE_PHASE] ?? [])].filter((s) => s.kind === 'racing');

describe('the grid recorder (R82)', () => {
  it('is a registered step-3 recorder with the id `grid` (C10)', () => {
    expect(RECORDERS.map((r) => r.id)).toContain('grid');
  });

  it('at lights out: one record per car, its grid slot from 1 (the live state’s gridPosition), describing the frame racing opens on (C26)', () => {
    const { runner } = run(gridRace(40));
    const [racing] = racingSpans(runner);
    expect(racing?.startFrame).toBe(LIGHTS_OUT + 1);
    const records = byCar(runner.state.log.grid);
    expect(records.map((r) => r.carId)).toEqual([0, 1, 2]);
    expect(records.map((r) => r.slot)).toEqual(SLOTS);
    for (const r of records) {
      expect(r.frame, `car ${r.carId}`).toBe(racing!.startFrame);
      expect(r.at, `car ${r.carId}`).toBe(racing!.start);
    }
    // visible: no formation span hides it (C29)
    expect(byCar(runner.state.history.grid)).toEqual(records);
  });

  it('the slot is the live state’s on the lights-out frame: every record’s slot equals its car’s gridPosition there', () => {
    const frames = gridRace(10);
    const runner = new SessionRunner({ feedId: feedId('grid'), sessionUid: frames[0]!.sessionUid, session: frames[0]!.session! });
    const live = new Map<number, number[]>();
    for (const f of frames) runner.apply(f, (r) => live.set(r.state.frameNumber, r.state.cars.map((c) => c.timing.gridPosition)));
    for (const r of runner.state.log.grid) expect(r.slot, `car ${r.carId}`).toBe(live.get(r.frame)?.[r.carId]);
  });

  it('appends nothing before lights out and nothing after it: the change tag `grid` on the lights-out frame only (C40)', () => {
    const frames = gridRace(40);
    const runner = new SessionRunner({ feedId: feedId('grid'), sessionUid: frames[0]!.sessionUid, session: frames[0]!.session! });
    const results: StepResult[] = [];
    const lengths: number[] = [];
    for (const f of frames)
      runner.apply(f, (r) => {
        results.push(r);
        lengths.push(r.state.frameNumber);
      });
    expect(lengths).toEqual(frames.map((_, i) => i + 1));
    expect(changedOn(results)).toEqual([LIGHTS_OUT + 1]);
    expect(runner.state.log.grid).toHaveLength(3);
  });

  it('a pit-lane starter is recorded with its slot like every car: the record holds the slot only (the reader tells it by its car-location span)', () => {
    const { runner } = run(gridRace(20, {}, [0]));
    const spans: Array<{ carId?: number; kind: string; startFrame: number; endFrame?: number }> = [
      ...(runner.state.history.spans['car-location'] ?? []),
      ...(situationOf(runner.state).byMachine['car-location'] ?? []),
    ];
    const location = spans.filter((s) => s.carId === 0 && s.startFrame <= LIGHTS_OUT + 1 && (s.endFrame === undefined || LIGHTS_OUT + 1 < s.endFrame));
    // the premise: car 0 is in the pit lane at lights out
    expect(location.map((s) => s.kind)).toEqual(['pitLane']);
    const records = byCar(runner.state.log.grid);
    expect(records.map((r) => r.slot)).toEqual(SLOTS);
    expect(Object.keys(records[0]!).sort()).toEqual(['at', 'carId', 'frame', 'slot']);
  });

  it('a red flag’s standing restart is no race start: the start lights after the suspension append nothing', () => {
    const { runner } = run(
      gridRace(250, {
        50: { events: [RDFL] },
        ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [90 + 10 * n, { events: [stlg(n)] }])),
        160: { events: [LGOT] },
      }),
    );
    // the premise: racing opened twice, at lights out and at the restart
    expect(racingSpans(runner).map((s) => s.startFrame)).toEqual([LIGHTS_OUT + 1, LIGHTS_OUT + 1 + 160 + 1]);
    expect(runner.state.log.grid.map((r) => r.frame)).toEqual([LIGHTS_OUT + 1, LIGHTS_OUT + 1, LIGHTS_OUT + 1]);
  });

  it('a practice and a qualifying record nothing', () => {
    for (const sessionType of [1, 5]) {
      const frames = new ScenarioBuilder({ cars: 3, stepMs: STEP }).session({ sessionType, weekendStructure: [sessionType], numSessionsInWeekend: 1, trackLength: 4000 }).frames(120, gridCars()).event(LGOT).build();
      const { runner } = run(frames);
      expect(runner.state.log.grid, `session type ${sessionType}`).toEqual([]);
    }
  });

  it('after a formation lap: the records describe the frame racing opens on, after the formation span, so the projection shows them (C29)', () => {
    // the formation lap runs from the first frame; the first start light (beat 65) closes the formation span; lights out at beat 100
    const frames = script(
      withGrid(
        beats(140, (k) => ({
          at: k < 60 ? k * STEP : 0,
          ...(k === 0 && { session: status(3) }),
          ...(k === 70 && { session: status(0) }),
          events: [...(k === 65 ? [stlg(1)] : []), ...(k === 100 ? [LGOT] : [])],
        })),
      ),
      { cars: 3 },
    );
    const { runner } = run(frames);
    const formation = runner.state.history.spans[RACE_PHASE]?.find((s) => s.kind === 'formation');
    const [racing] = racingSpans(runner);
    expect(formation?.endFrame).toBeDefined();
    expect(racing?.startFrame).toBe(101);
    expect(racing!.startFrame).toBeGreaterThanOrEqual(formation!.endFrame!);
    expect(byCar(runner.state.log.grid).map((r) => [r.carId, r.slot, r.frame])).toEqual([[0, SLOTS[0], 101], [1, SLOTS[1], 101], [2, SLOTS[2], 101]]);
    expect(byCar(runner.state.history.grid)).toEqual(byCar(runner.state.log.grid));
  });

  it('a flashback after lights out keeps the records once; the projection equals a run without the undone frames (C27, C33)', () => {
    const raceFrame = (k: number) => LIGHTS_OUT + 1 + k;
    const original = gridRace(120).slice(0, raceFrame(80) + 1);
    const fork = gridRace(120, { 30: { events: [RDFL] } });
    const { runner } = run(original);
    expect(runner.state.history.grid).toHaveLength(3);
    const results: StepResult[] = [];
    for (const f of after(fork, raceFrame(21), raceFrame(81))) runner.apply(f, (r) => results.push(r));
    expect(results.some((r) => r.delta.rewound !== undefined)).toBe(true);
    const straight = run(fork).runner;
    expect(runner.state.history.grid).toEqual(straight.state.history.grid);
    expect(runner.state.history.grid).toHaveLength(3);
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
  /**
   * The segment through a `SessionRunner`: its state, every applied frame's output and each car's live grid position
   * (whether it had LapData, and whether it is in the session by its car-status span, C43) per frame number.
   */
  const runSegment = () => {
    const frames = framesOf();
    const runner = new SessionRunner({ feedId: SEGMENT as FeedId, sessionUid: frames[0]!.sessionUid, session: frames[0]!.session! });
    const outputs: Array<ReturnType<typeof outputOf>> = [];
    const live = new Map<number, Array<{ slot: number; lapData: boolean; inSession: boolean }>>();
    const keep = (result: StepResult) => {
      outputs.push(outputOf(result));
      const inSession = new Set<number>(carsInSessionOf(situationOf(result.state).byMachine[CAR_STATUS]));
      live.set(
        result.state.frameNumber,
        result.state.cars.map((c, carId) => ({ slot: c.timing.gridPosition, lapData: c.updatedAt.lapData !== undefined, inSession: inSession.has(carId) })),
      );
    };
    for (const f of frames) runner.apply(f, keep);
    runner.end(keep);
    return { state: runner.state as EngineState, outputs, live };
  };

  it('records once, at the frame racing opens on from the start lights: one record per car in the session with LapData, each with that frame’s live slot', () => {
    const { state, live } = runSegment();
    const racing = (state.history.spans[RACE_PHASE] ?? []).find((s) => s.kind === 'racing') ?? situationOf(state).byMachine[RACE_PHASE]?.find((s) => s.kind === 'racing');
    // the segment's premise: the race starts in it
    expect(racing).toBeDefined();
    const at = live.get(racing!.startFrame)!;
    // the session's cars by car status (an empty slot is `absent`), with LapData and a slot
    const cars = at.flatMap((c, carId) => (c.inSession && c.lapData && c.slot > 0 ? [carId] : []));
    expect(cars.length).toBeGreaterThan(1);
    const records = byCar(state.log.grid);
    expect(records.map((r) => r.carId)).toEqual(cars);
    for (const r of records) {
      expect(r.frame, `car ${r.carId}`).toBe(racing!.startFrame);
      expect(r.slot, `car ${r.carId}`).toBe(at[r.carId]!.slot);
    }
    expect(new Set(records.map((r) => r.slot)).size).toBe(records.length);
    expect(byCar(state.history.grid)).toEqual(records);
  });

  it('recorders in shuffled order give identical state and step outputs (C11)', () => {
    const expected = runSegment();
    expect(expected.state.history.grid.length).toBeGreaterThan(0);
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

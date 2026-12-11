// The as-of series (simulator switch Task I; C31, C39): `runAsOfSeries(units, view, frames)` is `runAsOf` at each frame
// (frames ascending), the view's projection cut at each (`projectionAsOf`); an incremental unit's accumulator is made by
// `init` at the first frame and then folds the delta of the cut projection between consecutive frames (`update`),
// never made again. Toy units over a hand-built projection with its append frames.
import { describe, expect, it } from 'vitest';
import { carId, unknown, type FrameNumber, type LapRecord, type SessionUid } from '@pitwall/domain';
import { history, lap } from '../../../../test-support/builders/index.ts';
import { runAsOf, runAsOfSeries, type AsOfFold, type AsOfFrame, type AsOfUnit, type AsOfView } from '../../src/calc/as-of.ts';
import { projectionAsOf, projectionLengths } from '../../src/log/projection.ts';
import type { HistoryDelta, LogLengths } from '../../src/log/types.ts';

/** Ten laps of two cars, two appended on each of frames 10, 20, … 50 (C26: the frame each was appended on). */
const LAPS: LapRecord[] = Array.from({ length: 10 }, (_, i) => lap({ carId: carId(i % 2), lapNumber: Math.floor(i / 2) + 1, frame: 10 * (Math.floor(i / 2) + 1) }));
const APPENDED: FrameNumber[] = LAPS.map((l) => l.frame as FrameNumber);

/** An as-of view of the whole race (frame now), its laps with their append frames. */
const VIEW: AsOfView = {
  fixed: { totalLaps: unknown('notReceived'), playerCar: unknown('notReceived'), teammateCar: unknown('notReceived'), aiDifficulty: unknown('notReceived'), safetyCar: unknown('notReceived'), raceLength: 'unknown', carKeys: unknown('notReceived'), session: { sessionUid: '1' as SessionUid, weekendId: '0' }, equalCars: unknown('notReceived'), setsNow: null, weatherNow: null },
  history: history({ laps: LAPS, appendedAt: { laps: APPENDED } }),
  situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: {} },
  frame: 'now',
  at: 500_000,
  config: {},
  priors: unknown('notApplicable'),
  drivers: [],
  profiles: unknown('notApplicable'),
  track: unknown('notApplicable'),
  basis: undefined,
  outputs: new Map(),
};

/** The series' frames: before any lap, between appends, on an append, after the last. */
const FRAMES: AsOfFrame[] = [5, 12, 20, 31, 60].map((frame) => ({ frame: frame as FrameNumber, at: frame * 1_000 }));

/** `VIEW` as `runAsOf` sees it at `f`: cut there, its race clock `f.at`. */
const cutAt = (f: AsOfFrame): AsOfView => {
  const cut = projectionAsOf({ history: VIEW.history, situation: VIEW.situation }, f.frame);
  return { ...VIEW, history: cut.history, situation: cut.situation, frame: f.frame, at: f.at, ...(f.profiles !== undefined && { profiles: f.profiles }), ...(f.basis !== undefined && { basis: f.basis }) };
};

type Acc = { laps: number; time: number };

/** What the fold unit's calls were given. */
type Calls = { init: AsOfView[]; update: { acc: Acc; delta: HistoryDelta; view: AsOfView }[]; output: AsOfView[]; asOf: number };

/**
 * An incremental unit counting the laps of the cut and summing their times, a pure fold over the projection: `init`
 * from scratch, `update` adding the delta's new laps, `output` combining the fold with the frame's race clock.
 */
const counter = (): { unit: AsOfUnit; calls: Calls } => {
  const calls: Calls = { init: [], update: [], output: [], asOf: 0 };
  const sum = (laps: readonly LapRecord[]): Acc => ({ laps: laps.length, time: laps.reduce((s, l) => s + l.lapTimeMs, 0) });
  const fold: AsOfFold<Acc> = {
    init: (v) => {
      calls.init.push(v);
      return sum(v.history.laps as LapRecord[]);
    },
    update: (acc, delta, v) => {
      calls.update.push({ acc, delta, view: v });
      const added = sum((v.history.laps as LapRecord[]).slice(delta.before.laps ?? 0, delta.after.laps ?? 0));
      return { laps: acc.laps + added.laps, time: acc.time + added.time };
    },
    output: (acc, v) => {
      calls.output.push(v);
      return { ...acc, at: v.at, frame: v.frame };
    },
  };
  const unit: AsOfUnit = {
    id: 'counter',
    reads: ['laps'],
    fold: fold as AsOfFold,
    asOf: (v) => {
      calls.asOf++;
      return fold.output(fold.init(v), v);
    },
  };
  return { unit, calls };
};

/** A unit without a fold, reading the counter's output: its form runs at every frame. */
const reader: AsOfUnit = { id: 'reader', reads: ['laps', { calculator: 'counter' }], asOf: (v) => ({ upstream: v.outputs.get('counter'), cut: v.history.laps.length }) };

const lengths = (f: AsOfFrame): LogLengths => projectionLengths(cutAt(f).history);

describe('runAsOfSeries (simulator switch Task I)', () => {
  it('equals runAsOf at every frame, a fold unit and a unit reading it alike', () => {
    const series = runAsOfSeries([reader, counter().unit], VIEW, FRAMES);
    expect(series).toHaveLength(FRAMES.length);
    FRAMES.forEach((f, i) => expect(series[i], `frame ${f.frame}`).toEqual(runAsOf([reader, counter().unit], cutAt(f))));
  });

  it("makes a fold unit's accumulator once, at the first frame, then folds the cut's delta between consecutive frames", () => {
    const { unit, calls } = counter();
    runAsOfSeries([unit], VIEW, FRAMES);
    expect(calls.init).toHaveLength(1);
    expect(calls.init[0]!.frame).toBe(FRAMES[0]!.frame);
    expect(calls.update).toHaveLength(FRAMES.length - 1);
    calls.update.forEach((u, i) => {
      expect(u.delta.before, `update ${i}`).toEqual(lengths(FRAMES[i]!));
      expect(u.delta.after, `update ${i}`).toEqual(lengths(FRAMES[i + 1]!));
      expect(u.delta.rewound, `update ${i}`).toBeUndefined();
      expect(u.view.frame, `update ${i}`).toBe(FRAMES[i + 1]!.frame);
      expect(u.view.at, `update ${i}`).toBe(FRAMES[i + 1]!.at);
    });
    // each update folds the accumulator the one before gave
    calls.update.forEach((u, i) => expect(u.acc.laps, `update ${i}`).toBe(cutAt(FRAMES[i]!).history.laps.length));
    expect(calls.output.map((v) => v.frame)).toEqual(FRAMES.map((f) => f.frame));
    // the from-scratch form is not what the series runs
    expect(calls.asOf).toBe(0);
  });

  it('hands each frame its own run inputs where the frame gives them, the view\'s elsewhere', () => {
    const seen: AsOfView['profiles'][] = [];
    const probe: AsOfUnit = { id: 'probe', reads: ['decisions'], asOf: (v) => seen.push(v.profiles) };
    const other = { known: false, reason: 'notReceived' } as AsOfView['profiles'];
    runAsOfSeries([probe], VIEW, [FRAMES[0]!, { ...FRAMES[1]!, profiles: other }, FRAMES[2]!]);
    expect(seen).toEqual([VIEW.profiles, other, VIEW.profiles]);
  });

  it("keeps the view's seeded outputs at every frame: their units do not run", () => {
    const { unit, calls } = counter();
    const seeded = { ...VIEW, outputs: new Map<string, unknown>([['counter', 'given']]) };
    const series = runAsOfSeries([reader, unit], seeded, FRAMES);
    for (const outputs of series) {
      expect(outputs.get('counter')).toBe('given');
      expect((outputs.get('reader') as { upstream: unknown }).upstream).toBe('given');
    }
    expect([calls.init.length, calls.update.length, calls.output.length, calls.asOf]).toEqual([0, 0, 0, 0]);
  });

  it('no frames: no outputs', () => {
    expect(runAsOfSeries([counter().unit], VIEW, [])).toEqual([]);
  });
});

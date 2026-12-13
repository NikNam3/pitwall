// Rewind exactness (C33): after a flashback the projection, every calculator output and the insights equal those of a
// run that never received the undone frames. Builder races with random flashbacks (`arb-race`), run through a
// `SessionRunner` with a `Scheduler` attached (C27: its bookkeeping rewinds with the runner), over calculators of every
// cadence, each quick and incremental: every frame, at a rate, on a change (with and without a rate), on a completed
// lap, on a pit stop, on our crossing, on the leader's lap. Every output carries the session time of the pass that
// computed it (`at`), so a unit that runs on a pass where the run without the undone frames does not shows (C30: a
// stateless reader does nothing on a rewind). The outputs are compared after every frame, by frame number (C26: each
// replayed frame gets the number of its first pass). The insight changes are kept as a publisher keeps them (C30, C32):
// with the frame that produced them, the changes after a rewind's target dropped.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { feedId, toSessionTime, type CarId, type Insight } from '@pitwall/domain';
import {
  CalculatorRegistry,
  Scheduler,
  SessionRunner,
  type Cadence,
  type Calculator,
  type ChangeTag,
  type EngineView,
  type Frame,
  type IncrementalCalculator,
  type InsightChange,
  type QuickCalculator,
} from '../../src/index.ts';
import { carsInSessionOf } from '../../src/situations/car-status/in-session.ts';
import { IDLE_FEED } from '../helpers/incremental.ts';
import { arbRace, raceFrames } from '../support/arb-race.ts';
import { initFor } from '../support/run.ts';
import { inputOf } from '../support/scheduler.ts';

const F = feedId('test');
const insight = (key: string, params: Insight['params'] = {}): Insight => ({ key, severity: 'info', category: 'race', feedId: F, kind: key.split(':')[0]!, params, raisedAt: toSessionTime(0) });

/** An output with the session time of the pass that computed it. */
type At<T> = { at: number; value: T };
const at = <T>(v: EngineView, value: T): At<T> => ({ at: v.live.sessionTime, value });

/** Laps in the projection per car; raises `laps:<car>` while a car has two or more. */
const lapsPerCar: QuickCalculator<At<Record<number, number>>> = {
  kind: 'quick', id: 'probe.lapsPerCar', reads: ['laps'], cadence: 'frame',
  compute: (v) => {
    const out: Record<number, number> = {};
    for (const l of v.history.laps) out[l.carId] = (out[l.carId] ?? 0) + 1;
    return at(v, out);
  },
  insights: (out) => Object.entries(out.value).flatMap(([car, n]) => (n >= 2 ? [insight(`laps:${car}`)] : [])),
};

/**
 * The race order of the cars in the session (car-status's, Task 24) at 4 Hz; raises `leader:<car>` for the car in P1, so
 * a change of leader resolves one and raises another.
 */
const order: QuickCalculator<At<CarId[]>> = {
  kind: 'quick', id: 'probe.order', reads: ['timing', 'spans:car-status'], cadence: { hz: 4 },
  compute: (v) => {
    const inSession = new Set(carsInSessionOf(v.situation.byMachine['car-status']));
    return at(v, v.live.cars.filter((c) => inSession.has(c.id)).sort((a, b) => a.timing.position - b.timing.position).map((c) => c.id));
  },
  insights: (out) => (out.value[0] === undefined ? [] : [insight(`leader:${out.value[0]}`)]),
};

/** The projection lists the probes count, with the change tag each one's growth sets (C40). */
const LISTS = { laps: 'laps', crossings: 'miniSectors', pitStops: 'pitStops' } as const satisfies Record<string, ChangeTag>;
type List = keyof typeof LISTS;

/** Entries of `list` per car in `[from, to)` of the projection, added to `acc`. */
const countPerCar = (v: EngineView, list: List, from: number, to: number, acc: Record<number, number>): Record<number, number> => {
  const next = { ...acc };
  for (const e of (v.history[list] as ReadonlyArray<{ carId: number }>).slice(from, to)) next[e.carId] = (next[e.carId] ?? 0) + 1;
  return next;
};

/** A quick probe of `cadence`: the entries of `list` per car, with its pass's time. */
const quickProbe = (name: string, cadence: Cadence, list: List): QuickCalculator<At<Record<number, number>>> => ({
  kind: 'quick', id: `probe.quick.${name}`, reads: [LISTS[list]], cadence,
  compute: (v) => at(v, countPerCar(v, list, 0, v.history[list].length, {})),
});

/** An incremental probe of `cadence`: the entries of `list` per car, folded, with its pass's time. */
const incrementalProbe = (name: string, cadence: Cadence, list: List): IncrementalCalculator<Record<number, number>, At<Record<number, number>>> => ({
  kind: 'incremental', id: `probe.incremental.${name}`, reads: [LISTS[list]], cadence,
  init: (v) => countPerCar(v, list, 0, v.history[list].length, {}),
  update: (acc, d, v) => countPerCar(v, list, d.before[list] ?? 0, d.after[list] ?? 0, acc),
  output: (acc, v) => at(v, acc),
});

/** Mini-sector crossings per car, folded every frame; raises `crossings:<car>` from the 20th on. */
const crossings: IncrementalCalculator<Record<number, number>, At<Record<number, number>>> = {
  ...incrementalProbe('frame', 'frame', 'crossings'),
  id: 'probe.crossings',
  insights: (out) => Object.entries(out.value).flatMap(([car, n]) => (n >= 20 ? [insight(`crossings:${car}`, { n: 20 })] : [])),
};

/** Every cadence but `sessionChange` (the session never changes within a race), with the list its probes count. */
const CADENCES: ReadonlyArray<[name: string, cadence: Cadence, list: List]> = [
  ['frame', 'frame', 'laps'],
  ['hz', { hz: 2 }, 'crossings'],
  ['onChange', { onChange: ['laps'] }, 'laps'],
  ['onChangeHz', { onChange: ['miniSectors'], hz: 1 }, 'crossings'],
  ['lapCompleted', 'lapCompleted', 'laps'],
  ['pitStop', 'pitStop', 'pitStops'],
  ['ourCrossing', 'ourCrossing', 'crossings'],
  ['leaderLap', 'leaderLap', 'laps'],
];

const CALCULATORS = [
  lapsPerCar,
  order,
  crossings,
  ...CADENCES.flatMap(([name, cadence, list]) => [quickProbe(name, cadence, list), incrementalProbe(name, cadence, list)]),
] as Calculator[];

/**
 * A run of `frames`: the runner's projection, the last outputs, the outputs after each frame by frame number (a rewind
 * drops those after its target, as the new timeline replaces them), the active insights and the insight changes it keeps.
 */
function run(frames: Frame[]) {
  const scheduler = new Scheduler(CalculatorRegistry.build(CALCULATORS), { freezeOutputs: true });
  scheduler.setNeeded(CALCULATORS.map((c) => c.id));
  const runner = new SessionRunner(initFor(frames), { attach: scheduler });
  let outputs: ReadonlyMap<string, unknown> = new Map();
  const byFrame = new Map<number, ReadonlyMap<string, unknown>>();
  let kept: Array<{ frameId: number; change: InsightChange }> = [];
  for (const frame of frames) {
    runner.apply(frame, (r, applied) => {
      const target = r.delta.rewound;
      // The old mechanisms that still rewrite the log in place (the situation tracker's, target frame -1 until Task 9)
      // append no void fact: they undo no frame, so they drop no change.
      if (target !== undefined && target.frameId >= 0) kept = kept.filter((k) => k.frameId <= target.frameId);
      if (target !== undefined) for (const n of [...byFrame.keys()]) if (n > r.state.frameNumber) byFrame.delete(n);
      const input = inputOf(r, { feed: IDLE_FEED });
      const scheduled = scheduler.run(input);
      outputs = scheduled.outputs;
      byFrame.set(r.state.frameNumber, scheduled.outputs);
      kept.push(...scheduled.insights.map((change) => ({ frameId: applied.frameId, change })));
    });
  }
  const perFrame = [...byFrame.entries()].sort(([a], [b]) => a - b);
  return { projection: runner.state.history, outputs, perFrame, active: scheduler.activeInsights, changes: kept.map((k) => k.change) };
}

describe('rewind exactness (C33)', () => {
  it('the projection and every calculator output (with its time) and insight equal a run that never received the undone frames, after every frame', () => {
    fc.assert(
      fc.property(arbRace.filter((p) => p.flashback !== undefined), (p) => {
        const { frames, reference } = raceFrames(p);
        const a = run(frames);
        const b = run(reference);
        expect(a.projection).toEqual(b.projection);
        expect(a.perFrame).toEqual(b.perFrame);
        expect(a.outputs).toEqual(b.outputs);
        expect(a.active).toEqual(b.active);
        expect(a.changes).toEqual(b.changes);
      }),
      { numRuns: 40 },
    );
  });
});

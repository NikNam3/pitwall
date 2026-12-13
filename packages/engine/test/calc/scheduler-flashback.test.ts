import { describe, expect, it } from 'vitest';
import { feedId, toSessionTime, type Insight } from '@pitwall/domain';
import { CalculatorRegistry, Scheduler, SessionRunner, type HistoryDelta } from '../../src/index.ts';
import { NO_PHASES, raceFrames, type RaceParams } from '../support/arb-race.ts';
import { initFor } from '../support/run.ts';
import { delta as lapDelta, input, inputOf, quick, sched } from '../support/scheduler.ts';

const delta = (before: number, after: number, rewound: boolean) => lapDelta(before, after, rewound, ['laps', 'pitStops']);
/** A delta of a frame that rewound to `target` (C30). */
const rewoundTo = (target: NonNullable<HistoryDelta['rewound']>): HistoryDelta => ({ ...delta(3, 1, false), rewound: target });

const TARGET = 30;

/**
 * One car lapping every 23 frames (45 m a frame on the 1000 m track): its first lap ends at frame 22, its second at frame
 * 45. The game rewinds from frame 40 to frame `TARGET`, between the two, by the frame id going back or by an FLBK event
 * (whose undone tick the runner rewinds on without stepping it).
 */
const race = (viaEvent: boolean): RaceParams => ({
  cars: 1, frames: 80, speeds: [45, 45, 45, 45, 45, 45], jitter: [0], truncation: [0],
  flashback: { at: 40, back: 40 - TARGET, viaEvent, stale: 0, then: undefined },
  phases: NO_PHASES,
});

describe('Scheduler after a flashback', () => {
  // C30: a stateless reader does nothing on a rewind; C33: the rewound frame runs only what a run without the undone
  // frames runs there. The unit last ran before the target and nothing it waits for came since, so it is not due there.
  it.each([
    ['the frame id going back', false],
    ['an FLBK event', true],
  ] as const)('a quick onChange unit not due at the target is not run on the rewound frame (rewind by %s)', (_how, viaEvent) => {
    const { frames } = raceFrames(race(viaEvent));
    const s = sched([quick('a', { reads: ['laps'], cadence: { onChange: ['laps'] } })]);
    const runner = new SessionRunner(initFor(frames), { attach: s });
    const passes: Array<{ frameId: number; rewound: boolean; ran: string[]; output: unknown }> = [];
    for (const frame of frames) {
      runner.apply(frame, (r, applied) => {
        const { ran, outputs, errors } = s.run(inputOf(r));
        expect(errors).toEqual([]);
        passes.push({ frameId: applied.frameId, rewound: r.delta.rewound !== undefined, ran, output: outputs.get('a') });
      });
    }
    const rewinding = passes.findIndex((p) => p.rewound);
    expect(rewinding).toBeGreaterThan(0);
    const lastRun = passes.slice(0, rewinding).findLast((p) => p.ran.includes('a'))!;
    expect(lastRun.frameId).toBeLessThan(TARGET);
    expect(passes[rewinding]).toMatchObject({ ran: [], output: lastRun.output });
  });
  // Task 2 review F2: everything after the earlier target changed since the calculator last ran.
  it('two rewinds before a calculator runs keep the earliest target', () => {
    const s = sched([quick('a', { cadence: { hz: 1 }, compute: (v) => v.delta.rewound })]);
    s.run(input(0));
    expect(s.run({ ...input(100), delta: rewoundTo({ frameId: 5, at: toSessionTime(0.08) }) }).ran).toEqual([]);
    expect(s.run({ ...input(200), delta: rewoundTo({ frameId: 10, at: toSessionTime(0.16) }) }).ran).toEqual([]);
    const { ran, outputs } = s.run(input(1000));
    expect([ran, outputs.get('a')]).toEqual([['a'], { frameId: 5, at: 80 }]);
  });
  it('two rewinds, the later one to the earlier target, keep that one', () => {
    const s = sched([quick('a', { cadence: { hz: 1 }, compute: (v) => v.delta.rewound })]);
    s.run(input(0));
    s.run({ ...input(100), delta: rewoundTo({ frameId: 10, at: toSessionTime(0.16) }) });
    s.run({ ...input(200), delta: rewoundTo({ frameId: 5, at: toSessionTime(0.08) }) });
    expect(s.run(input(1000)).outputs.get('a')).toEqual({ frameId: 5, at: 80 });
  });
});

describe('Scheduler bookkeeping (Snapshotable, C27)', () => {
  const insight = (key: string): Insight => ({ key, severity: 'info', category: 'race', feedId: feedId('f1'), kind: key, params: {}, raisedAt: toSessionTime(0) });
  /** Runs at 2 Hz and returns the session time; raises `late` from 1000 ms on and `early` before it. */
  const probe = () => sched([quick('a', { cadence: { hz: 2 }, insights: (t) => [insight((t as number) >= 1000 ? 'late' : 'early')] })]);

  it('restore(snapshot()) brings back the run times, the previous outputs and the active insights', () => {
    const s = probe();
    s.run(input(0));
    s.run(input(600));
    const saved = s.snapshot();
    expect(s.activeInsights.map((i) => [i.key, i.raisedAt])).toEqual([['early', 0]]);
    s.run(input(1100));
    expect(s.activeInsights.map((i) => i.key)).toEqual(['late']);
    s.restore(saved);
    expect(s.activeInsights.map((i) => [i.key, i.raisedAt])).toEqual([['early', 0]]);
    // the last run was at 600 ms again: due at 1100, not before, and `early` is still the one to resolve
    expect(s.run(input(1000)).ran).toEqual([]);
    expect(s.run(input(1100)).insights).toEqual([{ type: 'resolved', key: 'early', at: 1100 }, { type: 'raised', insight: { ...insight('late'), raisedAt: 1100 } }]);
  });
  it('a snapshot is not changed by later runs', () => {
    const s = probe();
    s.run(input(0));
    const saved = s.snapshot();
    const copy = structuredClone(saved);
    s.run(input(1100));
    expect(saved).toEqual(copy);
  });
});

// The bookkeeping's snapshots share the outputs (C27), so no unit may change an output after returning it. Tests make
// a breach fail: the bridge sets the option from `PITWALL_FREEZE_OUTPUTS`, the engine's test supports pass it.
describe('Scheduler freezeOutputs', () => {
  /** Returns a fresh object each run and, on its next run, changes the one it returned before. */
  const mutating = () => {
    let last: { laps: number[] } | undefined;
    return quick('m', { compute: () => { last?.laps.push(1); last = { laps: [] }; return last; } });
  };
  const secondRunErrors = (freezeOutputs: boolean) => {
    const s = new Scheduler(CalculatorRegistry.build([mutating()]), { freezeOutputs });
    s.setNeeded(['m']);
    s.run(input(0));
    return s.run(input(16)).errors;
  };

  it('with freezeOutputs a unit that mutates its returned output throws; without it, it does not', () => {
    const frozen = secondRunErrors(true);
    expect(frozen.map((e) => e.id)).toEqual(['m']);
    expect(frozen[0]!.error).toBeInstanceOf(TypeError);
    expect(secondRunErrors(false)).toEqual([]);
  });
});

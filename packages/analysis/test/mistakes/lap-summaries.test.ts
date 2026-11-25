// F6's per-lap summaries (F6SUM; read by E18, C43: one detector): per car, per lap with an entry, the sum of its own
// non-big losses, whether every one of its mini-sectors has an entry that is `own` and not big, and the frames of its
// first and last entry. They are the lap's entries summed as `output` gives them (open spans included, C20), carried
// in the accumulator by the same fold: at every step, across a rewind too, the stepped output's summaries equal both
// those computed from its own entries and those of a from-scratch run (C31.3). Every test runs the calculator through
// its guarded view (C41, `race.ts`).
import { MINI_SECTORS, type MiniSectorLoss, type MistakesOutput, type RaceEvent } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { event } from '../../../../test-support/builders/index.ts';
import type { LapLossSummary } from '../../src/mistakes/index.ts';
import {
  APART_MS,
  boundaryAt,
  calc,
  car,
  deltaOf,
  endOf,
  entriesOfLap,
  location,
  raceOf,
  run,
  runAt,
  scDetail,
  sessionPhase,
  viewAt,
  type CarRun,
  type Delay,
  type Race,
} from './race.ts';

/** The output's per-lap summaries (`MistakesOutput.lapSummaries` once `domain` carries it). */
const summariesOf = (out: MistakesOutput): LapLossSummary[][] | undefined => (out as MistakesOutput & { lapSummaries?: LapLossSummary[][] }).lapSummaries;

/** Car `c`'s summary of lap `lap`, if it has one. */
const summaryOf = (out: MistakesOutput, c: number, lap: number): LapLossSummary | undefined => summariesOf(out)?.[c]?.find((s) => s.lap === lap);

/** The summaries from the output's entries, the definition: per car, per lap with an entry, ascending by lap. */
function fromEntries(out: MistakesOutput): LapLossSummary[][] {
  return out.byCar.map((entries) => {
    const byLap = new Map<number, MiniSectorLoss[]>();
    for (const e of entries) {
      const list = byLap.get(e.lap) ?? [];
      list.push(e);
      byLap.set(e.lap, list);
    }
    return [...byLap.entries()]
      .sort(([a], [b]) => a - b)
      .map(([lap, list]) => {
        const own = (e: MiniSectorLoss) => e.kind === 'own' && !e.big;
        const frames = list.map((e) => e.frame);
        return {
          lap,
          ownLossMs: list.filter(own).reduce((sum, e) => sum + e.lossMs, 0),
          allOwn: list.length === MINI_SECTORS && list.every(own),
          firstFrame: Math.min(...frames),
          lastFrame: Math.max(...frames),
        };
      });
  });
}

/** The summaries with each sum to 1e-6 ms: a fold may add a lap's losses in another order than its entries'. */
const rounded = (all: readonly LapLossSummary[][] | undefined) => all?.map((laps) => laps.map((s) => ({ ...s, ownLossMs: Math.round(s.ownLossMs * 1e6) / 1e6 })));

/** The output's summaries exist and equal those of its entries. */
function expectSummariesOfEntries(out: MistakesOutput, label: string): void {
  const summaries = summariesOf(out);
  expect(summaries, `${label}: lapSummaries`).toBeDefined();
  expect(summaries?.length, `${label}: one list per car, as byCar`).toBe(out.byCar.length);
  expect(rounded(summaries), label).toEqual(rounded(fromEntries(out)));
}

const pair = (laps: number, delays: readonly Delay[] = [], over: Partial<CarRun> = {}): CarRun[] => [
  { car: 0, startAt: 0, laps, delays, ...over },
  { car: 1, startAt: APART_MS, laps },
];
const collision = (id: number, at: number): RaceEvent => event({ kind: 'collision', at, frame: at, carId: car(id) });

describe('mistakes: per-lap summaries (F6SUM)', () => {
  it('a clean race: every lap from 3 on has a summary, all own, its sum near 0, its frames those of its first and last entry', () => {
    const out = run(raceOf({ runs: pair(6) }));
    expectSummariesOfEntries(out, 'clean race');
    // laps 1 and 2 have no entry (no clean lap before them, C3), so no summary
    expect(summaryOf(out, 0, 1)).toBeUndefined();
    expect(summaryOf(out, 0, 2)).toBeUndefined();
    for (const lap of [3, 4, 5, 6]) {
      const s = summaryOf(out, 0, lap);
      expect(s, `lap ${lap}`).toMatchObject({ lap, allOwn: true });
      expect(Math.abs(s?.ownLossMs ?? Infinity), `lap ${lap}`).toBeLessThanOrEqual(MINI_SECTORS);
      const frames = entriesOfLap(out, 0, lap).map((e) => e.frame);
      expect(s?.firstFrame).toBe(Math.min(...frames));
      expect(s?.lastFrame).toBe(Math.max(...frames));
    }
  });

  it('a lap with one big loss is not all own; its sum leaves the big loss out', () => {
    const out = run(raceOf({ runs: pair(6, [{ lap: 4, segment: 20, ms: 6_000 }]) }));
    expectSummariesOfEntries(out, 'big loss');
    const lap4 = summaryOf(out, 0, 4);
    expect(lap4?.allOwn).toBe(false);
    expect(Math.abs(lap4?.ownLossMs ?? Infinity)).toBeLessThan(1_000);
    expect(summaryOf(out, 0, 3)?.allOwn).toBe(true);
  });

  it('a lap with one own loss below bigLossMs stays all own, its sum carrying the loss', () => {
    const out = run(raceOf({ runs: pair(6, [{ lap: 4, segment: 20, ms: 3_000 }]) }));
    expectSummariesOfEntries(out, 'small loss');
    expect(summaryOf(out, 0, 4)?.allOwn).toBe(true);
    expect(summaryOf(out, 0, 4)?.ownLossMs).toBeCloseTo(3_000, -2);
  });

  it('a lap with one contact mini-sector is not all own; its sum leaves the contact loss out', () => {
    const runs = pair(6, [{ lap: 5, segment: 15, ms: 2_500 }]);
    const out = run(raceOf({ runs, events: [collision(0, boundaryAt(runs[0]!, 5, 15) + 100)] }));
    expectSummariesOfEntries(out, 'contact');
    const lap5 = summaryOf(out, 0, 5);
    expect(lap5?.allOwn).toBe(false);
    expect(Math.abs(lap5?.ownLossMs ?? Infinity)).toBeLessThan(1_000);
  });

  it('a lap in traffic or under an SC is not all own', () => {
    const runs: CarRun[] = [
      { car: 0, startAt: 0, laps: 6 },
      { car: 1, startAt: 600, laps: 6, lapOver: (n) => (n === 3 ? { scShare: 0.4 } : {}) },
    ];
    const from = boundaryAt(runs[0]!, 3, 10);
    const phases = sessionPhase([
      { kind: 'neutralised', at: from, detail: scDetail(from) },
      { kind: 'racing', at: boundaryAt(runs[0]!, 3, 30) },
    ]);
    const out = run(raceOf({ runs, phases }));
    expectSummariesOfEntries(out, 'traffic and SC');
    // car 1 runs 600 ms behind car 0 throughout: every lap in traffic
    expect(summaryOf(out, 1, 4)?.allOwn).toBe(false);
    expect(summaryOf(out, 0, 3)?.allOwn).toBe(false);
    expect(summaryOf(out, 0, 4)?.allOwn).toBe(true);
  });

  it('an SC still open (C20) makes its lap not all own, as its entries are neutralised', () => {
    const runs = pair(6);
    const from = boundaryAt(runs[0]!, 4, 10);
    const race = raceOf({ runs, phases: sessionPhase([{ kind: 'neutralised', at: from, detail: scDetail(from) }]) });
    const out = run(race, boundaryAt(runs[0]!, 5, 5));
    expectSummariesOfEntries(out, 'open SC');
    expect(summaryOf(out, 0, 4)?.allOwn).toBe(false);
    expect(summaryOf(out, 0, 3)?.allOwn).toBe(true);
  });

  it('a lap missing entries (a pit visit, excluded) is not all own', () => {
    const runs = pair(6, [{ lap: 4, segment: 48, ms: 20_000 }], { lapOver: (n) => (n === 4 ? { inLap: true } : n === 5 ? { outLap: true } : {}) });
    const locations = {
      0: location(0, [
        { kind: 'pitLane', at: boundaryAt(runs[0]!, 4, 46) + 100 },
        { kind: 'track', at: boundaryAt(runs[0]!, 5, 3) + 100 },
      ]),
    };
    const out = run(raceOf({ runs, locations }));
    expectSummariesOfEntries(out, 'pit visit');
    expect(summaryOf(out, 0, 4)?.allOwn).toBe(false);
    expect(summaryOf(out, 0, 5)?.allOwn).toBe(false);
    expect(summaryOf(out, 0, 3)?.allOwn).toBe(true);
  });
});

describe('mistakes: per-lap summaries are incremental = from scratch (F6SUM, C31.3)', () => {
  // As mistakes.test.ts' incremental race: three cars, car 1 in car 0's traffic, an SC over lap 3, a collision of car
  // 2 in lap 4; rewound to the middle of lap 4 into a timeline where car 0's 6 s off in lap 5 never happened.
  const before: CarRun[] = [
    { car: 0, startAt: 0, laps: 6, delays: [{ lap: 5, segment: 20, ms: 6_000 }] },
    { car: 1, startAt: 600, laps: 6, lapOver: (n) => (n === 3 ? { scShare: 0.6 } : {}) },
    { car: 2, startAt: APART_MS, laps: 6, delays: [{ lap: 4, segment: 15, ms: 2_000 }] },
  ];
  const after: CarRun[] = [{ ...before[0]!, delays: [{ lap: 5, segment: 35, ms: 3_000 }] }, before[1]!, before[2]!];
  const from = boundaryAt(before[0]!, 3, 10);
  const phases = sessionPhase([
    { kind: 'neutralised', at: from, detail: scDetail(from) },
    { kind: 'racing', at: boundaryAt(before[0]!, 3, 40) },
  ]);
  const crash = collision(2, boundaryAt(before[2]!, 4, 15) + 100);
  const raceBefore = raceOf({ runs: before, phases, events: [crash] });
  const raceAfter = raceOf({ runs: after, phases, events: [crash, collision(2, boundaryAt(after[2]!, 5, 8) + 100)] });
  /** Every 900 ms (two steps a mini-sector) from `from` to `to`. */
  const every = (from: number, to: number): number[] => Array.from({ length: Math.floor((to - from) / 900) + 1 }, (_, i) => from + i * 900);

  type Stretch = { race: Race; times: readonly number[]; rewound?: boolean };

  /** `init` on the first view, then `update` per step: at every step the summaries equal their entries' and a from-scratch run's. */
  function expectSteps(stretches: readonly Stretch[]): void {
    const c = calc();
    const first = stretches[0]!;
    let prev: EngineView = viewAt(first.race, first.times[0]!);
    let acc = c.init(prev);
    stretches.forEach((stretch, k) => {
      stretch.times.forEach((t, i) => {
        if (k === 0 && i === 0) return;
        const plain = viewAt(stretch.race, t);
        const delta = deltaOf(prev, plain, i === 0 && stretch.rewound === true ? t : undefined);
        const view = viewAt(stretch.race, t, delta);
        acc = c.update(acc, delta, view);
        const out = c.output(acc, view);
        expectSummariesOfEntries(out, `stretch ${k} at ${t}`);
        expect(rounded(summariesOf(out)), `stretch ${k} at ${t}: from scratch`).toEqual(rounded(summariesOf(runAt(view))));
        prev = view;
      });
    });
  }

  it('stepped through a race, an SC open and closing, at every step', () => {
    expectSteps([{ race: raceBefore, times: every(0, endOf(raceBefore)) }]);
  });

  it('across a rewind into another timeline, at every step, the rewind’s included; the off that never happened leaves lap 5 all own', () => {
    expectSteps([
      { race: raceBefore, times: every(0, boundaryAt(before[0]!, 5, 30)) },
      { race: raceAfter, times: every(boundaryAt(before[0]!, 4, 25), endOf(raceAfter)), rewound: true },
    ]);
    const out = run(raceAfter);
    expect(summaryOf(out, 0, 5)?.allOwn).toBe(true);
    expect(summaryOf(out, 0, 5)?.ownLossMs).toBeCloseTo(3_000, -2);
  });
});

// `mistakes` (F6): per mini-sector per car, the time lost against the car's own reference for that segment (the 20th
// percentile of its segment times over its last 5 clean green laps before the segment's lap), classified, first match
// wins: `neutralised` (an SC or VSC, or a yellow in the segment's marshal zone), `contact` (a collision or a damage jump
// in the segment), `traffic` (within `trafficGapMs` behind another car at the segment's start), else `own`; `big` over
// `bigLossMs`. Until the car has a clean lap before the segment's lap its reference is unknown and the segment has no
// entry (C3: never 0). A calculator: no topic (C42). Every test runs it through its guarded view (C41, `race.ts`).
import { describe, expect, it } from 'vitest';
import { LOSS_KINDS, MINI_SECTORS, SPAN_DECLARATIONS, type RaceEvent } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { event } from '../../../../test-support/builders/index.ts';
import { mistakesCalculator } from '../../src/mistakes/calculator.ts';
import * as unit from '../../src/mistakes/index.ts';
import {
  APART_MS,
  boundaryAt,
  calc,
  car,
  deltaOf,
  endOf,
  entriesOfLap,
  entryOf,
  location,
  PACE_MS,
  raceOf,
  run,
  runAt,
  scDetail,
  sessionPhase,
  viewAt,
  zoneFlags,
  type CarRun,
  type Delay,
  type Race,
} from './race.ts';

/** Every segment of a lap. */
const SEGMENTS = Array.from({ length: MINI_SECTORS }, (_, s) => s);

/** Car 0 from 0 and car 1 `APART_MS` behind, `laps` laps at 90 s, car 0 with `delays`. */
const pair = (laps: number, delays: readonly Delay[] = [], over: Partial<CarRun> = {}): CarRun[] => [
  { car: 0, startAt: 0, laps, delays, ...over },
  { car: 1, startAt: APART_MS, laps },
];

const collision = (id: number, at: number): RaceEvent => event({ kind: 'collision', at, frame: at, carId: car(id) });
const damageChange = (id: number, at: number, fromPct: number, toPct: number): RaceEvent =>
  event({ kind: 'damageChange', at, frame: at, carId: car(id), params: { part: 'frontLeftWingPct', fromPct, toPct } });

describe('mistakes: the unit (F6, C31, C42, C44)', () => {
  it('is the incremental calculator `mistakes`, reading the crossings, laps, events and the spans it classifies by, no other unit', () => {
    expect(unit.MISTAKES).toBe('mistakes');
    expect(mistakesCalculator.id).toBe('mistakes');
    expect(mistakesCalculator.kind).toBe('incremental');
    expect(mistakesCalculator.reads).toEqual(
      expect.arrayContaining(['miniSectors', 'laps', 'events', 'spans:car-status', 'spans:session-phase-race', 'spans:car-location', 'spans:zone-flags']),
    );
    // an accumulator holds no other unit's output (C31.2)
    expect(mistakesCalculator.reads.filter((r) => typeof r === 'object')).toEqual([]);
  });

  it('declares its config: trafficGapMs 1000 and bigLossMs 5000 (C47)', () => {
    expect(unit.MISTAKES_CONFIG.key).toBe('mistakes');
    expect(unit.MISTAKES_CONFIG.defaults).toEqual({ trafficGapMs: 1000, bigLossMs: 5000 });
  });

  it('its behaviour table has a row for every kind of every sub-machine it reads, and nothing else (C44)', () => {
    const machines = mistakesCalculator.reads.flatMap((r) => (typeof r === 'string' && r.startsWith('spans:') ? [r.slice('spans:'.length)] : []));
    const table = unit.MISTAKES_BEHAVIOUR;
    expect(Object.keys(table).sort()).toEqual([...machines].sort());
    for (const machine of machines) {
      const kinds = SPAN_DECLARATIONS.find((d) => d.machine === machine)?.kinds ?? [];
      expect(Object.keys(table[machine] ?? {}).sort(), machine).toEqual([...kinds].sort());
    }
  });

  it('every entry is of a kind of LOSS_KINDS', () => {
    const out = run(raceOf({ runs: pair(4, [{ lap: 3, segment: 10, ms: 2_000 }]) }));
    for (const e of out.byCar.flat()) expect(LOSS_KINDS).toContain(e.kind);
  });
});

describe('mistakes: the reference (F6)', () => {
  it('a clean lap gives losses near 0: every mini-sector of a clean race is own, not big, its loss within 1 ms of 0', () => {
    const out = run(raceOf({ runs: pair(7) }));
    for (const lap of [3, 4, 5, 6, 7]) {
      const entries = entriesOfLap(out, 0, lap);
      expect(entries.map((e) => e.segment).sort((a, b) => a - b), `lap ${lap}`).toEqual(SEGMENTS);
      for (const e of entries) {
        expect(Math.abs(e.lossMs), `lap ${lap} segment ${e.segment}`).toBeLessThanOrEqual(1);
        expect(e).toMatchObject({ carId: car(0), kind: 'own', big: false });
      }
    }
    // car 1 too: every car has its own reference
    expect(entriesOfLap(out, 1, 5)).toHaveLength(MINI_SECTORS);
  });

  it('lap 1 has no entry: no clean lap before it, its reference is unknown, never 0 (C3)', () => {
    const out = run(raceOf({ runs: pair(4) }));
    expect(entriesOfLap(out, 0, 1)).toEqual([]);
  });

  it('referenceLaps: per car, the clean laps its reference rests on, at most 5', () => {
    const out = run(raceOf({ runs: pair(7) }));
    expect(out.referenceLaps[0]).toBe(5);
    expect(out.referenceLaps[1]).toBe(5);
  });

  it('until one clean lap exists the segment has no entry: an invalid lap and an SC lap are no reference', () => {
    const runs = pair(4, [], {
      lapOver: (n) => (n === 1 ? { valid: { lap: false, sectors: [false, true, true] } } : n === 2 ? { scShare: 1 } : {}),
    });
    const sc = { kind: 'neutralised', at: boundaryAt(runs[0]!, 2, 0), detail: scDetail(boundaryAt(runs[0]!, 2, 0)) };
    const phases = sessionPhase([sc, { kind: 'racing', at: boundaryAt(runs[0]!, 3, 0) }]);
    const out = run(raceOf({ runs, phases }));
    for (const lap of [1, 2, 3]) expect(entriesOfLap(out, 0, lap), `lap ${lap}`).toEqual([]);
    const lap4 = entriesOfLap(out, 0, 4);
    expect(lap4).toHaveLength(MINI_SECTORS);
    for (const e of lap4) expect(Math.abs(e.lossMs)).toBeLessThanOrEqual(1);
  });

  it('the reference rolls: only the last 5 clean laps count (laps at 85 s, then 5 at 90 s: lap 11 loses nothing)', () => {
    const paceOf = (n: number) => (n <= 5 ? 85_000 : 90_000);
    const out = run(raceOf({ runs: pair(11, [], { paceOf }) }));
    for (const e of entriesOfLap(out, 0, 11)) expect(Math.abs(e.lossMs), `segment ${e.segment}`).toBeLessThanOrEqual(1);
    // lap 6 against the 85 s laps: 100 ms a segment
    expect(entryOf(out, 0, 6, 10)?.lossMs).toBeCloseTo((90_000 - 85_000) / MINI_SECTORS, -1);
  });

  it('in laps, out laps and invalid laps are no reference laps, however fast', () => {
    const paceOf = (n: number) => (n >= 3 && n <= 5 ? 80_000 : PACE_MS);
    const lapOver = (n: number) =>
      n === 3 ? { inLap: true } : n === 4 ? { outLap: true } : n === 5 ? { valid: { lap: false, sectors: [true, false, true] as [boolean, boolean, boolean] } } : {};
    const out = run(raceOf({ runs: pair(6, [], { paceOf, lapOver }) }));
    const lap6 = entriesOfLap(out, 0, 6);
    expect(lap6).toHaveLength(MINI_SECTORS);
    for (const e of lap6) expect(Math.abs(e.lossMs), `segment ${e.segment}`).toBeLessThanOrEqual(1);
  });
});

describe('mistakes: own and big (F6)', () => {
  const runs = pair(7, [
    { lap: 5, segment: 20, ms: 6_000 },
    { lap: 6, segment: 30, ms: 3_000 },
    { lap: 6, segment: 40, ms: 5_000 },
  ]);

  it('a 6 s off on one segment: own, big, its loss the 6 s; the segment after it loses nothing', () => {
    const out = run(raceOf({ runs }));
    const off = entryOf(out, 0, 5, 20);
    expect(off).toMatchObject({ carId: car(0), lap: 5, segment: 20, kind: 'own', big: true });
    expect(off?.lossMs).toBeCloseTo(6_000, -1);
    const after = entryOf(out, 0, 5, 21);
    expect(after).toMatchObject({ kind: 'own', big: false });
    expect(Math.abs(after?.lossMs ?? Infinity)).toBeLessThanOrEqual(1);
  });

  it('a 3 s off is own, not big; a loss of exactly bigLossMs is not big (big: over it)', () => {
    const out = run(raceOf({ runs }));
    expect(entryOf(out, 0, 6, 30)).toMatchObject({ kind: 'own', big: false });
    expect(entryOf(out, 0, 6, 30)?.lossMs).toBeCloseTo(3_000, -1);
    expect(entryOf(out, 0, 6, 40)).toMatchObject({ kind: 'own', big: false });
  });

  it('bigLossMs comes from the config: at 2000 the 3 s off is big', () => {
    const out = run(raceOf({ runs, config: { bigLossMs: 2_000 } }));
    expect(entryOf(out, 0, 6, 30)).toMatchObject({ kind: 'own', big: true });
  });
});

describe('mistakes: traffic (F6)', () => {
  // car 1 runs 600 ms behind car 0; car 2 alone; both lose 1.5 s in lap 4 segment 10
  const delay: Delay = { lap: 4, segment: 10, ms: 1_500 };
  const runs: CarRun[] = [
    { car: 0, startAt: 0, laps: 6 },
    { car: 1, startAt: 600, laps: 6, delays: [delay] },
    { car: 2, startAt: APART_MS, laps: 6, delays: [delay] },
  ];

  it('a segment behind a car within 1 s at its start: traffic; the same loss in free air: own', () => {
    const out = run(raceOf({ runs }));
    expect(entryOf(out, 1, 4, 10)).toMatchObject({ kind: 'traffic' });
    expect(entryOf(out, 1, 4, 10)?.lossMs).toBeCloseTo(1_500, -1);
    expect(entryOf(out, 2, 4, 10)).toMatchObject({ kind: 'own' });
    expect(entryOf(out, 2, 4, 10)?.lossMs).toBeCloseTo(1_500, -1);
  });

  it('once 2.1 s behind, no longer traffic; the car ahead is in free air', () => {
    const out = run(raceOf({ runs }));
    expect(entryOf(out, 1, 4, 12)).toMatchObject({ kind: 'own' });
    expect(entryOf(out, 1, 4, 5)).toMatchObject({ kind: 'traffic' });
    expect(entryOf(out, 0, 4, 10)).toMatchObject({ kind: 'own' });
  });

  it('trafficGapMs comes from the config: at 500 the 600 ms gap is free air', () => {
    const out = run(raceOf({ runs, config: { trafficGapMs: 500 } }));
    expect(entryOf(out, 1, 4, 10)).toMatchObject({ kind: 'own' });
  });
});

describe('mistakes: neutralised (F6)', () => {
  // car 0 is half a second slower in every segment of lap 4 from segment 10 to 39, under the SC there
  const slow: Delay[] = Array.from({ length: 30 }, (_, i) => ({ lap: 4, segment: 10 + i, ms: 500 }));
  const runs = pair(6, slow, { lapOver: (n) => (n === 4 ? { scShare: 0.6 } : {}) });
  const from = boundaryAt(runs[0]!, 4, 10);
  const to = boundaryAt(runs[0]!, 4, 40);

  for (const kind of ['SC', 'VSC'] as const) {
    it(`an ${kind} segment: neutralised; a segment before or after it: own`, () => {
      const phases = sessionPhase([
        { kind: 'neutralised', at: from, detail: scDetail(from, kind) },
        { kind: 'racing', at: to },
      ]);
      const out = run(raceOf({ runs, phases }));
      expect(entryOf(out, 0, 4, 15)).toMatchObject({ kind: 'neutralised' });
      expect(entryOf(out, 0, 4, 30)).toMatchObject({ kind: 'neutralised' });
      expect(entryOf(out, 0, 4, 5)).toMatchObject({ kind: 'own' });
      expect(entryOf(out, 0, 4, 45)).toMatchObject({ kind: 'own' });
    });
  }

  it('an SC still open (C20): its segments so far are neutralised', () => {
    const phases = sessionPhase([{ kind: 'neutralised', at: from, detail: scDetail(from) }]);
    const race = raceOf({ runs, phases });
    const out = run(race, boundaryAt(runs[0]!, 4, 31));
    expect(entryOf(out, 0, 4, 15)).toMatchObject({ kind: 'neutralised' });
    expect(entryOf(out, 0, 4, 5)).toMatchObject({ kind: 'own' });
  });

  it('an SC closed unconfirmed never was one (C18): its segments are own', () => {
    const phases = sessionPhase([
      { kind: 'neutralised', at: from, detail: scDetail(from), confirmed: false },
      { kind: 'racing', at: to },
    ]);
    const out = run(raceOf({ runs, phases }));
    expect(entryOf(out, 0, 4, 15)).toMatchObject({ kind: 'own' });
  });

  it('a yellow in the segment’s marshal zone: neutralised; a segment of the same lap in a green zone: own', () => {
    // zone 1 covers 40 % to 60 % of the lap (segments 20 to 29) and shows yellow through car 0's lap 4
    const yellowRuns = pair(6, Array.from({ length: 10 }, (_, i) => ({ lap: 4, segment: 20 + i, ms: 300 })));
    const lapStart = boundaryAt(yellowRuns[0]!, 4, 0);
    const lapEnd = boundaryAt(yellowRuns[0]!, 5, 0);
    const spans = [
      ...zoneFlags(0, 0),
      ...zoneFlags(1, 0.4, [
        { kind: 'yellow', at: lapStart },
        { kind: 'green', at: lapEnd },
      ]),
      ...zoneFlags(2, 0.6),
    ];
    const out = run(raceOf({ runs: yellowRuns, spans }));
    expect(entryOf(out, 0, 4, 25)).toMatchObject({ kind: 'neutralised' });
    expect(entryOf(out, 0, 4, 10)).toMatchObject({ kind: 'own' });
    expect(entryOf(out, 0, 4, 45)).toMatchObject({ kind: 'own' });
    // the same zone, green again on lap 5
    expect(entryOf(out, 0, 5, 25)).toMatchObject({ kind: 'own' });
  });
});

describe('mistakes: contact (F6)', () => {
  const runs = pair(6, [
    { lap: 5, segment: 15, ms: 2_500 },
    { lap: 5, segment: 30, ms: 800 },
    { lap: 5, segment: 40, ms: 800 },
  ]);
  const inSegment = (segment: number) => boundaryAt(runs[0]!, 5, segment) + 100;

  it('a collision event in the segment: contact', () => {
    const out = run(raceOf({ runs, events: [collision(0, inSegment(15))] }));
    expect(entryOf(out, 0, 5, 15)).toMatchObject({ kind: 'contact' });
    expect(entryOf(out, 0, 5, 15)?.lossMs).toBeCloseTo(2_500, -1);
    expect(entryOf(out, 0, 5, 16)).toMatchObject({ kind: 'own' });
  });

  it('a damage jump in the segment: contact; a damage change below the jump size: own (the damage config’s jumpPct)', () => {
    const events = [damageChange(0, inSegment(30), 0, 20), damageChange(0, inSegment(40), 20, 22)];
    const out = run(raceOf({ runs, events }));
    expect(entryOf(out, 0, 5, 30)).toMatchObject({ kind: 'contact' });
    expect(entryOf(out, 0, 5, 40)).toMatchObject({ kind: 'own' });
  });
});

describe('mistakes: first match wins (F6)', () => {
  it('neutralised over contact over traffic', () => {
    // car 1 600 ms behind car 0 throughout; lap 4: an SC over segments 10..19 with a collision of car 1 in segment 12,
    // and a collision of car 1 in segment 30 (in traffic)
    const runs: CarRun[] = [
      { car: 0, startAt: 0, laps: 6 },
      { car: 1, startAt: 600, laps: 6, lapOver: (n) => (n === 4 ? { scShare: 0.2 } : {}) },
    ];
    const from = boundaryAt(runs[0]!, 4, 10);
    const to = boundaryAt(runs[0]!, 4, 21);
    const phases = sessionPhase([
      { kind: 'neutralised', at: from, detail: scDetail(from) },
      { kind: 'racing', at: to },
    ]);
    const events = [collision(1, boundaryAt(runs[1]!, 4, 12) + 100), collision(1, boundaryAt(runs[1]!, 4, 30) + 100)];
    const out = run(raceOf({ runs, phases, events }));
    expect(entryOf(out, 1, 4, 12)).toMatchObject({ kind: 'neutralised' });
    expect(entryOf(out, 1, 4, 30)).toMatchObject({ kind: 'contact' });
    expect(entryOf(out, 1, 4, 35)).toMatchObject({ kind: 'traffic' });
  });
});

describe('mistakes: pit visits (F6)', () => {
  it('a segment in the pit lane has no entry: a pit visit is no mistake', () => {
    const runs = pair(6, [{ lap: 4, segment: 48, ms: 20_000 }], { lapOver: (n) => (n === 4 ? { inLap: true } : n === 5 ? { outLap: true } : {}) });
    const entry = boundaryAt(runs[0]!, 4, 46) + 100;
    const exit = boundaryAt(runs[0]!, 5, 3) + 100;
    const locations = {
      0: location(0, [
        { kind: 'pitLane', at: entry },
        { kind: 'track', at: exit },
      ]),
    };
    const out = run(raceOf({ runs, locations }));
    expect(entryOf(out, 0, 4, 48)).toBeUndefined();
    expect(entryOf(out, 0, 5, 1)).toBeUndefined();
    expect(entryOf(out, 0, 4, 40)).toMatchObject({ kind: 'own' });
    expect(entryOf(out, 0, 5, 10)).toMatchObject({ kind: 'own' });
  });
});

describe('mistakes: incremental (F6, C31.3)', () => {
  // Three cars: car 1 in car 0's traffic, an SC over lap 3, a collision of car 2 in lap 4. The run goes to lap 5, is
  // rewound to the middle of lap 4 (C27) and goes on in another timeline: car 0's 6 s off in lap 5 never happened, it
  // loses 3 s in lap 5 segment 35 instead, and car 2 hits a car in lap 5 segment 8.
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

  it('stepped through a race, at every step its output equals the output from scratch', () => {
    expectSteps([{ race: raceBefore, times: every(0, endOf(raceBefore)) }]);
  });

  it('across a rewind into another timeline, at every step, the rewind’s included, its output equals the output from scratch', () => {
    const rewindTo = boundaryAt(before[0]!, 4, 25);
    const rewindFrom = boundaryAt(before[0]!, 5, 30);
    // the two timelines agree up to the rewind's target
    expect(viewAt(raceAfter, rewindTo).history).toEqual(viewAt(raceBefore, rewindTo).history);
    expectSteps([
      { race: raceBefore, times: every(0, rewindFrom) },
      { race: raceAfter, times: every(rewindTo, endOf(raceAfter)), rewound: true },
    ]);
    // and the off that never happened is gone
    const out = run(raceAfter);
    expect(entryOf(out, 0, 5, 20)?.big).toBe(false);
    expect(entryOf(out, 0, 5, 35)?.lossMs).toBeCloseTo(3_000, -1);
  });
});

// --- stepping: `init` once, then `update` per step, compared with `init` over each step's view ---

/** One stretch of a run: the race's views at `times`; `rewound`: its first view comes from a flashback (C27, C30). */
type Stretch = { race: Race; times: readonly number[]; rewound?: boolean };

/**
 * Runs the calculator (through its guarded view, C41) over the stretches: `init` on the first view, then `update` with
 * each next view's delta from the one before, `rewound` on a stretch's first view where it says so; at every step its
 * output equals the output from scratch (C31.3).
 */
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
      expect(c.output(acc, view), `stretch ${k} at ${t}`).toEqual(runAt(view));
      prev = view;
    });
  });
}

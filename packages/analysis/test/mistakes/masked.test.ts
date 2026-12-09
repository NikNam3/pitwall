// D15 (run5 revision §6; review 3 N4; `diag.md` §4): a big mistake is no longer masked by the yellow, SC or VSC its own
// incident raises. The projection holds mini-sector crossings, not the frame a loss began, so the rule is by the
// mini-sector's start: a mini-sector is `neutralised` if a neutralising span (the projection's `situationAt`, C26; an
// open one through the situation, C20) covers its start frame; one in which such a span opens is `own` or `contact`
// only when its loss is big (the masked case: the car's own incident raised the flag), else `neutralised`; one no
// neutralising span touches is classified as before. The calculator stays incremental = from scratch (C31).
import { describe, expect, it } from 'vitest';
import type { RaceEvent } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { event } from '../../../../test-support/builders/index.ts';
import {
  APART_MS,
  boundaryAt,
  calc,
  car,
  deltaOf,
  endOf,
  entryOf,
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

/** Car 0 from 0 and car 1 `APART_MS` behind, eight laps at 90 s, car 0 with `delays`. */
const pair = (delays: readonly Delay[]): CarRun[] => [
  { car: 0, startAt: 0, laps: 8, delays },
  { car: 1, startAt: APART_MS, laps: 8 },
];

const collision = (id: number, at: number): RaceEvent => event({ kind: 'collision', at, frame: at, carId: car(id) });

/** Zones 0, 1 (segments 20–29) and 2 (from segment 30); zone 1 with `steps` after its green from 0. */
const zones = (steps: Parameters<typeof zoneFlags>[2]) => [...zoneFlags(0, 0), ...zoneFlags(1, 0.4, steps), ...zoneFlags(2, 0.6)];

// Car 0's mini-sector 25 of lap 5 lies in zone 1; `start` its start, the loss inside it.
const BIG: Delay = { lap: 5, segment: 25, ms: 6_000 };
const SMALL: Delay = { lap: 5, segment: 25, ms: 1_500 };
const startOf = (runs: readonly CarRun[]): number => boundaryAt(runs[0]!, 5, 25);

/** The neutralising spans of each kind, opening at `at` and ending at `to`, as `raceOf`'s `spans` / `phases`. */
const neutralising = {
  yellow: (at: number, to: number) => ({ spans: zones([{ kind: 'yellow', at }, { kind: 'green', at: to }]) }),
  SC: (at: number, to: number) => ({ phases: sessionPhase([{ kind: 'neutralised', at, detail: scDetail(at, 'SC') }, { kind: 'racing', at: to }]) }),
  VSC: (at: number, to: number) => ({ phases: sessionPhase([{ kind: 'neutralised', at, detail: scDetail(at, 'VSC') }, { kind: 'racing', at: to }]) }),
} as const;

describe('D15: a span opening in a mini-sector with a big loss: the car’s own incident raised it, the loss counts', () => {
  const runs = pair([BIG]);
  const start = startOf(runs);
  const to = boundaryAt(runs[0]!, 6, 0);

  for (const kind of ['yellow', 'SC', 'VSC'] as const) {
    it(`a ${kind} opening 2 s into car 0's 6 s loss: that mini-sector own and big; its next one, whose start the ${kind} covers, neutralised`, () => {
      const out = run(raceOf({ runs, ...neutralising[kind](start + 2_000, to) }));
      expect(entryOf(out, 0, 5, 25)).toMatchObject({ kind: 'own', big: true });
      expect(entryOf(out, 0, 5, 25)?.lossMs).toBeCloseTo(6_000, -1);
      expect(entryOf(out, 0, 5, 26)).toMatchObject({ kind: 'neutralised' });
      // the mini-sector before it, which no span touches: as before
      expect(entryOf(out, 0, 5, 24)).toMatchObject({ kind: 'own', big: false });
    });
  }

  it('a collision in it as well: contact and big', () => {
    const out = run(raceOf({ runs, events: [collision(0, start + 1_000)], ...neutralising.yellow(start + 2_000, to) }));
    expect(entryOf(out, 0, 5, 25)).toMatchObject({ kind: 'contact', big: true });
  });

  it('the yellow still open (C20): the same, from the situation', () => {
    const race = raceOf({ runs, spans: zones([{ kind: 'yellow', at: start + 2_000 }]) });
    const out = run(race, boundaryAt(runs[0]!, 5, 30));
    expect(entryOf(out, 0, 5, 25)).toMatchObject({ kind: 'own', big: true });
    expect(entryOf(out, 0, 5, 27)).toMatchObject({ kind: 'neutralised' });
  });

  it('car 1, reaching the zone while the yellow car 0 raised is out: neutralised', () => {
    const out = run(raceOf({ runs, ...neutralising.yellow(start + 2_000, to + APART_MS) }));
    expect(entryOf(out, 1, 5, 25)).toMatchObject({ kind: 'neutralised' });
  });
});

describe('D15: a car slowing for a span already out stays neutralised, however big its loss', () => {
  const runs = pair([BIG]);
  const start = startOf(runs);
  const to = boundaryAt(runs[0]!, 6, 0);

  for (const kind of ['yellow', 'SC', 'VSC'] as const) {
    it(`a ${kind} out since before the mini-sector's start: car 0's 6 s there is neutralised`, () => {
      const out = run(raceOf({ runs, ...neutralising[kind](boundaryAt(runs[0]!, 5, 0), to) }));
      expect(entryOf(out, 0, 5, 25)).toMatchObject({ kind: 'neutralised' });
    });
  }

  it('a span opening exactly on the mini-sector’s start covers its start frame: neutralised', () => {
    const out = run(raceOf({ runs, ...neutralising.SC(start, to) }));
    expect(entryOf(out, 0, 5, 25)).toMatchObject({ kind: 'neutralised' });
  });
});

describe('D15: a small loss in a mini-sector where another car’s flag opens stays neutralised', () => {
  const runs = pair([SMALL]);
  const start = startOf(runs);
  const to = boundaryAt(runs[0]!, 6, 0);

  for (const kind of ['yellow', 'SC', 'VSC'] as const) {
    it(`a ${kind} opening 1 s into car 0's 1.5 s loss: neutralised`, () => {
      const out = run(raceOf({ runs, ...neutralising[kind](start + 1_000, to) }));
      expect(entryOf(out, 0, 5, 25)).toMatchObject({ kind: 'neutralised', big: false });
    });
  }

  it('with a collision in it: still neutralised (contact counts only with a big loss there)', () => {
    const out = run(raceOf({ runs, events: [collision(0, start + 500)], ...neutralising.yellow(start + 1_000, to) }));
    expect(entryOf(out, 0, 5, 25)).toMatchObject({ kind: 'neutralised' });
  });
});

describe('D15: incremental = from scratch (C31.3)', () => {
  const runs = pair([BIG]);
  const start = startOf(runs);
  const race = raceOf({ runs, ...neutralising.yellow(start + 2_000, boundaryAt(runs[0]!, 6, 0)) });

  it('stepped every 900 ms through laps 4–6, at every step its output equals the output from scratch', () => {
    const c = calc();
    const times = Array.from({ length: Math.floor((boundaryAt(runs[1]!, 7, 0) - boundaryAt(runs[0]!, 4, 0)) / 900) }, (_, i) => boundaryAt(runs[0]!, 4, 0) + i * 900);
    let prev: EngineView = viewAt(race, times[0]!);
    let acc = c.init(prev);
    for (const t of times.slice(1)) {
      const plain = viewAt(race, t);
      const delta = deltaOf(prev, plain);
      const view = viewAt(race, t, delta);
      acc = c.update(acc, delta, view);
      expect(c.output(acc, view), `at ${t}`).toEqual(runAt(view));
      prev = view;
    }
    expect(entryOf(runAt(viewAt(race, endOf(race as Race))), 0, 5, 25)).toMatchObject({ kind: 'own', big: true });
  });
});

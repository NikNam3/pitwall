// B6FIX (C89 review of batch 6, finding 2; C25): the windowed form of `currentCrossings`. `currentCrossingPositions(list,
// from, to, segments?)` gives the positions in `[from, to)` whose crossings `currentCrossings(list)` keeps, ascending,
// only those of `segments` when given; the mini-sector recorder's rule (a crossing supersedes the newest earlier
// crossing of its car, lap and segment within the car's current lap; a crossing of another lap begins the car's current
// lap) is stated once, there, so it reads past `to` only until every car seen in the window has begun another lap.
import { describe, expect, it } from 'vitest';
import { carId, currentCrossingPositions, currentCrossings, type MiniSectorCrossing } from '../src/index.ts';

const SEGMENTS = 10;
const LAP_MS = 10_000;

/** One pass of `car` over lap `lap`, segments `from`..`to`, starting at `at` (one segment per second). */
const pass = (car: number, lap: number, at: number, from = 0, to = SEGMENTS - 1): MiniSectorCrossing[] =>
  Array.from({ length: to - from + 1 }, (_, k) => ({ carId: carId(car), lap, segment: from + k, at: at + k * 1000, frame: at + k * 1000 }));

/**
 * The list in log order with each crossing's `supersedes` as the mini-sector recorder sets it: the newest earlier
 * crossing of its car, lap and segment within the car's current lap (a crossing of another lap begins a new one).
 */
function recorded(crossings: readonly MiniSectorCrossing[]): MiniSectorCrossing[] {
  const sorted = [...crossings].sort((a, b) => a.at - b.at || a.carId - b.carId);
  const current = new Map<number, { lap: number; refs: number[] }>();
  return sorted.map((c, index) => {
    const kept = current.get(c.carId);
    const lap = kept?.lap === c.lap ? kept : { lap: c.lap, refs: [] };
    const earlier = lap.refs[c.segment];
    lap.refs[c.segment] = index;
    current.set(c.carId, lap);
    return earlier === undefined ? c : { ...c, supersedes: { list: 'crossings', index: earlier } };
  });
}

/**
 * Three cars over laps 1–4: car 0 restarts lap 2 at the line after 6 segments (its first pass's segments 0–5 superseded);
 * car 1 restarts lap 3 twice (segments 0–3, then 0–7, then the full lap); car 2 never restarts. Cars start 300 ms apart.
 */
const LIST: MiniSectorCrossing[] = recorded([
  ...pass(0, 1, 0),
  ...pass(0, 2, LAP_MS, 0, 5),
  ...pass(0, 2, 2 * LAP_MS),
  ...pass(0, 3, 3 * LAP_MS),
  ...pass(0, 4, 4 * LAP_MS),
  ...pass(1, 1, 300),
  ...pass(1, 2, LAP_MS + 300),
  ...pass(1, 3, 2 * LAP_MS + 300, 0, 3),
  ...pass(1, 3, 3 * LAP_MS + 300, 0, 7),
  ...pass(1, 3, 4 * LAP_MS + 300),
  ...pass(1, 4, 5 * LAP_MS + 300),
  ...pass(2, 1, 600),
  ...pass(2, 2, LAP_MS + 600),
  ...pass(2, 3, 2 * LAP_MS + 600),
  ...pass(2, 4, 3 * LAP_MS + 600),
]);

/** `currentCrossings(list)` restricted to the window (by identity), with `segments` when given. */
const expected = (list: readonly MiniSectorCrossing[], from: number, to: number, segments?: ReadonlySet<number>): number[] => {
  const kept = new Set(currentCrossings(list));
  const out: number[] = [];
  for (let p = Math.max(0, from); p < Math.min(to, list.length); p++) {
    const c = list[p] as MiniSectorCrossing;
    if (kept.has(c) && (segments === undefined || segments.has(c.segment))) out.push(p);
  }
  return out;
};

describe('currentCrossingPositions: currentCrossings over a window of the list (C25)', () => {
  it('the fixture holds superseded crossings, some superseded from beyond a window', () => {
    expect(LIST.filter((c) => c.supersedes !== undefined).length).toBeGreaterThan(10);
    expect(currentCrossings(LIST).length).toBeLessThan(LIST.length);
  });

  it('equals currentCrossings restricted to every window [from, to) (step 3 over the list)', () => {
    for (let from = 0; from <= LIST.length; from += 3) {
      for (let to = from; to <= LIST.length; to += 5) {
        expect(currentCrossingPositions(LIST, from, to), `[${from}, ${to})`).toEqual(expected(LIST, from, to));
      }
    }
  });

  it('a window ending inside a pass that a restart later supersedes leaves that pass out', () => {
    // car 1's first pass of lap 3 (segments 0–3), the window ending right after it: a later restart supersedes it all
    const first = LIST.findIndex((c) => c.carId === carId(1) && c.lap === 3 && c.segment === 0);
    const end = LIST.findIndex((c, i) => i > first && c.carId === carId(1) && c.lap === 3 && c.segment === 3) + 1;
    const got = currentCrossingPositions(LIST, first, end);
    expect(got.some((p) => (LIST[p] as MiniSectorCrossing).carId === carId(1))).toBe(false);
    expect(got).toEqual(expected(LIST, first, end));
  });

  it('with segments: only crossings of those segments, else the same', () => {
    const segments = new Set([0, 4, 9]);
    for (let from = 0; from <= LIST.length; from += 7) {
      for (let to = from; to <= LIST.length; to += 11) {
        expect(currentCrossingPositions(LIST, from, to, segments), `[${from}, ${to})`).toEqual(expected(LIST, from, to, segments));
      }
    }
  });

  it('an empty window or list gives none', () => {
    expect(currentCrossingPositions(LIST, 5, 5)).toEqual([]);
    expect(currentCrossingPositions([], 0, 10)).toEqual([]);
  });

  it("reads past the window only until every car seen in it has begun another lap (the recorder's rule)", () => {
    // the window: car 0's and car 2's laps 1 (car 1's lap 1 too); car 0 then restarts lap 2, so the first crossing
    // of another lap of each car seen bounds what the helper may read
    const from = 0;
    const to = LIST.findIndex((c) => c.lap === 2);
    const seen = new Map<number, number>();
    for (let p = from; p < to; p++) seen.set((LIST[p] as MiniSectorCrossing).carId, (LIST[p] as MiniSectorCrossing).lap);
    let last = to - 1;
    for (const [car, lap] of seen) {
      const begun = LIST.findIndex((c, i) => i >= to && c.carId === car && c.lap !== lap);
      last = Math.max(last, begun);
    }
    expect(last).toBeLessThan(LIST.length - 1);
    const guarded = new Proxy(LIST, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key) && Number(key) > last) throw new Error(`read position ${key} beyond ${last}`);
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    expect(currentCrossingPositions(guarded, from, to)).toEqual(expected(LIST, from, to));
  });
});

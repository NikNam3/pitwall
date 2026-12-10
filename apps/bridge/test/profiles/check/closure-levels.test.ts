// The closure check reads each held-out round at its own session values (task CLOSURELEVEL; supervisor ruling
// 2026-12-01; plan 2 Task X1; R35, R40; C43, C62a "In a run", C86): `closureFolds` models each held session as a live
// run models it at that session's end: every kind-1 value at the held session's own session value (the fold's learned
// value updated by the observations of the held round's sessions, through the entry's round and session levels; the
// fold's τs), every other value at the fold's learned value, else declared. Today's definition (`todayFolds`, the
// closure before the task): every value the fold's learned value, so a held round at its own level carries the level
// gap in every window's residual.
// - a round whose level differs strongly from its track's other rounds closes within noise (today: the gap);
// - a world whose chain holds no kind-1 value gives today's rows, deep equal; a world without level differences gives
//   today's rows within noise.
// Synthetic sessions only (C84).
import { describe, expect, it } from 'vitest';
import { closure, learnedModel, windowsOf, type ClosureRow, type Window, type WindowKind } from '@pitwall/analysis';
import { unknown, type EntryKey, type ProfileId } from '@pitwall/domain';
import { asOfFramesOf, closureFoldReads, closureFolds, type ClosureSession } from '../../../src/profiles/check/closure.ts';
import { foldPlan } from '../../../src/profiles/check/held-out.ts';
import { heldAsOfName, memoryStatsCache, runChain, sessionName, type ChainInput, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { T_MS } from '../../../../../packages/analysis/test/shared/closure/support.ts';
import { BASE_ID, BASE_KEY, closureWorld, LEVEL_TRACK, type WorldRound } from './closure-world.ts';

/** The window kinds whose terms the world's model holds exactly (a stop's cost is the declared one, not the simulated one). */
const EXACT_KINDS: readonly WindowKind[] = ['stint', 'stintStart', 'start'];

/** The level gap of round `hi`: 1.5 % of T, well inside the planted round level's spread (2 %). */
const GAP = 0.015;
const LEVEL: readonly WorldRound[] = [
  { round: 'r0', levelMs: T_MS },
  { round: 'r1', levelMs: T_MS },
  { round: 'r2', levelMs: T_MS },
  { round: 'hi', levelMs: T_MS * (1 + GAP) },
];
const FLAT: readonly WorldRound[] = LEVEL.map((r) => ({ ...r, levelMs: T_MS }));

/** The closure before the task: per round, the chain on every other round, every value the fold's learned value, else declared. */
function todayFolds(sessions: readonly ChainSession[], chain: Omit<ChainInput, 'sessions' | 'stats'>): ClosureSession[] {
  const stats = memoryStatsCache();
  const rounds = new Map<string, ChainSession[]>();
  for (const s of sessions) rounds.set(s.round, [...(rounds.get(s.round) ?? []), s]);
  const keys = chain.entries.map((e) => e.key);
  const out: ClosureSession[] = [];
  for (const members of rounds.values()) {
    const training = sessions.filter((s) => !members.includes(s));
    const fold = training.some((s) => !s.open) ? runChain({ ...chain, sessions: training, stats }) : undefined;
    const read = (profile: ProfileId, key: EntryKey) => fold?.values[profile]?.[key] ?? chain.declared(profile, key);
    for (const m of members) {
      const model = learnedModel(m.slice, read, keys);
      out.push({ slice: m.slice, rows: closure(m.slice, model.values, model.stop, windowsOf(m.slice.projection)) });
    }
  }
  return out;
}

/**
 * Every held session's as-of levels' reported spreads (D6), by `heldAsOfName`: per round the fold's reads
 * (`closureFoldReads`, as `closureFolds` runs them), the track's T as of each of its sessions' as-of frames.
 */
function asOfSpreads(sessions: readonly ChainSession[], chain: Omit<ChainInput, 'sessions' | 'stats'>): Map<string, number> {
  const plan = foldPlan(sessions, 'round');
  const input: ChainInput = { ...chain, sessions: plan.once, stats: memoryStatsCache() };
  const asOf = Object.fromEntries(plan.once.map((s) => [sessionName(s.ref), asOfFramesOf(s.slice)]));
  const out = new Map<string, number>();
  for (const unit of plan.units) {
    const reads = closureFoldReads(input, plan.once, unit, [BASE_ID], asOf);
    for (const [at, own] of Object.entries(reads?.held ?? {})) {
      const v = own[LEVEL_TRACK]?.[BASE_KEY];
      if (v !== undefined) out.set(at, v.total);
    }
  }
  return out;
}

/** The frame a window reads its values as of (D6), as `closure` asks it: `closure` over that window alone. */
function windowAsOf(slice: ClosureSession['slice'], window: Window): number {
  const frames = new Set<number>();
  closure(
    slice,
    (_car, _role, _compound, at) => {
      if (at !== undefined) frames.add(at);
      return unknown('notApplicable');
    },
    () => unknown('notApplicable'),
    [window],
  );
  expect(frames.size, 'a window reads its values as of one frame').toBe(1);
  return [...frames][0] as number;
}

const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const se = (xs: readonly number[]): number => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
/** Each row's residual per lap. */
const perLap = (rows: readonly ClosureRow[]): number[] => rows.map((r) => r.residualMs / r.window.laps.length);
const ofKind = (rows: readonly ClosureRow[], kind: WindowKind): ClosureRow[] => rows.filter((r) => r.window.kind === kind);
const roundOf = (folds: readonly ClosureSession[], round: string): ClosureSession[] => folds.filter((f) => f.slice.round === round);
const nameOf = (f: ClosureSession): string => sessionName(f.slice.ref);

describe('closureFolds: a held round at its own level closes within noise (CLOSURELEVEL; C62a "In a run")', () => {
  const world = closureWorld(LEVEL);

  it("the premise: today's closure carries round hi's level gap in every exact window, and the other rounds hi's pull on their fold", () => {
    const today = todayFolds(world.sessions, world.chain);
    const hi = roundOf(today, 'hi');
    expect(hi.map((f) => f.slice.kind).sort()).toEqual(['practice', 'race']);
    for (const f of hi) {
      for (const kind of EXACT_KINDS) {
        const r = perLap(ofKind(f.rows, kind));
        if (kind === 'start' && f.slice.kind !== 'race') continue;
        expect(r.length, `${nameOf(f)} ${kind}`).toBeGreaterThan(2);
        // every lap ≈ the gap (× the lap formula's slope in T, ≈ 1) over the fold's track level
        expect(mean(r), `${nameOf(f)} ${kind} residual per lap`).toBeGreaterThan(0.5 * GAP * T_MS);
      }
    }
    // every other round's fold learns T from round hi's practice too (one of its three): a third of the gap below
    for (const round of ['r0', 'r1', 'r2'])
      for (const f of roundOf(today, round)) {
        const r = perLap(ofKind(f.rows, 'stint'));
        expect(mean(r), `${nameOf(f)} stint residual per lap`).toBeLessThan(-0.2 * GAP * T_MS);
      }
  });

  it("every held session's exact windows close within noise: its level (session-levels.base) at its own session value, round hi's included", () => {
    const folds = closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID]);
    expect(folds.map(nameOf)).toEqual(world.sessions.map((s) => sessionName(s.ref)));
    for (const f of folds) {
      for (const kind of EXACT_KINDS) {
        if (kind === 'start' && f.slice.kind !== 'race') continue;
        const r = perLap(ofKind(f.rows, kind));
        expect(r.length, `${nameOf(f)} ${kind}`).toBeGreaterThan(2);
        expect(Math.abs(mean(r)), `${nameOf(f)} ${kind} residual per lap ${mean(r)}`).toBeLessThan(4 * se(r) + 1);
      }
    }
  });

  // ported (FIXRUN5 D6, R88): the race also observes its own laps before each window, at the same level here
  it("round hi's race, which teaches no base lap, closes at its round's level (its practice, and its own laps before each window)", () => {
    const folds = closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID]);
    const race = roundOf(folds, 'hi').find((f) => f.slice.kind === 'race') as ClosureSession;
    expect(race).toBeDefined();
    const r = perLap(ofKind(race.rows, 'stint'));
    // far below the gap: a few ms of the practice's mean noise and the session level's spread
    expect(Math.abs(mean(r))).toBeLessThan(0.05 * GAP * T_MS);
  });
});

describe('closureFolds without level differences: today\'s rows (CLOSURELEVEL)', () => {
  it("a chain holding no kind-1 value gives today's rows, deep equal (no session value is computed)", () => {
    const world = closureWorld(LEVEL, { baseKind: 3 });
    expect(closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID])).toEqual(todayFolds(world.sessions, world.chain));
  });

  // ported (FIXRUN5 D6, supervisor ruling fix round 3): each window reads its level as of its start, from as few as one
  // own lap, so each window is bounded by the noise of the level it read (its reported spread), not a fixed bound
  it("a world whose rounds all run at one level gives today's rows within the noise of each window's as-of level, window by window", () => {
    const world = closureWorld(FLAT);
    const today = todayFolds(world.sessions, world.chain);
    const folds = closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID]);
    expect(folds.map(nameOf)).toEqual(today.map(nameOf));
    const spreads = asOfSpreads(world.sessions, world.chain);
    folds.forEach((f, i) => {
      const t = today[i] as ClosureSession;
      expect(f.rows.map((r) => r.window)).toEqual(t.rows.map((r) => r.window));
      const name = nameOf(f);
      f.rows.forEach((r, j) => {
        const was = t.rows[j] as ClosureRow;
        const at = heldAsOfName(name, windowAsOf(f.slice, r.window));
        const spread = spreads.get(at);
        expect(spread, `${at}: the as-of level's reported spread`).toBeDefined();        // a session value moves off the learned value only by the noise of what it observed: within 4 of its reported spreads
        expect(Math.abs(r.residualMs - was.residualMs) / r.window.laps.length, `${name} ${r.window.kind} car ${r.car} (as of ${at}, ± ${spread})`).toBeLessThan(4 * (spread as number));
      });
    });  });
});

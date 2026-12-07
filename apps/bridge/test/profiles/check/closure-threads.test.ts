// The closure's folds on worker threads (`profiles closure --threads n`; task CLOSURETHREADS; plan 2 Task X1; C2, C47,
// C58, C84), the check's thread machinery reused (`FoldWork`, the handed-over statistics, `fold-worker.ts`):
// - thread invariance: on the level world (`closure-world.ts`: round `hi` at its own level, so the held session values
//   of `levels` matter; and the same world whose chain holds no kind-1 value) the closure's sessions and rows at 1 and 3
//   threads are identical, row for row and in order, and equal the in-process `closureFolds` (the oracle); with
//   `maxFolds: 2` the first two rounds' sessions of the oracle, in its order;
// - a thread never measures a statistic: every estimator's `measure` throws inside a fold thread, and the closure on 3
//   threads still gives the oracle's rows (every statistic measured once here and handed over);
// - progress: one `onFold` per fold run, its index in fold order, `of` the folds of the whole closure, its round.
// Never a timer assertion. Synthetic sessions only (C84).
// Cost (task CTSLOW): each world, its oracle and each distinct closure run (args, threads, maxFolds) built once per file
// and shared by the cases that read them; the oracle shares its world's sessions, so a deep compare walks the rows, the
// slices being the same objects.
import { describe, expect, it } from 'vitest';
import { closureFolds, closureFoldsOnThreads, type ClosureSession, type ClosureThreadsOptions, type ClosureThreadsResult } from '../../../src/profiles/check/closure.ts';
import type { FoldDone } from '../../../src/profiles/check/held-out.ts';
import { memoryStatsCache } from '../../../src/profiles/learn/chain.ts';
import { T_MS } from '../../../../../packages/analysis/test/shared/closure/support.ts';
import { BASE_ID, chainWork, closureWorld, type ClosureWorldArgs, type WorldRound } from './closure-world.ts';

/** The module a fold worker imports: the level world (`chainWork`). */
const CLOSURE_WORLD = new URL('./closure-world.ts', import.meta.url).href;

/** Four rounds, round `hi` 1.5 % above the others (closure-levels.test.ts' world). */
const LEVEL: readonly WorldRound[] = [
  { round: 'r0', levelMs: T_MS },
  { round: 'r1', levelMs: T_MS },
  { round: 'r2', levelMs: T_MS },
  { round: 'hi', levelMs: T_MS * 1.015 },
];
const ROUNDS = LEVEL.map((r) => r.round);

/** The world's cases: its own kind-1 level (session values read), and no kind-1 value (none). */
const CASES: readonly { label: string; args: ClosureWorldArgs }[] = [
  { label: 'the level at the held session value', args: {} },
  { label: 'no kind-1 value', args: { baseKind: 3 } },
];

/** `f` computed once per argument (by its JSON) in this file. */
function once<A, R>(f: (a: A) => R): (a: A) => R {
  const memo = new Map<string, R>();
  return (a) => {
    const k = JSON.stringify(a);
    if (!memo.has(k)) memo.set(k, f(a));
    return memo.get(k) as R;
  };
}

/**
 * The level world of `args`; the guarded one on the unguarded world's sessions, its own chain (`chainWork`, what its
 * fold threads build): the guard changes only the estimators' `measure`, never a session.
 */
const worldOf = once((args: ClosureWorldArgs): ReturnType<typeof closureWorld> => {
  if (args.guardThreads !== true) return closureWorld(LEVEL, args);
  const { guardThreads: _, ...unguarded } = args;
  return { sessions: worldOf(unguarded).sessions, chain: chainWork(args) };
});

/** The in-process closure today (the oracle), over the world of `args`. */
const oracleOf = once((args: ClosureWorldArgs): ClosureSession[] => {
  const world = worldOf(args);
  return closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID]);
});
const oracle = (args: ClosureWorldArgs): { want: ClosureSession[] } => ({ want: oracleOf(args) });

/** The closure over the world of `args` on `threads` threads, its finished folds collected (each distinct run once). */
const run = once(async (r: { args: ClosureWorldArgs; threads: number; maxFolds?: number }): Promise<{ result: ClosureThreadsResult; done: FoldDone[] }> => {
  const world = worldOf(r.args);
  const done: FoldDone[] = [];
  const result = await closureFoldsOnThreads({
    chain: world.chain,
    work: { moduleHref: CLOSURE_WORLD, args: r.args },
    sessions: world.sessions,
    levels: [BASE_ID],
    threads: r.threads,
    ...(r.maxFolds !== undefined && { maxFolds: r.maxFolds }),
    onFold: (d) => done.push(d),
  });
  return { result, done };
});
const onThreads = (args: ClosureWorldArgs, threads: number, o: Partial<Pick<ClosureThreadsOptions, 'maxFolds'>> = {}) =>
  run({ args, threads, ...(o.maxFolds !== undefined && { maxFolds: o.maxFolds }) });

/** The sessions' rows by session (the slice's ref, kind and round, each row as is), in order. */
const rowsOf = (xs: readonly ClosureSession[]) => xs.map((x) => ({ ref: x.slice.ref, kind: x.slice.kind, round: x.slice.round, rows: x.rows }));

describe('closureFoldsOnThreads: the closure at any thread count is the in-process closure (CLOSURETHREADS)', () => {
  for (const c of CASES) {
    it(`at 1 thread: the oracle's sessions and rows, deep equal and in order (${c.label})`, async () => {
      const { want } = oracle(c.args);
      const { result } = await onThreads(c.args, 1);
      expect(result.sessions.length).toBe(want.length);
      // one deep compare: each session's slice and rows, in order
      expect(result.sessions).toEqual(want);
      expect(result.foldsRun).toBe(LEVEL.length);
      expect(result.foldsTotal).toBe(LEVEL.length);
    });

    // identical to 1 thread too: the test above holds 1 thread to the same oracle
    it(`at 3 threads: identical to the oracle, row for row and in order (${c.label})`, async () => {
      const { want } = oracle(c.args);
      const three = await onThreads(c.args, 3);
      // deep equal, not within a tolerance: the same values read on any thread, the rows built here (one deep compare:
      // each session's slice and rows, in order)
      expect(three.result.sessions).toEqual(want);
      expect(three.result.foldsRun).toBe(LEVEL.length);
      expect(three.result.foldsTotal).toBe(LEVEL.length);
    });
  }

  it('the premise: the level case reads held session values (its rows differ from the world without a kind-1 value)', () => {
    const level = oracle({}).want;
    const none = oracle({ baseKind: 3 }).want;
    expect(rowsOf(level).map((s) => s.rows)).not.toEqual(rowsOf(none).map((s) => s.rows));
  });

  for (const threads of [1, 3]) {
    it(`maxFolds 2 at ${threads} thread(s): the first two rounds' sessions of the oracle, in its order; folds run 2 of 4`, async () => {
      const { want } = oracle({});
      const first = new Set(ROUNDS.slice(0, 2));
      const { result } = await onThreads({}, threads, { maxFolds: 2 });
      expect(result.sessions).toEqual(want.filter((s) => first.has(s.slice.round)));
      expect(result.foldsRun).toBe(2);
      expect(result.foldsTotal).toBe(LEVEL.length);
    });
  }
});

describe('closureFoldsOnThreads: a thread never measures a statistic (CLOSURETHREADS; as the check, fold-worker.ts)', () => {
  it('every estimator\'s measure throws in a fold thread, and the closure on 3 threads gives the oracle\'s rows: every statistic measured here once and handed over', async () => {
    const { want } = oracle({});
    const guard: ClosureWorldArgs = { guardThreads: true };
    const { result } = await onThreads(guard, 3);
    expect(result.sessions).toEqual(want);
  });

  it('the premise: the guard lets this thread measure (in-process, the guarded world gives the oracle\'s rows)', () => {
    const world = worldOf({ guardThreads: true });
    expect(closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID])).toEqual(oracle({}).want);
  });
});

describe('closureFoldsOnThreads: per-fold progress (CLOSURETHREADS)', () => {
  for (const threads of [1, 3]) {
    it(`one onFold per fold, each index once in fold order, of the whole closure's folds, its round, its thread in 1…${threads} (${threads} thread(s))`, async () => {
      const { done } = await onThreads({}, threads);
      expect(done.length).toBe(LEVEL.length);
      const byIndex = [...done].sort((a, b) => a.index - b.index);
      expect(byIndex.map((d) => d.index)).toEqual([0, 1, 2, 3]);
      expect(byIndex.map((d) => d.held)).toEqual(ROUNDS);
      for (const d of done) {
        expect(d.of).toBe(LEVEL.length);
        expect(d.thread).toBeGreaterThanOrEqual(1);
        expect(d.thread).toBeLessThanOrEqual(threads);
        expect(d.seconds).toBeGreaterThanOrEqual(0);
        expect(d.rssMb).toBeGreaterThan(0);
      }
    });
  }

  it('with maxFolds 2: two folds, the first two rounds, each of the whole closure\'s 4', async () => {
    const { done } = await onThreads({}, 3, { maxFolds: 2 });
    expect([...done].sort((a, b) => a.index - b.index).map((d) => [d.index, d.of, d.held])).toEqual([
      [0, 4, 'r0'],
      [1, 4, 'r1'],
    ]);
  });
});

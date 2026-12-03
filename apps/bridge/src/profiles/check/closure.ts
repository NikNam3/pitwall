// The closure check's folds (race model Plan 2 Task X1; task CLOSURELEVEL; C62a "In a run"): `profiles closure`'s
// work over the sessions it read, leave-round-out.
import { closure, learnedModel, windowsOf, type ClosureRow } from '@pitwall/analysis';
import type { EntryKey, ProfileId } from '@pitwall/domain';
import { chainOrder, type DeepReadonly, type ProfileValues, type SessionSlice } from '@pitwall/engine/readers';
import { runChain, sessionName, STAGES, statOf, type ChainInput, type ChainSession, type StatsCache } from '../learn/chain.ts';
import { foldPlan, rssMb, startFoldThreads, type FoldDone, type FoldUnit, type FoldWork } from './held-out.ts';

/** One held session's closure: its slice and its rows. */
export type ClosureSession = { slice: DeepReadonly<SessionSlice>; rows: ClosureRow[] };

/**
 * `profiles closure`'s folds (X1; CLOSURELEVEL): the sessions once (by `sessionName`); per round (in order of first
 * appearance), M7a's chain on every other round's sessions, then each of the round's sessions (in order) closed window
 * by window against `learnedModel` on the fold's values (X1: leave-round-out), the level nuisance excepted (user
 * 2026-12-01, option a): each value of an estimator `levels` names (the CLI's: `session-levels.levels` only, user
 * 2026-12-01: the closure holds the base lap time's level, never driver-pace's offset or the pass difficulty) at the held
 * session's own session value (`runChain`'s `sessionValues`, `RunOptions.held`, as the held-out check reads it:
 * from its round's sessions that started before it and its own, ties by the listing's order, CHECKEARLY), every
 * other value at the fold's learned value, else declared, so a window's own terms never absorb its residual.
 */
export function closureFolds(sessions: readonly ChainSession[], chain: Omit<ChainInput, 'sessions' | 'stats'>, stats: StatsCache, levels: readonly string[]): ClosureSession[] {
  const plan = foldPlan(sessions, 'round');
  const input: ChainInput = { ...chain, sessions: plan.once, stats };
  return plan.units.flatMap((unit) => closureRows(chain, plan.once, unit, closureFoldReads(input, plan.once, unit, levels)));
}

/**
 * The values a closure fold's rows read (CLOSURETHREADS), what a fold thread answers (it holds no projection): the
 * fold's learned values, and per held session (by `sessionName`) its own session value of each value of an estimator
 * `levels` names (`heldValueOf`'s, the first in its order); none when no closed session trains the fold.
 */
export type ClosureFoldReads = { values: ProfileValues; held: Record<string, ProfileValues> };

/** One closure fold's chain (`unit` the held round): `runChain` on every other session of `once`, the round's sessions held; its reads (`ClosureFoldReads`). */
export function closureFoldReads(input: ChainInput, once: readonly ChainSession[], unit: FoldUnit, levels: readonly string[]): ClosureFoldReads | undefined {
  const inUnit = new Set(unit.members);
  const members = once.filter((s) => inUnit.has(sessionName(s.ref)));
  const training = once.filter((s) => !inUnit.has(sessionName(s.ref)));
  if (!training.some((s) => !s.open)) return undefined;
  const fold = runChain({ ...input, sessions: training }, { held: members, listing: once });
  const held: Record<string, ProfileValues> = {};
  for (const m of members) {
    const name = sessionName(m.ref);
    const own: ProfileValues = {};
    // `heldValueOf`'s order: the human stage, then the AI stage, each estimator in turn; the first value found wins
    for (const stage of ['human', 'ai'] as const) {
      for (const [id, byName] of Object.entries(fold.held?.[stage] ?? {})) {
        if (!levels.includes(id)) continue;
        for (const [profile, byKey] of Object.entries(byName[name] ?? {})) {
          for (const [key, v] of Object.entries(byKey)) {
            const at = (own[profile] ??= {});
            if (at[key] === undefined) at[key] = v;
          }
        }
      }
    }
    held[name] = own;
  }
  return { values: fold.values, held };
}

/**
 * The held round's sessions closed (in `once`'s order) window by window against `learnedModel` on the fold's reads: each
 * read the held session's own value of a `levels` estimator, else the fold's learned value, else the declared default.
 */
function closureRows(chain: Omit<ChainInput, 'sessions' | 'stats'>, once: readonly ChainSession[], unit: FoldUnit, reads: ClosureFoldReads | undefined): ClosureSession[] {
  const inUnit = new Set(unit.members);
  const keys = chain.entries.map((e) => e.key);
  return once
    .filter((s) => inUnit.has(sessionName(s.ref)))
    .map((m) => {
      const own = reads?.held[sessionName(m.ref)];
      const read = (profile: ProfileId, key: EntryKey) => (reads === undefined ? undefined : (own?.[profile]?.[key] ?? reads.values[profile]?.[key])) ?? chain.declared(profile, key);
      const model = learnedModel(m.slice, read, keys);
      return { slice: m.slice, rows: closure(m.slice, model.values, model.stop, windowsOf(m.slice.projection)) };
    });
}

/** `closureFoldsOnThreads`' input (CLOSURETHREADS): the chain, what each fold thread builds it from, the sessions, the level estimators, the thread count (≥ 1), the first `maxFolds` rounds only, each finished fold. */
export type ClosureThreadsOptions = {
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  /** What each fold thread builds its chain from; needed with more than one thread. */
  work?: FoldWork;
  sessions: readonly ChainSession[];
  levels: readonly string[];
  threads: number;
  /** Only the first n rounds in `closureFolds`' order. */
  maxFolds?: number;
  /** Each finished fold: its index in fold order, the folds of the whole closure, its round, seconds, RSS, thread. */
  onFold?: (done: FoldDone) => void;
};

/** The closure's sessions (in `closureFolds`' order), the folds run, the folds of the whole closure. */
export type ClosureThreadsResult = { sessions: ClosureSession[]; foldsRun: number; foldsTotal: number };

/**
 * `closureFolds` with its folds on `threads` worker threads (CLOSURETHREADS; 1: in this thread), the check's pool
 * (`startFoldThreads`, `fold-worker.ts`): the same sessions and rows, in the same order, at any thread count and
 * completion order. Every statistic measured once, here, and handed over; a thread gets no projection, runs each fold's
 * chain and answers its reads (`closureFoldReads`); the rows are built here.
 */
export async function closureFoldsOnThreads(o: ClosureThreadsOptions): Promise<ClosureThreadsResult> {
  const stats = new Map<string, unknown>();
  const plan = foldPlan(o.sessions, 'round');
  const input: ChainInput = { ...o.chain, sessions: plan.once, stats: { get: (k) => stats.get(k), set: (k, v) => void stats.set(k, v) } };
  const units = plan.units.slice(0, Math.min(o.maxFolds ?? plan.units.length, plan.units.length));
  if (o.threads > 1 && o.work === undefined) throw new Error('closureFoldsOnThreads: more than one thread needs the work each thread builds its chain from');
  const pool = o.threads > 1 && units.length > 0 ? await startFoldThreads(o.work as FoldWork, Math.min(o.threads, units.length)) : undefined;
  try {
    let reads: (ClosureFoldReads | undefined)[];
    if (pool === undefined) {
      reads = units.map((unit, index) => {
        const t = performance.now();
        const r = closureFoldReads(input, plan.once, unit, o.levels);
        o.onFold?.({ index, of: plan.units.length, held: unit.held, seconds: (performance.now() - t) / 1000, rssMb: rssMb(), thread: 1 });
        return r;
      });
    } else {
      // every statistic a fold reads, measured here once (a thread never measures: it gets no projection)
      const order = chainOrder(input.estimators);
      for (const s of plan.once) for (const e of order) for (const stage of STAGES) statOf(e, s, stage, input);
      const onFold = o.onFold;
      reads = await pool.run<ClosureFoldReads | undefined>(
        { once: plan.once, stats: [...stats] },
        units,
        { kind: 'closure', levels: o.levels },
        onFold === undefined ? undefined : (done) => onFold({ ...done, of: plan.units.length }),
      );
    }
    const sessions = units.flatMap((unit, i) => closureRows(o.chain, plan.once, unit, reads[i]));
    return { sessions, foldsRun: units.length, foldsTotal: plan.units.length };
  } finally {
    await pool?.close();
  }
}

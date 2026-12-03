// The closure check's folds (race model Plan 2 Task X1; task CLOSURELEVEL; C62a "In a run"): `profiles closure`'s
// work over the sessions it read, leave-round-out.
import { closure, learnedModel, windowsOf, type ClosureRow } from '@pitwall/analysis';
import type { EntryKey, ProfileId } from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';
import { heldValueOf, runChain, sessionName, type ChainInput, type ChainSession, type StatsCache } from '../learn/chain.ts';
import type { FoldDone, FoldWork } from './held-out.ts';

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
  const seen = new Set<string>();
  const once = sessions.filter((s) => {
    const name = sessionName(s.ref);
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const rounds = new Map<string, ChainSession[]>();
  for (const s of once) rounds.set(s.round, [...(rounds.get(s.round) ?? []), s]);
  const keys = chain.entries.map((e) => e.key);
  const out: ClosureSession[] = [];
  for (const members of rounds.values()) {
    const training = once.filter((s) => !members.includes(s));
    const fold = training.some((s) => !s.open) ? runChain({ ...chain, sessions: training, stats }, { held: members, listing: once }) : undefined;
    for (const m of members) {
      const name = sessionName(m.ref);
      const read = (profile: ProfileId, key: EntryKey) =>
        (fold === undefined ? undefined : (heldValueOf(fold, name, profile, key, levels) ?? fold.values[profile]?.[key])) ?? chain.declared(profile, key);
      const model = learnedModel(m.slice, read, keys);
      out.push({ slice: m.slice, rows: closure(m.slice, model.values, model.stop, windowsOf(m.slice.projection)) });
    }
  }
  return out;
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
 * `closureFolds` with its folds on `threads` worker threads (CLOSURETHREADS; type-only stub of the test phase): the same
 * sessions and rows, in the same order, at any thread count; statistics measured once in this thread.
 */
export declare function closureFoldsOnThreads(o: ClosureThreadsOptions): Promise<ClosureThreadsResult>;

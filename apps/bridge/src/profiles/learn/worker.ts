// Where learning's work runs (race model Plan 2 Task M7; design §9; C58; review I14): every `measure`, `estimate` and
// `observe` of a learn, a preview and a staleness check runs off the thread that applies frames. The bridge's runner is
// a worker thread holding the registered estimators (`workerRunner`); a test hands its toy estimators to the same work
// run in its own process (`inProcessRunner`). Both read the stored sessions only through `readStoredSlices` (one feed per
// session, R29; a stale one handed to the service's wait, C61) and keep the per-session statistics in the data dir's
// cache (`diskStatsCache`, C32), so a learn after one more race measures only its sessions.
// Test phase: types and signatures only; the bodies are the implement phase's.
import type { EntryDeclaration } from '@pitwall/domain';
import type { Estimator, EstimatorCtx, ReadValue } from '@pitwall/engine/readers';
import type { CheckRepository } from '../check/stored-slices.ts';
import type { ReadStoredSlicesOptions } from '../slices.ts';

/**
 * A learning runner: what `LearnService` hands a learn, a preview and a staleness check to. Its work methods are the
 * implement phase's (they take only structured-cloneable input, so the worker thread can run them); `close` stops it.
 */
export type LearnRunner = {
  close(): Promise<void>;
};

/** What a runner learns with: the estimators in chain order's input, their entries, declared defaults (C86) and config. */
export type LearnWork = {
  estimators: readonly Estimator<unknown>[];
  /** The entry declarations with their generated spreads (the bridge: `ALL_ENTRIES`). */
  entries: readonly EntryDeclaration[];
  /** Every value's declared default (the parents' roots, C86): the bridge's `declaredValue`. */
  declared: ReadValue;
  ctx: Omit<EstimatorCtx, 'hyper'>;
  /** The stored sessions (the weekend repository) and each row's track file. */
  repo: CheckRepository & { weekendIds(): string[] };
  track: ReadStoredSlicesOptions['track'];
};

const NOT_YET = 'M7: the learning runner is the implement phase\'s';

/** The same work in this process (tests: toy estimators cannot cross a thread). */
export function inProcessRunner(work: LearnWork): LearnRunner {
  void work;
  throw new Error(NOT_YET);
}

/** The bridge's runner: a worker thread over the database at `dbPath` with the registered estimators (C58). */
export function workerRunner(o: { dbPath: string }): LearnRunner {
  void o;
  throw new Error(NOT_YET);
}

// The closure check's folds (race model Plan 2 Task X1; task CLOSURELEVEL; C62a "In a run"): `profiles closure`'s
// work over the sessions it read, leave-round-out. Test-phase stub: the types only; the implement phase fills it in.
import type { ClosureRow } from '@pitwall/analysis';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';
import type { ChainInput, ChainSession, StatsCache } from '../learn/chain.ts';

/** One held session's closure: its slice and its rows. */
export type ClosureSession = { slice: DeepReadonly<SessionSlice>; rows: ClosureRow[] };

/**
 * `profiles closure`'s folds (X1; CLOSURELEVEL): the sessions once (by `sessionName`); per round (in order of first
 * appearance), M7a's chain on every other round's sessions, then each of the round's sessions (in order) closed window
 * by window against `learnedModel` on the values a live run reads at that session's end (C62a "In a run"): each kind-1
 * value at the held session's own session value (`runChain`'s `sessionValues` over the held round, `RunOptions.held`),
 * every other value at the fold's learned value, else declared.
 */
export function closureFolds(_sessions: readonly ChainSession[], _chain: Omit<ChainInput, 'sessions' | 'stats'>, _stats: StatsCache): ClosureSession[] {
  throw new Error('closureFolds: not implemented (CLOSURELEVEL test phase)');
}

// The closure check's folds (race model Plan 2 Task X1; task CLOSURELEVEL; C62a "In a run"): `profiles closure`'s
// work over the sessions it read, leave-round-out.
import { closure, learnedModel, windowsOf, type ClosureRow } from '@pitwall/analysis';
import type { EntryKey, ProfileId } from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';
import { heldValueOf, runChain, sessionName, type ChainInput, type ChainSession, type StatsCache } from '../learn/chain.ts';

/** One held session's closure: its slice and its rows. */
export type ClosureSession = { slice: DeepReadonly<SessionSlice>; rows: ClosureRow[] };

/**
 * `profiles closure`'s folds (X1; CLOSURELEVEL): the sessions once (by `sessionName`); per round (in order of first
 * appearance), M7a's chain on every other round's sessions, then each of the round's sessions (in order) closed window
 * by window against `learnedModel` on the values a live run reads at that session's end (C62a "In a run"): each kind-1
 * value at the held session's own session value (`runChain`'s `sessionValues` over the held round, `RunOptions.held`
 * with `heldEvery`), every other value at the fold's learned value, else declared.
 */
export function closureFolds(sessions: readonly ChainSession[], chain: Omit<ChainInput, 'sessions' | 'stats'>, stats: StatsCache): ClosureSession[] {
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
    const fold = training.some((s) => !s.open) ? runChain({ ...chain, sessions: training, stats }, { held: members, heldEvery: true }) : undefined;
    for (const m of members) {
      const name = sessionName(m.ref);
      const read = (profile: ProfileId, key: EntryKey) =>
        (fold === undefined ? undefined : (heldValueOf(fold, name, profile, key) ?? fold.values[profile]?.[key])) ?? chain.declared(profile, key);
      const model = learnedModel(m.slice, read, keys);
      out.push({ slice: m.slice, rows: closure(m.slice, model.values, model.stop, windowsOf(m.slice.projection)) });
    }
  }
  return out;
}

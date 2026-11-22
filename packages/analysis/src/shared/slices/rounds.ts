// A session's final basis and the rounds (C62, glossary "round"; race model design R12): a race's round is its basis
// and its qualifying's basis practice; rounds sharing a session merge (a sprint and its grand prix: one round, open
// until every race in it is complete; Plan 1's ruling on "rounds with a sprint"); a session no race names is a round of
// one, never open; sessions keyed by session uid + weekend id, so two feeds count once. Stub of the test phase.
import type { DecisionRecord, SessionBasis, SessionKind, SessionRef } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';

/** A stored session of the own weekend, as `finalBasis` reads it. */
export type EarlierSession = { ref: SessionRef; kind: SessionKind | 'none' };

/**
 * A session's final basis (C62): the newest `basisChosen` of its projection's decisions, else its start basis, else
 * (a recording without a basis sidecar) the own weekend's earlier sessions of the seat, `ownWeekendEarlier` oldest
 * first: every earlier practice and, for a race only, the newest earlier qualifying.
 */
export function finalBasis(
  startBasis: SessionBasis | null,
  decisions: readonly DeepReadonly<DecisionRecord>[],
  ownWeekendEarlier: readonly EarlierSession[],
  kind: SessionKind | 'none',
): SessionBasis {
  void startBasis;
  void decisions;
  void ownWeekendEarlier;
  void kind;
  throw new Error('not implemented');
}

/** A stored session as `rounds` reads it: `basis` is its final basis (`finalBasis`). */
export type RoundSession = { ref: SessionRef; kind: SessionKind | 'none'; complete: boolean; basis: SessionBasis };

/** One round: its sessions, its races, and whether it is open (a race of it not complete). */
export type Round = { members: SessionRef[]; races: SessionRef[]; open: boolean };

/** Every round of `sessions`; a session listed twice (two feeds) counts once. */
export function rounds(sessions: readonly RoundSession[]): Round[] {
  void sessions;
  throw new Error('not implemented');
}

// The association of a session (C62c; contract change 7; R20, R27; race model Plan 2 Task M6): which profile each
// profile role names. Pure: the start association from the session's slots and the namings by seat, a stored session's
// start association from its run snapshot sidecar, and the final association (correction, else the newest decision per
// role, else the start). The files they come from are read by `namings.ts` and `corrections.ts`.
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { Association, CarKey, DecisionRecord, ProfileId, RunSnapshots } from '@pitwall/domain';
import type { StoredSlots } from '../check/stored-slices.ts';
import type { AssociationCorrection } from './corrections.ts';

/** C62c, contract change 7, R27: one naming of a person for a seat, from a decisions-sidecar entry or a correction file. */
export type SeatNaming = { seat: CarKey; profile: ProfileId | null; committedAt: string /* ISO time */; from: 'decision' | 'correction' };

/** A starting session's slots: as storage records them, with each slot's AI flag and its seat (team + race number). */
export type StartSlots = StoredSlots & { aiSlots: readonly boolean[]; carKeys: readonly CarKey[] };

/**
 * The start association (C62c): the track's, each slot's team's, each compound's and each AI driver's one profile; each
 * slot's human role the person the newest naming for its seat named (by commit time, decision or correction alike),
 * else `null` (unassigned: it reads `driver:defaults`).
 */
export function startAssociation(_slots: StartSlots, _namings: readonly SeatNaming[]): Association {
  throw new Error('M6');
}

/** The final association (C62c): the correction's roles, else the newest association decision per role, else the start. */
export function finalAssociation(_start: Association, _decisions: readonly DeepReadonly<DecisionRecord>[], _correction: AssociationCorrection | null): Association {
  throw new Error('M6');
}

/**
 * A stored session's start association (review I3): the run snapshot's start from its recording's snapshot sidecar,
 * else from the slots with every human role `null`; never recomputed by naming (C38: a replay sees what the run saw).
 */
export function storedStartAssociation(_snapshots: DeepReadonly<RunSnapshots> | null, _slots: StoredSlots): Association {
  throw new Error('M6');
}

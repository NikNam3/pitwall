// The association of a session (C62c; contract change 7; R20, R27; race model Plan 2 Task M6): which profile each
// profile role names. Pure: the start association from the session's slots and the namings by seat, a stored session's
// start association from its run snapshot sidecar, and the final association (correction, else the newest decision per
// role, else the start). The files they come from are read by `namings.ts` and `corrections.ts`.
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { Association, CarKey, GivenDecision, ProfileId, ProfileRole, RunSnapshots } from '@pitwall/domain';
import type { StoredSlots } from '../check/stored-slices.ts';
import { associationOf } from '../basis/slots-association.ts';
import type { AssociationCorrection } from './corrections.ts';

/** C62c, contract change 7, R27: one naming of a person for a seat, from a decisions-sidecar entry or a correction file. */
export type SeatNaming = { seat: CarKey; profile: ProfileId | null; committedAt: string /* ISO time */; from: 'decision' | 'correction' };

/** A starting session's slots: as storage records them, with each slot's AI flag and its seat (team + race number). */
export type StartSlots = StoredSlots & { aiSlots: readonly boolean[]; carKeys: readonly CarKey[] };

const sameSeat = (a: DeepReadonly<CarKey>, b: DeepReadonly<CarKey>): boolean => a.teamId === b.teamId && a.raceNumber === b.raceNumber;

/**
 * The start association (C62c): the track's, each slot's team's, each compound's and each AI driver's one profile; each
 * slot's human role the person the newest naming for its seat named (by commit time, decision or correction alike),
 * else `null` (unassigned: it reads `driver:defaults`).
 */
export function startAssociation(slots: StartSlots, namings: readonly SeatNaming[]): Association {
  const association = associationOf(slots);
  association.humanDriver = slots.cars.map((car, slot) => {
    const seat = slots.carKeys[slot];
    if (car === null || seat === undefined) return null;
    let newest: SeatNaming | undefined;
    for (const naming of namings) {
      if (sameSeat(naming.seat, seat) && (newest === undefined || naming.committedAt >= newest.committedAt)) newest = naming;
    }
    return newest?.profile ?? null;
  });
  return association;
}

/**
 * The namings made before a session started at `startedAt` (ISO time; C62c: "newest earlier"): a naming committed at or
 * after it (a decision of the session itself in its own sidecar, a correction made while it ran) never starts it. A
 * continued recording keeps its first run's `startedAt`, so its replay starts as the original run did (C59, C38).
 */
export function namingsBefore(namings: readonly SeatNaming[], startedAt: string): SeatNaming[] {
  const cutoff = Date.parse(startedAt);
  if (Number.isNaN(cutoff)) return [];
  return namings.filter((naming) => Date.parse(naming.committedAt) < cutoff);
}

/** `association` with `role` naming `profile`; a track or tyre role named none keeps its profile (C62c: they name one). */
function name(association: Association, role: DeepReadonly<ProfileRole>, profile: ProfileId | null): void {
  switch (role.kind) {
    case 'track':
      if (profile !== null) association.track = profile;
      return;
    case 'tyre':
      if (profile !== null) association.tyre[role.compound] = profile;
      return;
    case 'car':
      setSlot(association.car, role.car, profile);
      return;
    case 'aiDriver':
      setSlot(association.aiDriver, role.car, profile);
      return;
    case 'humanDriver':
      setSlot(association.humanDriver, role.car, profile);
      return;
  }
}

function setSlot(slots: (ProfileId | null)[], slot: number, profile: ProfileId | null): void {
  while (slots.length < slot) slots.push(null);
  slots[slot] = profile;
}

const copyOf = (a: DeepReadonly<Association>): Association => ({
  track: a.track,
  car: [...a.car],
  tyre: { ...a.tyre },
  aiDriver: [...a.aiDriver],
  humanDriver: [...a.humanDriver],
});

/** A decision as `finalAssociation` reads it: an association decision's role and profile, no frame (C3). */
export type AssociationNaming = Pick<Extract<GivenDecision, { kind: 'association' }>, 'kind' | 'role' | 'profile'> | { kind: Exclude<GivenDecision['kind'], 'association'> };

/** The final association (C62c): the correction's roles, else the newest association decision per role, else the start. */
export function finalAssociation(start: Association, decisions: readonly DeepReadonly<AssociationNaming>[], correction: AssociationCorrection | null): Association {
  const association = copyOf(start);
  // in projection order: a later decision of a role replaces an earlier one
  for (const decision of decisions) if (decision.kind === 'association') name(association, decision.role, decision.profile);
  for (const { role, profile } of correction?.roles ?? []) name(association, role, profile);
  return association;
}

/**
 * A stored session's start association (review I3): the run snapshot's start from its recording's snapshot sidecar,
 * else from the slots with every human role `null`; never recomputed by naming (C38: a replay sees what the run saw).
 */
export function storedStartAssociation(snapshots: DeepReadonly<RunSnapshots> | null, slots: StoredSlots): Association {
  const recorded = snapshots === null ? undefined : snapshots.snapshots[snapshots.start]?.start;
  return recorded === undefined ? associationOf(slots) : copyOf(recorded);
}

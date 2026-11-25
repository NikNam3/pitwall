// The seat-link migration (race model Plan 2 Task M13; C62a, C62c; review J1, J5): today's person files
// (`drivers/*.json`: their seat links and excluded sessions) become person profiles, one correction per stored session
// and linked human seat, and per-profile exclusions. Test-phase stub: types only; the implement phase fills it.
import type { CarKey, DriverPerson, PersonId, ProfileId, SessionRef } from '@pitwall/domain';

/** What the migration does: the person profiles (created or already mapped), the corrections and the exclusions. */
export type SeatLinkMigration = {
  persons: { from: PersonId; profile: ProfileId; created: boolean }[];
  corrections: { session: SessionRef; seat: CarKey; profile: ProfileId; committedAt: string }[];
  exclusions: { profile: ProfileId; session: SessionRef }[];
};

/** Pure. Throws naming the seat and both persons when two persons link to one seat. */
export function planSeatLinks(
  _persons: readonly DriverPerson[],
  _sessions: readonly { ref: SessionRef; startedAt: string; humanSeats: readonly CarKey[] }[],
  _existing: { persons: Record<PersonId, ProfileId>; corrected: ReadonlySet<string /* session/role */> },
): SeatLinkMigration {
  throw new Error('planSeatLinks: not implemented (M13 test phase)');
}

export function applySeatLinks(_dataDir: string, _m: SeatLinkMigration): void {
  throw new Error('applySeatLinks: not implemented (M13 test phase)');
}

// The correction files (C62c, C24, C60; race model Plan 2 Task M6, review J5): a stored session's association corrected
// after the session is the bridge's data, never a fact of its log and never in SQLite:
// `<dataDir>/profiles/associations/<sessionUid>_<weekendId>.json`, written temp + rename. The one reader and writer.
import type { CarKey, ProfileId, ProfileRole, SessionRef } from '@pitwall/domain';

/** A stored session's correction: per corrected role, the profile (or none), the role's seat (human roles; else `null`) and when. */
export type AssociationCorrection = { session: SessionRef; roles: { role: ProfileRole; profile: ProfileId | null; seat: CarKey | null; committedAt: string }[] };

/** Where the correction of session `ref` lives. */
export function correctionPath(_dataDir: string, _ref: SessionRef): string {
  throw new Error('M6');
}

/** The correction of session `ref`; `null` without one. */
export function readCorrection(_dataDir: string, _ref: SessionRef): AssociationCorrection | null {
  throw new Error('M6');
}

/** Writes `c` as its session's correction file (temp + rename). */
export function writeCorrection(_dataDir: string, _c: AssociationCorrection): void {
  throw new Error('M6');
}

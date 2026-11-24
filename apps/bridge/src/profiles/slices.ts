// The one reader of stored sessions as slices (race model Plan 2 Task M12; R29, R69, R75; C28, C61, C62a): checks,
// closure and learning read stored sessions only through `readStoredSlices`, one feed per session (M3's `feedOf`).
import type { Association, SessionRef } from '@pitwall/domain';
import type { HeldOutSession } from './check/held-out.ts';
import type { ReadCheckOptions, StoredSlots } from './check/stored-slices.ts';

// The association until M5's `storedAssociation`: ids from the slots, human frames none (C62c; review H2, I3).
export { associationOf } from './check/stored-slices.ts';

/** One stored session as a slice, with its round; `gameVersion` from its recording's first packet header (`<major>.<minor>`), null without one. */
export type StoredSlice = HeldOutSession & { gameVersion: string | null };

/** Why a stored session was not read: stale (its rebuild not asked for, `stale: 'skip'`), its recording missing, or its log not complete. */
export type SkipReason = 'stale' | 'noRecording' | 'incomplete';

/** A practice or qualifying whose sprint and grand prix name different race-length settings (R75): its setting 'unknown', flagged. */
export type SliceDataError = { ref: SessionRef; error: 'sprintAndRaceDiffer' };

export type StoredSliceSet = { sessions: StoredSlice[]; skipped: { ref: SessionRef; why: SkipReason }[]; dataErrors: SliceDataError[] };

export type ReadStoredSlicesOptions = ReadCheckOptions & {
  /** The rules version this process computes (C61): a row of another one is stale. */
  rulesVersion: string;
  /** The association a stored session is read with; default `associationOf` (M5 replaces it with `storedAssociation`). */
  association?: (ref: SessionRef, slots: StoredSlots) => Association;
  /** Stale sessions: `'skip'` (a diagnostic CLI beside a bridge: nothing rebuilt), or handed to `wait` (the bridge's one rebuild service) and read once current. */
  stale: 'skip' | { wait: (refs: SessionRef[]) => Promise<void> };
};

/**
 * Every stored session, per session uid + weekend id the projection of `feedOf`'s feed (R29), as a slice with its round,
 * its race-length setting (`linkedRaceLength`, R69, R75) and its recording's game version.
 */
export async function readStoredSlices(_o: ReadStoredSlicesOptions): Promise<StoredSliceSet> {
  throw new Error('M12 implement phase');
}

// Type-only stub (race-model Task M4, test phase): the implement phase writes the validation here.
import type { EntryDeclaration, Profile, ProfileId } from '@pitwall/domain';

/**
 * A profile file read from disk, checked against its id and the declared entries (C3, C73): well-formed `Profile`,
 * its id the file's, every learned value and override of a key the profile holds, every known value within the
 * entry's range.
 */
export declare function validateProfileFile(
  json: unknown, id: ProfileId, entries: readonly EntryDeclaration[],
): { ok: true; profile: Profile } | { ok: false; errors: string[] };

// The profile values the held-out check starts from (race model Plan 1 Task M11; C47, C62a): every value resolved as
// the profile store resolves it (`resolveProfile`: override, else learned, else the declared default, `declaredValue`;
// an absent per-setting value by R76's rule),
// read from the profile files without opening the store, which creates default profiles and the statistics cache: the
// diagnostic command writes nothing (C47). A profile without a file, or with a broken one, resolves to its declared
// defaults, as in the store.
import type { EntryDeclaration, EntryKey, Profile, ProfileId, ZeroPoint } from '@pitwall/domain';
import { declaredValue, type DefaultSources } from '../defaults.ts';
import { findProfileFiles, typeOfId } from '../files.ts';
import { resolveProfile, type ProfileResolution, type ResolvedValue } from '../resolve.ts';
import { validateProfileFile } from '../validate.ts';

export type ResolveDeps = DefaultSources & { entries: readonly EntryDeclaration[]; zeroPoints?: readonly ZeroPoint[] };

const emptyProfile = (id: ProfileId): Profile => ({ id, type: typeOfId(id) as Profile['type'], name: id, createdBy: 'pitwall', values: {}, overrides: {}, excluded: [] });

/** Every profile file of the data dir that validates, by id; a broken one is reported through `warn` and left out. */
export function readProfiles(dataDirRoot: string, entries: readonly EntryDeclaration[], warn?: (text: string) => void): Map<ProfileId, Profile> {
  const out = new Map<ProfileId, Profile>();
  for (const file of findProfileFiles(dataDirRoot)) {
    try {
      const checked = validateProfileFile(JSON.parse(file.text), file.id, entries);
      if (checked.ok) out.set(file.id, checked.profile);
      else warn?.(`profile file ${file.path} is broken (${checked.errors.join('; ')}): its declared defaults are read`);
    } catch (error) {
      warn?.(`profile file ${file.path} is broken (${error instanceof Error ? error.message : String(error)}): its declared defaults are read`);
    }
  }
  return out;
}

/** The resolved values of every profile of `ids` (C62a), each over every entry it holds. */
export function resolvedOf(
  ids: Iterable<ProfileId>,
  profiles: ReadonlyMap<ProfileId, Profile>,
  deps: ResolveDeps,
): Record<ProfileId, Record<EntryKey, ResolvedValue>> {
  const out: Record<ProfileId, Record<EntryKey, ResolvedValue>> = {};
  const resolution: ProfileResolution = {
    entries: deps.entries,
    zeroPoints: deps.zeroPoints,
    declared: (entry, id) => declaredValue(entry, id, deps),
    profile: (id) => profiles.get(id) ?? emptyProfile(id),
  };
  for (const id of new Set(ids)) out[id] = resolveProfile(id, resolution);
  return out;
}

// The profile files (C62a): one JSON file per profile in `<data dir>/profiles/<type>/<id-with-colons-as-underscores>.json`,
// the user data the store owns. Written whole through a temporary file, so a crash never leaves half a file.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROFILE_TYPES, type Profile, type ProfileId, type ProfileType } from '@pitwall/domain';

/** `<data dir>/profiles`. */
export const profilesDir = (dataDir: string): string => join(dataDir, 'profiles');

/** The type an id names (`track:26` → `track`). */
export const typeOfId = (id: ProfileId): string => id.split(':')[0] ?? '';

/** The file of `id`: `<data dir>/profiles/<type>/<id with colons as underscores>.json`. */
export const profilePath = (dataDir: string, id: ProfileId): string => join(profilesDir(dataDir), typeOfId(id), `${id.replaceAll(':', '_')}.json`);

/** One profile file found on disk: its id (from its name), its path and its text. */
export type FoundFile = { id: ProfileId; type: ProfileType; path: string; text: string };

/** Every `*.json` under `profiles/<type>/` of the four profile types, with the id its name gives. */
export function findProfileFiles(dataDir: string): FoundFile[] {
  const found: FoundFile[] = [];
  for (const type of PROFILE_TYPES) {
    const dir = join(profilesDir(dataDir), type);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const path = join(dir, name);
      found.push({ id: name.slice(0, -'.json'.length).replaceAll('_', ':'), type, path, text: readFileSync(path, 'utf8') });
    }
  }
  return found;
}

/** Writes `profile` to its file whole (temporary file, then rename). */
export function writeProfileFile(dataDir: string, profile: Profile): void {
  const path = profilePath(dataDir, profile.id);
  mkdirSync(join(profilesDir(dataDir), typeOfId(profile.id)), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(profile, null, 2)}\n`);
  renameSync(temporary, path);
}

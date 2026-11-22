// The committed ratings files (C62b): the game's driver ratings, one file per game version in `data/ratings/`.
// Only the bridge reads them; their values reach a run through the run snapshot (C62a), never a module that can
// change the log.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RatingsFile } from '@pitwall/domain';

/** The committed ratings files: `<repo>/data/ratings`, resolved from the bridge package root (no environment variable, C58). */
export const RATINGS_DIR: string = join(import.meta.dirname, '..', '..', '..', '..', 'data', 'ratings');

/** Every `<version>.json` of `dir`, as committed (they are checked by the ratings-files test, C62b). */
export function readRatingsFiles(dir: string = RATINGS_DIR): RatingsFile[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as RatingsFile);
}

/**
 * The ratings file for a game version: the file listing it in `gameVersions`; else, also for an unknown version
 * (`null`), the newest by `publishedAt`, with `newest: true` (shown as such). Throws when `dir` holds no file: the
 * committed directory never is empty.
 */
export function ratingsFor(gameVersion: string | null, dir: string = RATINGS_DIR): { file: RatingsFile; newest: boolean } {
  const files = readRatingsFiles(dir);
  const listed = gameVersion === null ? undefined : files.find((file) => file.gameVersions.includes(gameVersion));
  if (listed !== undefined) return { file: listed, newest: false };
  const newest = files.reduce<RatingsFile | undefined>((best, file) => (best === undefined || file.publishedAt > best.publishedAt ? file : best), undefined);
  if (newest === undefined) throw new Error(`no ratings file in ${dir}`);
  return { file: newest, newest: true };
}

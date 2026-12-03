// The correction files (C62c, C24, C60; race model Plan 2 Task M6, review J5): a stored session's association corrected
// after the session is the bridge's data, never a fact of its log and never in SQLite:
// `<dataDir>/profiles/associations/<sessionUid>_<weekendId>.json`, written temp + rename. The one reader and writer.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CarKey, ProfileId, ProfileRole, SessionRef } from '@pitwall/domain';
import { profilesDir } from '../files.ts';

/** A stored session's correction: per corrected role, the profile (or none), the role's seat (human roles; else `null`) and when. */
export type AssociationCorrection = { session: SessionRef; roles: { role: ProfileRole; profile: ProfileId | null; seat: CarKey | null; committedAt: string }[] };

/** The folder of the correction files. */
export const correctionsDir = (dataDir: string): string => join(profilesDir(dataDir), 'associations');

/** Where the correction of session `ref` lives. */
export function correctionPath(dataDir: string, ref: SessionRef): string {
  return join(correctionsDir(dataDir), `${ref.sessionUid}_${ref.weekendId}.json`);
}

/** The correction of session `ref`; `null` without one. */
export function readCorrection(dataDir: string, ref: SessionRef): AssociationCorrection | null {
  return readCorrectionFile(correctionPath(dataDir, ref));
}

/** The correction file at `path`; `null` without one. A file that is no JSON throws: user data is never read around. */
export function readCorrectionFile(path: string): AssociationCorrection | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  return JSON.parse(text) as AssociationCorrection;
}

/** Writes `c` as its session's correction file (temp + rename). */
export function writeCorrection(dataDir: string, c: AssociationCorrection): void {
  const path = correctionPath(dataDir, c.session);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(c, null, 2)}\n`);
  renameSync(temporary, path);
}

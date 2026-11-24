// The namings by seat (C62c; contract change 7; R20, R27; race model Plan 2 Task M6): every association decision of a
// human role in a decisions sidecar of the recordings folder, with its seat and the time it was committed, and every
// human role of a correction file. A sidecar is append-only, so a decision a flashback voided still counts as a naming
// (contract change 7 §3). Reads no storage and no projection.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { decisionsSidecarPath, recordingDecisions } from '../../pipeline/decision-sidecars.ts';
import type { SeatNaming } from './association.ts';
import { correctionsDir, readCorrectionFile } from './corrections.ts';

const SIDECAR_SUFFIX = decisionsSidecarPath('');

/** The names of the files in `dir` ending in `suffix`, in name order; none without the folder. */
const filesEndingIn = (dir: string, suffix: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(suffix)).sort() : [];

/** Every naming by seat: the decisions sidecars in `recordingsDir`, the correction files in `<dataDir>/profiles/associations/`. */
export function seatNamings(dataDir: string, recordingsDir: string): SeatNaming[] {
  const namings: SeatNaming[] = [];
  for (const name of filesEndingIn(recordingsDir, SIDECAR_SUFFIX)) {
    const recording = join(recordingsDir, name.slice(0, -SIDECAR_SUFFIX.length));
    for (const { decision, seat, committedAt } of recordingDecisions(recording).decisions) {
      // an entry without a seat or a time (written before Plan 2) names no seat
      if (decision.kind !== 'association' || decision.role.kind !== 'humanDriver' || seat === undefined || committedAt === undefined) continue;
      namings.push({ seat, profile: decision.profile, committedAt, from: 'decision' });
    }
  }
  const corrections = correctionsDir(dataDir);
  for (const name of filesEndingIn(corrections, '.json')) {
    for (const { role, profile, seat, committedAt } of readCorrectionFile(join(corrections, name))?.roles ?? []) {
      if (role.kind !== 'humanDriver' || seat === null) continue;
      namings.push({ seat, profile, committedAt, from: 'correction' });
    }
  }
  return namings;
}

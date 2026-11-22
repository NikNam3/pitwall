// Type-only stub (race-model Task M4, test phase): the implement phase writes the declared defaults here.
import type { Known, TrackFile } from '@pitwall/domain';

/**
 * The committed track files the store reads its file-based defaults from (C62b): every track id that has a file, and
 * the file per track id (`unknown('notApplicable')` without a valid one, as `loadTrackFile`).
 */
export type TrackFiles = {
  ids(): readonly number[];
  get(trackId: number): Known<TrackFile>;
};

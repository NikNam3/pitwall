// What every `FeedPipeline` builder of a recording passes as `recordedSnapshot` (C38, C59, C62a, C62b; race model Plan 2
// Task M5, review I12): the recording's snapshot sidecar (`recordingSnapshot`), every declared entry (the generated
// catalogue, C63) and their declared defaults from the files the recording ran with: its track sidecar (else the
// committed file, as `recordingTrack`) and the ratings file of its game version (unknown: the newest). Reads only.
import { ALL_ENTRIES } from '@pitwall/analysis';
import type { Logger } from '../../log.ts';
import { ratingsFor } from '../../ratings-files/load.ts';
import { recordingTrack, TRACKS_DIR } from '../../track-files/load.ts';
import { committedTrackFiles, type TrackFiles } from '../defaults.ts';
import { recordingGameVersion } from '../slices.ts';
import { declaredDefaults, recordingSnapshot, type RecordedSnapshot } from './index.ts';

/** The recording's snapshot inputs for a replay, reprocess, rebuild, stream hash or moment capture (see the header). */
export function recordedSnapshotOf(recordingPath: string, log?: Logger): RecordedSnapshot {
  const committed = committedTrackFiles(TRACKS_DIR, (trackId, dir) => recordingTrack(recordingPath, trackId, dir, log));
  const tracks: TrackFiles = { ids: () => committed.ids(), get: (trackId) => recordingTrack(recordingPath, trackId, TRACKS_DIR, log) };
  return {
    sidecar: recordingSnapshot(recordingPath, log),
    entries: ALL_ENTRIES,
    declared: declaredDefaults({ tracks, ratings: ratingsFor(recordingGameVersion(recordingPath)).file }, ALL_ENTRIES),
  };
}

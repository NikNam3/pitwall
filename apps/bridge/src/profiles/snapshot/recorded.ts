// What every `FeedPipeline` builder of a recording passes as `recordedSnapshot` (C38, C59, C62a, C62b; race model Plan 2
// Task M5, review I12): the recording's snapshot sidecar (`recordingSnapshot`), every declared entry (the generated
// catalogue, C63) and their declared defaults from the files the recording ran with: its track sidecar for the track it
// names (else the committed file, as `recordingTrack`), every other track's committed file (so the track population's
// mean equals a live run's), and the ratings file of its game version (unknown: the newest). Reads only.
import { readFileSync } from 'node:fs';
import { ALL_ENTRIES } from '@pitwall/analysis';
import type { Logger } from '../../log.ts';
import { ratingsFor } from '../../ratings-files/load.ts';
import { loadTrackFile, recordingTrack, trackSidecarPath, TRACKS_DIR } from '../../track-files/load.ts';
import { committedTrackFiles, type TrackFiles } from '../defaults.ts';
import { recordingGameVersion } from '../slices.ts';
import { declaredDefaults, recordingSnapshot, type RecordedSnapshot } from './index.ts';

/** The recording's snapshot inputs for a replay, reprocess, rebuild, stream hash or moment capture (see the header). */
export function recordedSnapshotOf(recordingPath: string, log?: Logger): RecordedSnapshot {
  const named = sidecarTrack(recordingPath);
  const viaSidecar = (trackId: number): boolean => named === 'all' || named === trackId;
  const committed = committedTrackFiles(TRACKS_DIR, (trackId, dir) =>
    viaSidecar(trackId) ? recordingTrack(recordingPath, trackId, dir, log) : loadTrackFile(trackId, dir, log),
  );
  // The sidecar's own track is read through it even when no committed file of that id exists.
  const tracks: TrackFiles = {
    ids: () => committed.ids(),
    get: (trackId) => (viaSidecar(trackId) ? recordingTrack(recordingPath, trackId, TRACKS_DIR, log) : committed.get(trackId)),
  };
  return {
    sidecar: recordingSnapshot(recordingPath, log),
    entries: ALL_ENTRIES,
    declared: declaredDefaults({ tracks, ratings: ratingsFor(recordingGameVersion(recordingPath)).file }, ALL_ENTRIES),
  };
}

/**
 * The track id the recording's track sidecar names; `undefined` without a sidecar (every track its committed file);
 * `'all'` for a sidecar naming none (the not-applicable one, or one that is no track file): every track read through
 * the sidecar, as `recordingTrack` decides.
 */
function sidecarTrack(recordingPath: string): number | 'all' | undefined {
  let text: string;
  try {
    text = readFileSync(trackSidecarPath(recordingPath), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    return 'all';
  }
  try {
    const json: unknown = JSON.parse(text);
    const trackId = typeof json === 'object' && json !== null ? (json as Record<string, unknown>)['trackId'] : undefined;
    return typeof trackId === 'number' ? trackId : 'all';
  } catch {
    return 'all';
  }
}

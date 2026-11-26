// What every `FeedPipeline` builder of a recording passes as `recordedSnapshot` (C38, C59, C62a, C62b; race model Plan 2
// Task M5, review I12): the recording's snapshot sidecar (`recordingSnapshot`), every declared entry (the generated
// catalogue, C63) and their declared defaults from the files the recording ran with: its track sidecar for the session's
// own track only (the id it names; naming none, as the not-applicable or a rejected sidecar, the track of the recording's
// first Session packet, B16FIX; else the committed file, as `recordingTrack`); every other profile, the track population's
// mean included, the committed files (so it equals a live run's); and the ratings file of its game version (unknown: the
// newest). Reads only.
import { readFileSync } from 'node:fs';
import { ALL_ENTRIES } from '@pitwall/analysis';
import type { Logger } from '../../log.ts';
import { ratingsFor } from '../../ratings-files/load.ts';
import { loadTrackFile, recordingTrack, trackSidecarPath, TRACKS_DIR } from '../../track-files/load.ts';
import { committedTrackFiles, type TrackFiles } from '../defaults.ts';
import { recordingGameVersion } from '../slices.ts';
import { declaredDefaults, recordingSnapshot, type RecordedSnapshot } from './index.ts';
import { recordingTrackId } from './recording-track-id.ts';

/** The recording's snapshot inputs for a replay, reprocess, rebuild, stream hash or moment capture (see the header). */
export function recordedSnapshotOf(recordingPath: string, log?: Logger): RecordedSnapshot {
  const named = sidecarTrack(recordingPath);
  // A sidecar naming no track stands for the session's own track as the recording gives it; unreadable: for none.
  const own = named === 'unnamed' ? recordingTrackId(recordingPath) : named;
  const ratings = ratingsFor(recordingGameVersion(recordingPath)).file;
  // Every profile but the own track's reads the committed files, as a live run's store (the track population's mean too).
  const committed = committedTrackFiles(TRACKS_DIR, (trackId, dir) => loadTrackFile(trackId, dir, log));
  const fromFiles = declaredDefaults({ tracks: committed, ratings }, ALL_ENTRIES);
  if (own === undefined) return { sidecar: recordingSnapshot(recordingPath, log), entries: ALL_ENTRIES, declared: fromFiles };
  // The own track reads the sidecar, also when no committed file of that id exists.
  const ownFile = recordingTrack(recordingPath, own, TRACKS_DIR, log);
  const viaSidecar: TrackFiles = { ids: () => committed.ids(), get: (trackId) => (trackId === own ? ownFile : committed.get(trackId)) };
  const fromSidecar = declaredDefaults({ tracks: viaSidecar, ratings }, ALL_ENTRIES);
  const ownProfile = `track:${own}`;
  return {
    sidecar: recordingSnapshot(recordingPath, log),
    entries: ALL_ENTRIES,
    declared: (id, key) => (id === ownProfile ? fromSidecar(id, key) : fromFiles(id, key)),
  };
}

/**
 * The track id the recording's track sidecar names; `undefined` without a sidecar (every track its committed file);
 * `'unnamed'` for a sidecar naming none (the not-applicable one, or one that is no track file): it stands for the
 * session's own track, read through the sidecar as `recordingTrack` decides.
 */
function sidecarTrack(recordingPath: string): number | 'unnamed' | undefined {
  let text: string;
  try {
    text = readFileSync(trackSidecarPath(recordingPath), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    return 'unnamed';
  }
  try {
    const json: unknown = JSON.parse(text);
    const trackId = typeof json === 'object' && json !== null ? (json as Record<string, unknown>)['trackId'] : undefined;
    return typeof trackId === 'number' ? trackId : 'unnamed';
  } catch {
    return 'unnamed';
  }
}

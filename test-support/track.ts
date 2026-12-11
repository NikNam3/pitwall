// The committed Zandvoort track file (a copy of data/tracks/26.json, C84) for tests that need a track (spec 9).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateTrackFile, type TrackData, type TrackFile } from '../packages/domain/src/index.ts';

/**
 * The Zandvoort track file as committed, as every reader gets it: the data plus its provenance, through the domain's
 * validation (a field the file predates reads `unknown('notReceived')`, e.g. R94's stretch end).
 */
export const zandvoortTrackFile = (): TrackFile => {
  const checked = validateTrackFile(JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/track-zandvoort.json'), 'utf8')));
  if (!checked.ok) throw new Error(`the Zandvoort fixture is not a valid track file: ${checked.errors.join('; ')}`);
  return checked.file;
};

/** The Zandvoort track as `view.track` holds it: the file without `source` (C35); no validation, which is Task 3's. */
export const zandvoortTrack = (): TrackData => {
  const { source: _source, ...data } = zandvoortTrackFile();
  return data;
};

/**
 * `track` with its in-lap share not received, so a test keeps `pit-loss`'s config prior (0.26): the tests written
 * before the track file carried the share (SP4.3b Q5 A, Task 26 port).
 */
export const withoutInLapShare = (track: TrackData): TrackData => ({
  ...track,
  defaults: { ...track.defaults, pitLossInLapShare: { known: false, reason: 'notReceived' } },
});

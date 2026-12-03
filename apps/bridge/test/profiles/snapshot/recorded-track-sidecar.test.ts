// Task B16FIX (C89 review of batch 16; supervisor ruling; C38, C62a, C62b): a recording's track sidecar stands only for
// the session's own track. A sidecar naming a track id stands for that id; one naming none (the not-applicable sidecar
// of a session on a track without a valid file, or a rejected sidecar) stands for the session's track id as the
// recording itself gives it (its first Session packet's track). Every other id reads its committed file, so the track
// population's declared default of a `file: 'track'` entry (the mean over the committed files, POPFILE) in a replay
// equals a live run's (the committed files through `loadTrackFile`, as `serve.ts` builds its store). A recording whose
// session's track cannot be read: every id reads its committed file (never all `notApplicable`).
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES } from '@pitwall/analysis';
import { unknown, type EntryKey, type ProfileId } from '@pitwall/domain';
import { zandvoortTrackFile } from '../../../../../test-support/track.ts';
import { createLogger } from '../../../src/log.ts';
import { committedTrackFiles } from '../../../src/profiles/defaults.ts';
import { declaredDefaults } from '../../../src/profiles/snapshot/index.ts';
import { recordedSnapshotOf } from '../../../src/profiles/snapshot/recorded.ts';
import { ratingsFor } from '../../../src/ratings-files/load.ts';
import { loadTrackFile, TRACKS_DIR, trackSidecarPath } from '../../../src/track-files/load.ts';
import { segmentPath } from '../../fixtures/replay.ts';

const log = createLogger({ level: 'silent' });
const ZANDVOORT = 26;
const POP = 'track:population' as ProfileId;
const OWN = `track:${ZANDVOORT}` as ProfileId;
const KEY = 'pit-loss.laneMs.green' as EntryKey;
const NOT_APPLICABLE_SIDECAR = { known: false, reason: 'notApplicable' };

/** A copy of a Zandvoort race segment in a fresh dir, with `sidecar` (text) as its track sidecar. */
function recordingWith(sidecar: string | undefined, source = segmentPath('race-zandvoort-lap10.pwrec.gz')): string {
  const dir = mkdtempSync(join(tmpdir(), 'recorded-track-sidecar-'));
  const file = join(dir, 'session.pwrec.gz');
  copyFileSync(source, file);
  if (sidecar !== undefined) writeFileSync(trackSidecarPath(file), sidecar);
  return file;
}

/** A live run's declared defaults: every committed track file, as `serve.ts` builds its store. */
const live = declaredDefaults(
  { tracks: committedTrackFiles(TRACKS_DIR, (id, dir) => loadTrackFile(id, dir, log)), ratings: ratingsFor(null).file },
  ALL_ENTRIES,
);

/** The value a declared default holds, or the `Known` itself when it holds none. */
const valueOf = (v: ReturnType<typeof live>): unknown => (v.value.known ? v.value.value : v.value);

describe("a recording's track sidecar stands only for the session's own track (B16FIX)", () => {
  it('the live population mean is known (the committed files hold the field)', () => {
    expect(live(POP, KEY).value.known).toBe(true);
  });

  it.each([
    ['the not-applicable sidecar', JSON.stringify(NOT_APPLICABLE_SIDECAR)],
    ['a rejected sidecar: not JSON', '{ not json'],
    ['a rejected sidecar: no track file, no track id', JSON.stringify({ name: 'nothing' })],
    ['a rejected sidecar: a track id of the wrong type', JSON.stringify({ ...zandvoortTrackFile(), trackId: 'zandvoort' })],
  ])("%s: the track population's file-entry mean equals a live run's; the own track reads notApplicable", (_name, sidecar) => {
    const replay = recordedSnapshotOf(recordingWith(sidecar), log).declared;
    expect(replay(POP, KEY).value.known).toBe(true);
    expect(valueOf(replay(POP, KEY))).toBe(valueOf(live(POP, KEY)));
    expect(replay(POP, KEY).source).toEqual(live(POP, KEY).source);
    expect(replay(OWN, KEY).value).toEqual(unknown('notApplicable'));
  });

  it('the not-applicable sidecar: every other track reads its committed file, as a live run', () => {
    const replay = recordedSnapshotOf(recordingWith(JSON.stringify(NOT_APPLICABLE_SIDECAR)), log).declared;
    const others = committedTrackFiles(TRACKS_DIR, (id, dir) => loadTrackFile(id, dir, log)).ids().filter((id) => id !== ZANDVOORT);
    expect(others.length).toBeGreaterThan(0);
    for (const id of others) {
      const profile = `track:${id}` as ProfileId;
      expect(valueOf(replay(profile, KEY))).toEqual(valueOf(live(profile, KEY)));
    }
  });

  it("a sidecar naming its track: that track reads the sidecar, the population mean is a live run's", () => {
    const named = { ...zandvoortTrackFile(), defaults: { ...zandvoortTrackFile().defaults } };
    const replay = recordedSnapshotOf(recordingWith(JSON.stringify(named)), log).declared;
    expect(valueOf(replay(POP, KEY))).toBe(valueOf(live(POP, KEY)));
    expect(replay(OWN, KEY).value.known).toBe(true);
  });

  it("the session's track not readable from the recording: every id reads its committed file", () => {
    const dir = mkdtempSync(join(tmpdir(), 'recorded-track-sidecar-'));
    const notRecording = join(dir, 'empty.pwrec.gz');
    writeFileSync(notRecording, '');
    writeFileSync(trackSidecarPath(notRecording), JSON.stringify(NOT_APPLICABLE_SIDECAR));
    const replay = recordedSnapshotOf(notRecording, log).declared;
    expect(valueOf(replay(POP, KEY))).toBe(valueOf(live(POP, KEY)));
    expect(valueOf(replay(OWN, KEY))).toEqual(valueOf(live(OWN, KEY)));
    expect(replay(OWN, KEY).value.known).toBe(true);
  });
});

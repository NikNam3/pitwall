// Race model Plan 2 Task M5: the run snapshot in a replay, a reprocess and a rebuild (C38, C59, C62a; Review focus 4;
// review C1, C2, G8; review of M6, finding b). A live run of a committed segment writes the snapshot sidecar; its replay
// hands the start snapshot over at the recorded record index and the edit's snapshot at its decision, so the topic
// streams are equal. A recording without a snapshot sidecar (made before Plan 2, or with only the old priors and
// profiles sidecars) replays on declared defaults from the record its slots are known, built in memory: nothing is
// written beside it and the store is never touched. Seam: `./snapshot-support.ts`. Temporary dirs only (C84).
import { copyFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type DecisionRecord } from '@pitwall/domain';
import { processRecording } from '../../src/cli/process-recording.ts';
import { effectiveConfig } from '../../src/feature-config.ts';
import { noRunPriors, priorsSidecarPath } from '../../src/pipeline/decision-sidecars.ts';
import { profilesSidecarPath } from '../../src/pipeline/profile-sidecar.ts';
import { SessionFeeds } from '../../src/profiles/association/session-feeds.ts';
import { NOT_IN_RECORDING, recordingSnapshot, snapshotSidecarPath } from '../../src/profiles/snapshot/index.ts';
import { openDatabase } from '../../src/storage/db.ts';
import { profileFiles, ZANDVOORT_LANE_MS } from '../profiles/support.ts';
import { segmentPath } from '../fixtures/replay.ts';
import { chosen, fakeRatingsFor, last, listing, log, profileStore, replayOf, run, snapshotSidecarOf, tmp, type Seen } from './snapshot-support.ts';

const LAP10 = segmentPath('race-zandvoort-lap10.pwrec.gz');
/** The record of LAP10 (1778 records) after which the live run edits the store. */
const EDIT_AT = 800;

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});
const opened = () => {
  const s = profileStore();
  closers.push(s.closeAll);
  return s;
};

/** The probe's view per frame: what a replay must agree with its live run on (C38). */
const perFrame = (seen: readonly Seen[]) => seen.map((s) => [s.at, s.snapshot, JSON.stringify(s.association), JSON.stringify(chosen(s))]);

/** A copy of LAP10 alone in a fresh dir (no sidecar). */
const bareCopy = (): string => {
  const file = join(tmp(), basename(LAP10));
  copyFileSync(LAP10, file);
  return file;
};

describe('the snapshot in a replay (C38)', { timeout: 180_000 }, () => {
  it('replay hands it over at the same record index: the topic streams of live and replay are equal', async () => {
    const { store } = opened();
    const feeds = new SessionFeeds();
    const live = await run(LAP10, {
      record: true,
      extra: { runSnapshot: { store, ratingsFor: fakeRatingsFor(), feeds }, association: { feeds, namings: () => [] } },
      after: (index) => {
        if (index === EDIT_AT) store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: 'pit-loss.laneMs.green', value: 18_000, note: 'test' });
      },
    });
    const file = live.file!;
    const sidecar = snapshotSidecarOf(file)!;
    expect(sidecar.startAt).toEqual(expect.any(Number));
    expect(Object.keys(sidecar.snapshots)).toHaveLength(2);
    expect(chosen(last(live.seen))).toHaveLength(1);
    // the live run published its run inputs (C54): the snapshot in force and the association
    expect(live.messages.get('profiles.active')?.length ?? 0).toBeGreaterThan(0);
    expect(live.messages.get('profiles.association')?.length ?? 0).toBeGreaterThan(0);

    expect(recordingSnapshot(file, log)).toEqual(sidecar);
    const replay = await run(file, { extra: replayOf(file) });
    expect(perFrame(replay.seen)).toEqual(perFrame(live.seen));
    expect(replay.values).toEqual(live.values);
    // the same stream, the run inputs included: a replay publishes profiles.active and profiles.association as the live
    // run did (C38; review of M6, finding b: the association from the sidecar's start and the projection's decisions)
    expect(replay.messages.get('profiles.active')).toEqual(live.messages.get('profiles.active'));
    expect(replay.messages.get('profiles.association')).toEqual(live.messages.get('profiles.association'));
    expect(replay.hash).toBe(live.hash);
  });

  it('a recording without a snapshot sidecar replays with declared defaults from the record its slots are known, and no file is written beside it', async () => {
    const file = bareCopy();
    expect(recordingSnapshot(file, log)).toBeNull();
    const before = listing(join(file, '..'));
    const replay = await run(file, { extra: replayOf(file) });

    expect(replay.seen.length).toBeGreaterThan(0);
    for (const s of replay.seen) expect(s.snapshot !== null, `at ${s.at}`).toBe(s.slots);
    // ids from the slots, every human role none (a correction is not a sidecar, C38; review C2)
    const association = last(replay.seen).association!;
    expect(association.track).toBe('track:26');
    expect(association.humanDriver.every((p) => p === null)).toBe(true);
    // every value the track's declared default, marked "not in this recording" (C62a)
    expect(replay.values?.['track:26']?.['pit-loss.laneMs.green']).toMatchObject({
      value: { known: true, value: ZANDVOORT_LANE_MS },
      source: { kind: 'declared', from: expect.stringContaining(NOT_IN_RECORDING) },
    });
    // built in memory, never written (C59)
    expect(listing(join(file, '..'))).toEqual(before);
  });

  it('a recording with an old priors sidecar replays with declared defaults (design §14; review G8)', async () => {
    const file = bareCopy();
    writeFileSync(priorsSidecarPath(file), `${JSON.stringify(noRunPriors())}\n`);
    writeFileSync(profilesSidecarPath(file), 'null\n');
    expect(recordingSnapshot(file, log)).toBeNull();
    const before = listing(join(file, '..'));
    const replay = await run(file, { extra: replayOf(file) });
    expect(last(replay.seen).snapshot).not.toBeNull();
    expect(replay.values?.['track:26']?.['pit-loss.laneMs.green']?.source).toEqual({ kind: 'declared', from: expect.stringContaining(NOT_IN_RECORDING) });
    expect(listing(join(file, '..'))).toEqual(before);
  });

  it('a replay or rebuild never writes the store (review C1)', async () => {
    const { store, dataDir } = opened();
    const ensureFor = vi.spyOn(store, 'ensureFor');
    const before = profileFiles(dataDir);
    const file = bareCopy();
    // a replay that is handed the store as well (a served replay): the recording's sidecars win, the store is not used
    const feeds = new SessionFeeds();
    const replay = await run(file, { extra: { ...replayOf(file), runSnapshot: { store, ratingsFor: fakeRatingsFor(), feeds } } });
    expect(last(replay.seen).snapshot).not.toBeNull();
    expect(ensureFor).not.toHaveBeenCalled();
    expect(profileFiles(dataDir)).toEqual(before);
    expect(snapshotSidecarOf(file)).toBeUndefined();
  });
});

describe('the snapshot in a rebuild (C59, C61)', { timeout: 180_000 }, () => {
  it('a rebuild writes no file in the recording\'s folder', async () => {
    // a recording with its snapshot sidecar, and one without
    const { store } = opened();
    const feeds = new SessionFeeds();
    const live = await run(LAP10, { record: true, extra: { runSnapshot: { store, ratingsFor: fakeRatingsFor(), feeds } } });
    const withSidecar = join(tmp(), basename(live.file!));
    copyFileSync(live.file!, withSidecar);
    copyFileSync(snapshotSidecarPath(live.file!), snapshotSidecarPath(withSidecar));
    for (const file of [withSidecar, bareCopy()]) {
      const before = listing(join(file, '..'));
      const db = openDatabase(join(tmp(), 'rebuild.db'));
      await processRecording(file, db, log, new AbortController().signal, effectiveConfig([]), 'unversioned');
      expect(listing(join(file, '..'))).toEqual(before);
      db.close();
    }
  });

  it('the recorded snapshotChosen decisions reach a reprocess as they reached the live run', async () => {
    const { store } = opened();
    const feeds = new SessionFeeds();
    const live = await run(LAP10, {
      record: true,
      extra: { runSnapshot: { store, ratingsFor: fakeRatingsFor(), feeds } },
      after: (index) => {
        if (index === EDIT_AT) store.apply({ kind: 'profiles.override.set', profile: 'car:population', key: 'car-pace.offset.tauBetween', value: 0.02, note: 'test' });
      },
    });
    const replay = await run(live.file!, { extra: replayOf(live.file!) });
    const named = (seen: readonly Seen[]) => (chosen(last(seen)) as Extract<DecisionRecord, { kind: 'snapshotChosen' }>[]).map((d) => d.snapshot);
    expect(named(replay.seen)).toEqual(named(live.seen));
    expect(named(live.seen)).toHaveLength(1);
  });
});

// Race model Plan 2 Task M5: every builder that reads a recording's sidecars into a `FeedPipeline` reads the snapshot
// sidecar too (`recordingSnapshot`; review I12), and the snapshot changes no unit's output (no unit reads `view.profiles`
// yet; review I14; "nothing in this plan changes a run's output"). A committed segment, copied with sidecars written
// into temporary dirs (C84).
//
// The reference: the segment's topic stream hash with every registered feature, computed on this task's base (integ
// after P1, W1, M12, M2b, M6, M9 and batch 3; no committed reference existed at P1's merge, see the report), leaving out
// the feed's run inputs `profiles.active` and `profiles.association`, which M5 starts publishing in replays (C54, C38).
import { copyFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES } from '@pitwall/analysis';
import type { TopicName } from '@pitwall/contracts';
import type { EntryKey, ProfileId, ProfileValue, RunSnapshots } from '@pitwall/domain';
import { captureMoment } from '../../src/moments/capture.ts';
import { topicStreamHash } from '../../src/pipeline/stream-hash.ts';
import { resolvedOf } from '../../src/profiles/check/resolved.ts';
import { committedTrackFiles, POPULATION_IDS } from '../../src/profiles/defaults.ts';
import { buildSnapshot, snapshotSidecarPath } from '../../src/profiles/snapshot/index.ts';
import { ratingsFor } from '../../src/ratings-files/load.ts';
import { loadTrackFile, TRACKS_DIR } from '../../src/track-files/load.ts';
import { segmentPath } from '../fixtures/replay.ts';
import { tmp } from './snapshot-support.ts';

const LAP10 = segmentPath('race-zandvoort-lap10.pwrec.gz');
/**
 * LAP10's topic stream hash, `profiles.active` and `profiles.association` left out (`leaveOut` honoured). Recomputed in
 * M5's test round 2 on the branch with batch 5 merged: round 1's value (`0d49a7d1…f0b5`) was taken on a base whose
 * `topicStreamHash` stub ignored `leaveOut`, so it hashed those topics too.
 */
// E14 (2026-11-24): the `fuel` feature registers FUEL_CONFIG (`fieldWindowMs`, C47), so the effective config carries a `fuel` key.
// E7 (2026-11-26): the `car-pace` feature registers CAR_PACE_CONFIG (`fieldWindowMs`, C47), so the effective config carries a `car-pace` key.
// E11 (2026-11-26): the `driver-pace` feature registers DRIVER_PACE_CONFIG (`fieldWindowMs`, C47), so the effective config carries a `driver-pace` key.
// Recomputed at MEASUREQ (race-model/euler d0a5a48c): a lap Session History confirms from the open lap has its end readings
// unknown, and online AI fuel is unknown, so the segment's lap records changed (a ruled change, not a regression).
// Recomputed at AIFUEL round 2 (race-model/aifuel c4fb8ea0): online AI fuel is as received again in live state and
// judged per lap by the laps recorder, so the segment's lap records changed again (ruled, user 2026-12-02).
// FIXRUN5 pre-steps (2026-12-08): the `race-hazard` feature's config gains R83's queue knobs (`scQueueMaxGapMs`,
// `scQueueMaxGapChangeMs`, C47), so the effective config changed; with them reverted the old reference holds.
// Simulator switch P1 (2026-12-11): `forecast-score`'s config gains `predictiveRaces` (C47), so the effective config
// changed; with it reverted the old reference (`b001c4a8…73b6`) holds.
// Simulator switch F + J (2026-12-12): the stop-cost readers (Task F: `pitLosses.track` from `stop-cost`) and the
// pit-exit stretch end as a profile entry (Task J, R94) change the segment's topic stream (ruled changes; before them
// `562c9a98…c4e8`).
const REFERENCE = '5b16aaa6972bca5664dce21b0c70ad9eee94b18e0768f9cdbb6fbd1719b8cc1a';
const RUN_INPUTS: readonly TopicName[] = ['profiles.active', 'profiles.association'];

/** A copy of LAP10 alone in a fresh dir. */
const copy = (): string => {
  const file = join(tmp(), basename(LAP10));
  copyFileSync(LAP10, file);
  return file;
};

/** A snapshot sidecar of declared defaults (the committed track and ratings files) for Zandvoort and every population, its start at record `startAt`; `tag` makes another fingerprint. */
function declaredSidecar(file: string, o: { startAt?: number; tag?: string } = {}): RunSnapshots {
  const resolved = resolvedOf(['track:26', ...POPULATION_IDS], new Map(), { entries: ALL_ENTRIES, tracks: committedTrackFiles(TRACKS_DIR, loadTrackFile), ratings: ratingsFor(null).file });
  const values: Record<ProfileId, Record<EntryKey, ProfileValue>> = Object.fromEntries(
    Object.entries(resolved).map(([id, entries]) => [id, Object.fromEntries(Object.entries(entries).map(([key, { resolvedFrom: _from, ...value }]) => [key, value]))]),
  );
  const start = { track: 'track:26', car: [], tyre: {}, aiDriver: [], humanDriver: o.tag === undefined ? [] : [o.tag] };
  const snapshot = buildSnapshot(values, start);
  const snapshots: RunSnapshots = { start: snapshot.fingerprint, startAt: o.startAt ?? 0, snapshots: { [snapshot.fingerprint]: snapshot } };
  writeFileSync(snapshotSidecarPath(file), JSON.stringify(snapshots));
  return snapshots;
}

describe('the snapshot changes no run output (review I14)', { timeout: 300_000 }, () => {
  it('a fixture segment\'s topic stream hash equals the reference, with and without a snapshot sidecar of declared defaults', async () => {
    expect(await topicStreamHash(LAP10, { leaveOut: RUN_INPUTS })).toBe(REFERENCE);
    const file = copy();
    declaredSidecar(file);
    expect(await topicStreamHash(file, { leaveOut: RUN_INPUTS })).toBe(REFERENCE);
  });
});

describe('the builders read the snapshot sidecar (review I12)', { timeout: 300_000 }, () => {
  it('stream-hash reads the snapshot sidecar: another start snapshot, another stream (profiles.active)', async () => {
    const [a, b] = [copy(), copy()];
    declaredSidecar(a);
    declaredSidecar(b, { tag: 'driver:person:other' });
    const [hashA, hashB] = [await topicStreamHash(a), await topicStreamHash(b)];
    expect(hashA).not.toBe(hashB);
    // with the run inputs left out they agree again: only the snapshot in force differs
    expect(await topicStreamHash(a, { leaveOut: RUN_INPUTS })).toBe(await topicStreamHash(b, { leaveOut: RUN_INPUTS }));
  });

  it('moment capture reads the snapshot sidecar', async () => {
    const file = copy();
    const sidecar = declaredSidecar(file);
    const moment = await captureMoment(file, 20_000);
    const active = moment.find((m) => m.topic === 'profiles.active');
    expect(active).toEqual({ topic: 'profiles.active', params: {}, value: { snapshot: sidecar.start, changedAtFrame: null } });
  });
});

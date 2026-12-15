// Race model Plan 2 Task M5: every builder that reads a recording's sidecars into a `FeedPipeline` reads the snapshot
// sidecar too (`recordingSnapshot`; review I12), and a snapshot sidecar of declared defaults changes no unit's output
// (review I14): a run on it gives the stream a run without a sidecar gives, which runs on the declared defaults built in
// memory (`declaredSnapshot`, C62a). A committed segment, copied with sidecars written into temporary dirs (C84).
//
// The reference: the segment's topic stream hash with every registered feature, computed on this task's base (integ
// after P1, W1, M12, M2b, M6, M9 and batch 3; no committed reference existed at P1's merge, see the report), leaving out
// the feed's run inputs `profiles.active` and `profiles.association`, which M5 starts publishing in replays (C54, C38).
import { copyFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TopicName } from '@pitwall/contracts';
import type { Association, RunSnapshots } from '@pitwall/domain';
import { captureMoment } from '../../src/moments/capture.ts';
import { topicStreamHash } from '../../src/pipeline/stream-hash.ts';
import { declaredSnapshot, snapshotSidecarPath } from '../../src/profiles/snapshot/index.ts';
import { recordedSnapshotOf } from '../../src/profiles/snapshot/recorded.ts';
import { segmentPath } from '../fixtures/replay.ts';
import { run, tmp } from './snapshot-support.ts';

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
// Simulator switch X round 4 (review I14 on X): unchanged; the run without a sidecar always gave it. Since Task F,
// `pitLosses.track` reads the player's driver role (`stationaryMeanMs`, `stop-cost`'s mixture) and the source of the
// track's lane value (its `parts`: a declared value a snapshot lacks reads "not in this recording", C62a). A sidecar
// naming the track alone (no car, tyre or driver role) with the values as resolved therefore gave `c806f645…c8f5ac`;
// the sidecar of declared defaults is now the one a run without a sidecar builds: its start association, its values.
// Simulator switch integration (2026-12-15): the race model's readers on the integration branch (GN, IMC/IMO, S2, IMX,
// TF, LG with R96–R98, IMR) change the stream (before them `5b16aaa6…cc1a`); two runs, with and without the sidecar, agree.
// Task Y (2026-12-15): the old fields gone, a rival's weather switch names its compounds (Q1 c), the generator's weather
// list: before `9460802d…d847`; two runs, with and without the sidecar, agree.
// Undercut's maxScenarioPolicies 16,000 → 8,000 (2026-12-15, the effective config the feed publishes): before
// `50ba671f…4833`; two runs, with and without the sidecar, agree.
const REFERENCE = '8362767e566fa6c299474a34a5e73015001adc0603653ef1cab4467e6af0208c';
const RUN_INPUTS: readonly TopicName[] = ['profiles.active', 'profiles.association'];

/** A copy of LAP10 alone in a fresh dir. */
const copy = (): string => {
  const file = join(tmp(), basename(LAP10));
  copyFileSync(LAP10, file);
  return file;
};

/** The start association a replay of LAP10 without a snapshot sidecar builds from its slots (C62c), as `view.profiles` gives it. */
async function runStart(): Promise<Association> {
  const { seen } = await run(LAP10, { extra: { recordedSnapshot: recordedSnapshotOf(LAP10) } });
  const start = seen.find((s) => s.association !== null)?.association ?? undefined;
  expect(start, 'the run knows its slots').toBeDefined();
  return start as Association;
}

/** A start naming the track alone: what the builder cases (I12) put in their sidecars; they check the sidecar is read, not what the run reads of it. */
const TRACK_ONLY: Association = { track: 'track:26', car: [], tyre: {}, aiDriver: [], humanDriver: [] };

/**
 * A snapshot sidecar of declared defaults with start association `start`: the snapshot a run without a sidecar builds in
 * memory (`declaredSnapshot` over the recording's declared defaults, `recordedSnapshotOf`), its start at record 0; `tag`
 * names a person for slot 0's human frames, so another fingerprint.
 */
function declaredSidecar(file: string, start: Association, o: { tag?: string } = {}): RunSnapshots {
  const { entries, declared } = recordedSnapshotOf(file);
  const named = o.tag === undefined ? start : { ...start, humanDriver: [o.tag, ...start.humanDriver.slice(1)] };
  const snapshot = declaredSnapshot(named, entries, declared);
  const snapshots: RunSnapshots = { start: snapshot.fingerprint, startAt: 0, snapshots: { [snapshot.fingerprint]: snapshot } };
  writeFileSync(snapshotSidecarPath(file), JSON.stringify(snapshots));
  return snapshots;
}

describe('a snapshot of declared defaults changes no run output (review I14)', { timeout: 300_000 }, () => {
  it('a fixture segment\'s topic stream hash equals the reference, with and without a snapshot sidecar of declared defaults', async () => {
    expect(await topicStreamHash(LAP10, { leaveOut: RUN_INPUTS })).toBe(REFERENCE);
    const file = copy();
    declaredSidecar(file, await runStart());
    expect(await topicStreamHash(file, { leaveOut: RUN_INPUTS })).toBe(REFERENCE);
  });
});

describe('the builders read the snapshot sidecar (review I12)', { timeout: 300_000 }, () => {
  it('stream-hash reads the snapshot sidecar: another start snapshot, another stream (profiles.active)', async () => {
    const [a, b] = [copy(), copy()];
    declaredSidecar(a, TRACK_ONLY);
    declaredSidecar(b, TRACK_ONLY, { tag: 'driver:person:other' });
    const [hashA, hashB] = [await topicStreamHash(a), await topicStreamHash(b)];
    expect(hashA).not.toBe(hashB);
    // with the run inputs left out they agree again: only the snapshot in force differs
    expect(await topicStreamHash(a, { leaveOut: RUN_INPUTS })).toBe(await topicStreamHash(b, { leaveOut: RUN_INPUTS }));
  });

  it('moment capture reads the snapshot sidecar', async () => {
    const file = copy();
    const sidecar = declaredSidecar(file, TRACK_ONLY);
    const moment = await captureMoment(file, 20_000);
    const active = moment.find((m) => m.topic === 'profiles.active');
    expect(active).toEqual({ topic: 'profiles.active', params: {}, value: { snapshot: sidecar.start, changedAtFrame: null } });
  });
});

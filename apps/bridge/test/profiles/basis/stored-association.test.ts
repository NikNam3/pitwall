// Race model Plan 2 Task M5: a stored session's association (C62c, C38; review I3, J5). `storedAssociation(dataDir)` is
// M6's `finalAssociation` over `storedStartAssociation(readSnapshotSidecar(recording), slots)`, the recording's
// decisions sidecar and the session's correction file: the snapshot sidecar's start, else the slots with every human
// role none; never recomputed by naming (a replay sees what the run saw). It is `readStoredSlices`' default. Recordings
// and sidecars are files in temporary dirs the test made; the data dir is a temporary one (C84).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { carId, unknown, type Association, type RunSnapshots, type SessionRef } from '@pitwall/domain';
import type { Projection } from '@pitwall/engine/readers';
import { decisionsSidecarPath, type RecordedDecision } from '../../../src/pipeline/decision-sidecars.ts';
import { writeCorrection } from '../../../src/profiles/association/corrections.ts';
import { storedAssociation } from '../../../src/profiles/basis/stored-association.ts';
import type { CheckRepository, StoredSlots } from '../../../src/profiles/check/stored-slices.ts';
import { readStoredSlices } from '../../../src/profiles/slices.ts';
import { snapshotSidecarPath } from '../../../src/profiles/snapshot/index.ts';
import type { SessionKey, StoredSessionRow } from '../../../src/storage/db.ts';
import { pwrecHeader } from '../../pwrec/helpers.ts';
import { history, lap, session as sessionRow, slot, stored } from '../../storage/records.ts';

let dir: string;
let dataDir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'm5-stored-association-'));
  dataDir = mkdtempSync(join(tmpdir(), 'm5-data-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});

const REF: SessionRef = { sessionUid: '11', weekendId: 'w1' };
/** Slot 0 the player's seat (team 3 #1, human), slot 1 an AI driver (id 9) of team 4. */
const SLOTS: StoredSlots = { trackId: 26, cars: [{ teamId: 3, driverId: null }, { teamId: 4, driverId: 9 }], compounds: [18] };
const FROM_SLOTS: Association = { track: 'track:26', car: ['car:3', 'car:4'], tyre: { 18: 'tyre:18' }, aiDriver: [null, 'driver:ai:9'], humanDriver: [null, null] };
const human = (car: number) => ({ kind: 'humanDriver' as const, car: carId(car) });

/** A recording file of `name` in the temp dir (an empty pwrec). */
const recording = (name = 'session.pwrec.gz'): string => {
  const path = join(dir, name);
  writeFileSync(path, gzipSync(pwrecHeader()));
  return path;
};

/** The snapshot sidecar of `file` whose start snapshot's association is `start`. */
const withSnapshot = (file: string, start: Association): void => {
  const snapshots: RunSnapshots = { start: 'fp-start', startAt: 3, snapshots: { 'fp-start': { fingerprint: 'fp-start', start, values: {} } } };
  writeFileSync(snapshotSidecarPath(file), JSON.stringify(snapshots));
};

const withDecisions = (file: string, decisions: RecordedDecision[]): void => {
  writeFileSync(decisionsSidecarPath(file), JSON.stringify(decisions));
};

const correction = (profile: string | null, committedAt = '2026-11-24T10:00:00.000Z') =>
  writeCorrection(dataDir, { session: REF, roles: [{ role: human(0), profile, seat: { teamId: 3, raceNumber: 1 }, committedAt }] });

describe('storedAssociation (C62c; review I3)', () => {
  it('without a snapshot sidecar: from the slots, every human role none', () => {
    expect(storedAssociation(dataDir)(REF, SLOTS, recording())).toEqual(FROM_SLOTS);
    // no recording stored at all: the same
    expect(storedAssociation(dataDir)(REF, SLOTS, null)).toEqual(FROM_SLOTS);
  });

  it('the snapshot sidecar\'s start, as the run saw it', () => {
    const file = recording();
    withSnapshot(file, { ...FROM_SLOTS, humanDriver: ['driver:person:sidecar', null] });
    expect(storedAssociation(dataDir)(REF, SLOTS, file).humanDriver).toEqual(['driver:person:sidecar', null]);
  });

  it('its decisions sidecar\'s association decisions, then its correction file (C62c: correction over decisions over start)', () => {
    const file = recording();
    withSnapshot(file, { ...FROM_SLOTS, humanDriver: ['driver:person:sidecar', null] });
    withDecisions(file, [{ recordIndex: 40, decision: { kind: 'association', role: human(0), profile: 'driver:person:decided' }, seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-23T20:00:00.000Z' }]);
    expect(storedAssociation(dataDir)(REF, SLOTS, file).humanDriver).toEqual(['driver:person:decided', null]);
    correction('driver:person:corrected');
    expect(storedAssociation(dataDir)(REF, SLOTS, file).humanDriver).toEqual(['driver:person:corrected', null]);
  });

  it('never recomputed by naming: another session\'s naming for the seat changes nothing (C38)', () => {
    const file = recording();
    // an earlier session of the same seat, its human role named in its own decisions sidecar
    const other = recording('earlier.pwrec.gz');
    withDecisions(other, [{ recordIndex: 5, decision: { kind: 'association', role: human(0), profile: 'driver:person:elsewhere' }, seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-01T20:00:00.000Z' }]);
    writeCorrection(dataDir, { session: { sessionUid: '10', weekendId: 'w1' }, roles: [{ role: human(0), profile: 'driver:person:elsewhere', seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-01T21:00:00.000Z' }] });
    expect(storedAssociation(dataDir)(REF, SLOTS, file)).toEqual(FROM_SLOTS);
  });
});

describe('readStoredSlices\' default association (review I3)', () => {
  const CURRENT = 'v-now';
  const keyText = (k: SessionKey): string => `${k.sessionUid}/${k.weekendId}/${k.playerCar}`;

  /** A complete current practice row of `REF`, stored by player car 0, its recording `file`, with laps of both cars. */
  const rowWith = (file: string): StoredSessionRow =>
    stored(
      sessionRow(REF.sessionUid, {
        weekendId: REF.weekendId, kind: 'practice', playerCar: carId(0), pwrecPath: file, trackId: 26,
        cars: [slot(0, { teamId: 3, raceNumber: 1 }), slot(1, { teamId: 4, raceNumber: 2 }, 'AI', 9)],
      }),
      true,
      CURRENT,
    );

  const fakeRepo = (row: StoredSessionRow): CheckRepository => ({
    sessionsOf: (weekendId) => (weekendId === row.weekendId ? [row] : []),
    sessionOf: (k) => (keyText(k) === keyText(row) ? row : undefined),
    projectionOf: async () => history({ laps: [0, 1].flatMap((c) => [1, 2, 3].map((n) => lap(c, n))) }) as Projection as Awaited<ReturnType<CheckRepository['projectionOf']>>,
    finalBasisInputs: () => ({ startBasis: row.startBasis, decisions: [] }),
    seatSessionsBefore: () => [],
  });

  const readOne = async (file: string): Promise<Association> => {
    const row = rowWith(file);
    const set = await readStoredSlices({ repo: fakeRepo(row), weekendIds: [row.weekendId], track: () => unknown('notApplicable'), rulesVersion: CURRENT, stale: 'skip', dataDir });
    expect(set.sessions).toHaveLength(1);
    return set.sessions[0]!.slice.association as Association;
  };

  it('readStoredSlices\' default association is the stored final association: the snapshot sidecar\'s start, else the slots with humans none; never recomputed by naming (C38; review I3)', async () => {
    const bare = recording('bare.pwrec.gz');
    expect((await readOne(bare)).humanDriver).toEqual([null, null]);

    const file = recording();
    withSnapshot(file, { track: 'track:26', car: ['car:3', 'car:4'], tyre: { 18: 'tyre:18' }, aiDriver: [null, 'driver:ai:9'], humanDriver: ['driver:person:sidecar', null] });
    expect((await readOne(file)).humanDriver).toEqual(['driver:person:sidecar', null]);
    // the session's correction file (the data dir's) over it
    correction('driver:person:corrected');
    expect((await readOne(file)).humanDriver).toEqual(['driver:person:corrected', null]);
  });
});

// Race model Plan 2 Task M5: the run snapshot itself (C62a as changed by contract changes 5 and 7, C38, C59; R15; design
// §14; review I4, I12; supervisor ruling on P1FIX: a key missing from a snapshot takes its declared default). Pure
// functions over synthetic entries (`../support.ts`) and sidecars in temporary dirs; the committed sidecars of every past
// format live in `./fixtures/` (C84).
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { known, type Association, type EntryDeclaration, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { headerFor } from '../../../../../packages/engine/test/builders/packet.ts';
import { createLogger } from '../../../src/log.ts';
import { buildSnapshot, decodeSnapshot, gameVersionOf, NOT_IN_RECORDING, readSnapshotSidecar, recordingSnapshot, SNAPSHOT_SIDECAR, snapshotSidecarPath } from '../../../src/profiles/snapshot/index.ts';
import { CAR_OFFSET, CAR_OFFSET_TAU, ENTRIES, LANE, learned } from '../support.ts';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'm5-snapshot-unit-'));
const silent = createLogger({ level: 'silent' });

const START: Association = { track: 'track:26', car: ['car:3', null], tyre: { 18: 'tyre:18' }, aiDriver: [null, 'driver:ai:0'], humanDriver: [null, null] };
const VALUES: Record<ProfileId, Record<EntryKey, ProfileValue>> = {
  'car:3': { 'car-pace.offset': learned(0.002, 0.001) },
  'track:26': { 'pit-loss.laneMs.green': learned(17_100, 900) },
};

/** A per-setting copy of the lane loss (R68): `<key>#short`, as the generator declares one. */
const LANE_SHORT: EntryDeclaration = { ...LANE, key: 'pit-loss.laneMs.green#short', conditions: [...LANE.conditions, 'raceLength'] };
const WITH_SHORT: readonly EntryDeclaration[] = [...ENTRIES, LANE_SHORT];

/** A declared default that names its profile and key, so a test sees which it was asked for. */
const DECLARED = (id: ProfileId, key: EntryKey): ProfileValue => ({
  value: known(42, 0), total: 7, own: 7, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'declared', from: `neutral: ${id} ${key}` }, stale: false,
});

describe('buildSnapshot (R15; review I4)', () => {
  it('the snapshot holds values exactly as resolved, and the start association', () => {
    const snapshot = buildSnapshot(structuredClone(VALUES), structuredClone(START));
    expect(snapshot.values).toEqual(VALUES);
    expect(snapshot.start).toEqual(START);
    expect(snapshot.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the fingerprint is of the content: the same in any key order, another for another value or start', () => {
    const fp = buildSnapshot(VALUES, START).fingerprint;
    const reordered = { 'track:26': VALUES['track:26']!, 'car:3': VALUES['car:3']! };
    expect(buildSnapshot(reordered, { humanDriver: [null, null], aiDriver: [null, 'driver:ai:0'], tyre: { 18: 'tyre:18' }, car: ['car:3', null], track: 'track:26' }).fingerprint).toBe(fp);
    expect(buildSnapshot({ ...VALUES, 'car:3': { 'car-pace.offset': learned(0.003, 0.001) } }, START).fingerprint).not.toBe(fp);
    expect(buildSnapshot(VALUES, { ...START, humanDriver: ['driver:person:dr', null] }).fingerprint).not.toBe(fp);
  });

  it('a stale flag does not change the snapshot\'s fingerprint, and the values keep it', () => {
    const staleValues = { ...VALUES, 'car:3': { 'car-pace.offset': { ...learned(0.002, 0.001), stale: true } } };
    const stale = buildSnapshot(staleValues, START);
    expect(stale.fingerprint).toBe(buildSnapshot(VALUES, START).fingerprint);
    expect(stale.values['car:3']?.['car-pace.offset']?.stale).toBe(true);
  });
});

describe('decodeSnapshot (C62a; design §14; supervisor ruling on P1FIX)', () => {
  const recorded = () => ({
    fingerprint: 'fp-recorded',
    start: START,
    values: {
      'car:3': { 'car-pace.offset': learned(0.002, 0.001), 'car-pace.retired': learned(1, 1) },
      'car:population': { 'car-pace.offset': learned(0.001, 0.002) },
      'track:26': { 'pit-loss.laneMs.green': learned(17_100, 900) },
    },
  });

  it('decode: missing key → declared default, unknown key ignored', () => {
    const snapshot = decodeSnapshot(JSON.parse(JSON.stringify(recorded())), WITH_SHORT, DECLARED);
    // as recorded: its fingerprint (decisions name it), its start, every value it holds of a declared key
    expect(snapshot.fingerprint).toBe('fp-recorded');
    expect(snapshot.start).toEqual(START);
    expect(snapshot.values['car:3']?.['car-pace.offset']).toEqual(learned(0.002, 0.001));
    expect(snapshot.values['track:26']?.['pit-loss.laneMs.green']).toEqual(learned(17_100, 900));
    // a key no entry declares any more: ignored
    expect(snapshot.values['car:3']).not.toHaveProperty(['car-pace.retired']);
    // a key the code declares for the profile and the snapshot lacks: its declared default, marked as not in this recording
    expect(snapshot.values['car:population']?.[CAR_OFFSET_TAU.key]).toMatchObject({ value: known(42, 0), total: 7, source: { kind: 'declared', from: expect.stringContaining(NOT_IN_RECORDING) } });
    // a per-setting key too: its declared default, never the pooled value (C62a; ruling on P1FIX)
    expect(snapshot.values['track:26']?.[LANE_SHORT.key]).toMatchObject({ value: known(42, 0), total: 7, source: { kind: 'declared', from: expect.stringContaining(NOT_IN_RECORDING) } });
    // a key the profile does not hold is not added
    expect(snapshot.values['car:3']).not.toHaveProperty([CAR_OFFSET_TAU.key]);
    expect(Object.keys(snapshot.values['car:3'] ?? {})).toEqual([CAR_OFFSET.key]);
  });

  it('a malformed snapshot throws', () => {
    // a well-formed one decodes
    expect(decodeSnapshot({ fingerprint: 'fp', start: START, values: {} }, ENTRIES, DECLARED)).toEqual({ fingerprint: 'fp', start: START, values: {} });
    expect(() => decodeSnapshot({ fingerprint: 3, start: START, values: {} }, ENTRIES, DECLARED)).toThrow();
    expect(() => decodeSnapshot({ fingerprint: 'fp', start: { track: 7 }, values: {} }, ENTRIES, DECLARED)).toThrow();
    expect(() => decodeSnapshot({ fingerprint: 'fp', start: START, values: { 'car:3': { 'car-pace.offset': { value: 1 } } } }, ENTRIES, DECLARED)).toThrow();
  });
});

describe('the snapshot sidecar (C59; review I12)', () => {
  it('lives at <recording>.snapshot.json', () => {
    expect(SNAPSHOT_SIDECAR).toBe('.snapshot.json');
    expect(snapshotSidecarPath('/x/session.pwrec.gz')).toBe('/x/session.pwrec.gz.snapshot.json');
  });

  it('reads back as written; none without one; a broken one is none, with a warning', () => {
    const dir = tmp();
    const recording = join(dir, 'session.pwrec.gz');
    expect(readSnapshotSidecar(recording, silent)).toBeNull();
    expect(recordingSnapshot(recording, silent)).toBeNull();

    const snapshots = { start: 'fp-recorded', startAt: 12, snapshots: { 'fp-recorded': { fingerprint: 'fp-recorded', start: START, values: VALUES } } };
    writeFileSync(snapshotSidecarPath(recording), JSON.stringify(snapshots));
    expect(readSnapshotSidecar(recording, silent)).toEqual(snapshots);
    expect(recordingSnapshot(recording, silent)).toEqual(snapshots);

    const lines: string[] = [];
    const log = createLogger({ level: 'warn', destination: new Writable({ write(c, _e, cb) { lines.push(String(c)); cb(); } }) });
    writeFileSync(snapshotSidecarPath(recording), '{"start": 7}');
    expect(readSnapshotSidecar(recording, log)).toBeNull();
    expect(lines.length).toBeGreaterThan(0);
  });

  it.each([
    ['with startAt (Plan 2)', 'start-at.snapshot.json', 17],
    ['without startAt (Plan 1\'s RunSnapshots)', 'no-start-at.snapshot.json', null],
  ])('committed sidecars of every past format decode: %s', (_what, fixture, startAt) => {
    const recording = join(tmp(), 'session.pwrec.gz');
    copyFileSync(join(import.meta.dirname, 'fixtures', fixture), snapshotSidecarPath(recording));
    const read = recordingSnapshot(recording, silent);
    expect(read).not.toBeNull();
    expect(read!.start).toBe('fp-start');
    expect(read!.startAt).toBe(startAt);
    const snapshot = read!.snapshots['fp-start']!;
    // and each snapshot decodes against today's entries
    const decoded = decodeSnapshot(snapshot, ENTRIES, DECLARED);
    expect(decoded.values['car:3']?.['car-pace.offset']?.value).toEqual(known(0.002, 0));
  });
});

describe('gameVersionOf', () => {
  it('<gameMajorVersion>.<gameMinorVersion> of a packet header', () => {
    expect(gameVersionOf(headerFor('session', { gameMajorVersion: 1, gameMinorVersion: 12 }))).toBe('1.12');
    expect(gameVersionOf(headerFor('participants', { gameMajorVersion: 2, gameMinorVersion: 0 }))).toBe('2.0');
  });
});

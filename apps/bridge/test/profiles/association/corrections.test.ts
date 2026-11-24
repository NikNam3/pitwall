// Race model Plan 2 Task M6, corrections (C62c, C24, C60; math §9.3; review J5). A correction is the bridge's data:
// `<dataDir>/profiles/associations/<sessionUid>_<weekendId>.json`, written temp + rename, never a fact of the session's
// log and never in SQLite. `profiles.association.correct` (through `AssociationRouting`) writes it with the role's seat
// (human roles) and the time; correcting a role again replaces that role's entry; it changes the final association and
// flags the values learned from that session stale (`ProfileStore.markStaleFrom`). Temp dirs only (C84).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { carId, type Association, type CarKey, type SessionRef } from '@pitwall/domain';
import { finalAssociation } from '../../../src/profiles/association/association.ts';
import { correctionPath, readCorrection, writeCorrection, type AssociationCorrection } from '../../../src/profiles/association/corrections.ts';
import { AssociationRouting, type AssociationRoutingDeps } from '../../../src/profiles/association/routing.ts';
import { SessionFeeds } from '../../../src/profiles/association/session-feeds.ts';
import { learned, opener, SESSION_A, STOP, tempDataDir } from '../support.ts';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'm6-corrections-'));
const REF: SessionRef = { sessionUid: '4011121896695002375', weekendId: '548397152' };
const SEAT: CarKey = { teamId: 3, raceNumber: 1 };
const NOW = '2026-11-23T10:00:00.000Z';
const human0 = { kind: 'humanDriver', car: carId(0) } as const;

const START: Association = { track: 'track:26', car: ['car:3', 'car:4'], tyre: { 16: 'tyre:16' }, aiDriver: [null, 'driver:ai:9'], humanDriver: [null, null] };

/** Every file under `dir`, relative, with its text. */
function filesUnder(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else out.set(path, readFileSync(join(dir, path), 'utf8'));
    }
  };
  if (existsSync(dir)) walk('');
  return out;
}

const routingOn = (dataDir: string, o: Partial<AssociationRoutingDeps> = {}): AssociationRouting =>
  new AssociationRouting({
    feeds: new SessionFeeds(),
    sessionOf: () => undefined,
    dataDir,
    seatOf: (_ref, car) => (car === 0 ? SEAT : { teamId: 4, raceNumber: 7 }),
    now: () => NOW,
    markStale: () => 0,
    // a stored session no feed runs: what every correction here corrects, unless a test says otherwise
    stored: () => true,
    running: () => false,
    ...o,
  });

describe('correction files (C62c, review J5)', () => {
  it('written to <dataDir>/profiles/associations/<sessionUid>_<weekendId>.json, read back whole; none: null', () => {
    const data = tmp();
    expect(readCorrection(data, REF)).toBeNull();
    const correction: AssociationCorrection = { session: REF, roles: [{ role: human0, profile: 'driver:person:dr', seat: SEAT, committedAt: NOW }] };
    writeCorrection(data, correction);
    expect(correctionPath(data, REF)).toBe(join(data, 'profiles', 'associations', `${REF.sessionUid}_${REF.weekendId}.json`));
    expect(JSON.parse(readFileSync(correctionPath(data, REF), 'utf8'))).toEqual(correction);
    expect(readCorrection(data, REF)).toEqual(correction);
    // temp + rename: nothing else is left in the folder
    expect(readdirSync(join(data, 'profiles', 'associations'))).toEqual([`${REF.sessionUid}_${REF.weekendId}.json`]);
  });
});

describe('profiles.association.correct (C62c, C24, C60, math §9.3)', () => {
  const stores = opener();
  afterEach(() => stores.closeAll());

  it('a correction is a file, changes the final association, never the log or the database, and marks learned values stale', () => {
    const data = tempDataDir();
    const store = stores.open(data);
    // two learned stop times of AI driver 0: one rests on the corrected session, one on another session only
    const other: SessionRef = { sessionUid: '99', weekendId: '1' };
    const fromOther = learned(3100, 200);
    if (fromOther.source.kind !== 'learned') throw new Error('learned');
    store.saveLearned('driver:ai:0', { [STOP.key]: learned(3300, 200) });
    store.saveLearned('driver:ai:3', { [STOP.key]: { ...fromOther, source: { ...fromOther.source, sessions: [{ ref: other, stats: 'stats-o' }] } } });
    // the stored session's recording folder and database stand in a folder of their own: the correction never touches them
    const recordings = tmp();
    writeFileSync(join(recordings, 'session.pwrec.gz.decisions.json'), '[]\n');
    writeFileSync(join(recordings, 'pitwall.db'), 'not touched');
    const before = filesUnder(recordings);
    const profilesBefore = filesUnder(join(data, 'profiles'));

    const routing = routingOn(data, { markStale: (ref) => store.markStaleFrom(ref) });
    expect(routing.apply({ kind: 'profiles.association.correct', session: SESSION_A, role: human0, profile: 'driver:person:dr' })).toEqual({ ok: true });

    expect(readCorrection(data, SESSION_A)).toEqual({ session: SESSION_A, roles: [{ role: human0, profile: 'driver:person:dr', seat: SEAT, committedAt: NOW }] });
    expect(finalAssociation(START, [], readCorrection(data, SESSION_A))).toEqual({ ...START, humanDriver: ['driver:person:dr', null] });
    expect(filesUnder(recordings)).toEqual(before);
    // in the data dir only the correction file is new; the profile files change only by the stale flag
    const added = [...filesUnder(join(data, 'profiles')).keys()].filter((path) => !profilesBefore.has(path));
    expect(added).toEqual([`associations/${SESSION_A.sessionUid}_${SESSION_A.weekendId}.json`]);
    expect(store.resolved('driver:ai:0')[STOP.key]!.stale).toBe(true);
    expect(store.resolved('driver:ai:3')[STOP.key]!.stale).toBe(false);
  });

  it("correcting a role again replaces that role's entry; another role is added; a non-human role has no seat", () => {
    const data = tmp();
    let now = NOW;
    const routing = routingOn(data, { now: () => now });
    expect(routing.apply({ kind: 'profiles.association.correct', session: REF, role: human0, profile: 'driver:person:a' })).toEqual({ ok: true });
    now = '2026-11-23T11:00:00.000Z';
    expect(routing.apply({ kind: 'profiles.association.correct', session: REF, role: { kind: 'car', car: carId(1) }, profile: 'car:7' })).toEqual({ ok: true });
    expect(routing.apply({ kind: 'profiles.association.correct', session: REF, role: human0, profile: 'driver:person:b' })).toEqual({ ok: true });
    const roles = readCorrection(data, REF)?.roles ?? [];
    expect(roles).toHaveLength(2);
    expect(roles).toEqual(expect.arrayContaining([
      { role: human0, profile: 'driver:person:b', seat: SEAT, committedAt: '2026-11-23T11:00:00.000Z' },
      { role: { kind: 'car', car: 1 }, profile: 'car:7', seat: null, committedAt: '2026-11-23T11:00:00.000Z' },
    ]));
  });

  it('track null rejected: no file, nothing flagged', () => {
    const data = tmp();
    let flagged = 0;
    const routing = routingOn(data, { markStale: () => ++flagged });
    const answer = routing.apply({ kind: 'profiles.association.correct', session: REF, role: { kind: 'track' }, profile: null });
    expect(answer.ok).toBe(false);
    expect(readCorrection(data, REF)).toBeNull();
    expect(flagged).toBe(0);
  });

  it('a correction for a running session is rejected; for a stored, finished one it is written (C62c: after session; C73)', () => {
    const data = tmp();
    let flagged = 0;
    let running = true;
    let stored = true;
    const routing = routingOn(data, { markStale: () => ++flagged, running: (ref) => running && ref.sessionUid === REF.sessionUid, stored: (ref) => stored && ref.sessionUid === REF.sessionUid });
    const correct = () => routing.apply({ kind: 'profiles.association.correct', session: REF, role: human0, profile: 'driver:person:dr' });
    // stored (its log grows as it runs) and a feed runs it: rejected, never stored, nothing flagged
    const whileRunning = correct();
    expect(whileRunning.ok).toBe(false);
    if (!whileRunning.ok) expect(whileRunning.reason).toEqual(expect.any(String));
    expect(readCorrection(data, REF)).toBeNull();
    expect(existsSync(correctionPath(data, REF))).toBe(false);
    expect(flagged).toBe(0);
    // not stored, no feed runs it: rejected too
    running = false;
    stored = false;
    expect(correct().ok).toBe(false);
    expect(readCorrection(data, REF)).toBeNull();
    expect(flagged).toBe(0);
    // stored and finished: written, the values learned from it flagged
    stored = true;
    expect(correct()).toEqual({ ok: true });
    expect(readCorrection(data, REF)).toEqual({ session: REF, roles: [{ role: human0, profile: 'driver:person:dr', seat: SEAT, committedAt: NOW }] });
    expect(flagged).toBe(1);
  });

  it('markStaleFrom flags only values whose learned sessions name the session, once', () => {
    const data = tempDataDir();
    const store = stores.open(data);
    store.saveLearned('driver:ai:0', { [STOP.key]: learned(3300, 200) });
    expect(store.markStaleFrom({ sessionUid: 'none', weekendId: '0' })).toBe(0);
    expect(store.markStaleFrom(SESSION_A)).toBe(1);
    expect(store.markStaleFrom(SESSION_A)).toBe(0);
    expect(store.resolved('driver:ai:0')[STOP.key]!.stale).toBe(true);
  });

  it('a corrections folder in the data dir is no profile: the store opens beside it', () => {
    const data = tempDataDir();
    writeCorrection(data, { session: REF, roles: [{ role: human0, profile: null, seat: SEAT, committedAt: NOW }] });
    mkdirSync(join(data, 'profiles', 'associations'), { recursive: true });
    const store = stores.open(data);
    expect(store.list().some((p) => p.id.includes('associations'))).toBe(false);
  });
});

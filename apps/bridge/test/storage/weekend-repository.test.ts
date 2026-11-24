// The read side of storage (Task 27): the sessions of a weekend (the rows), and the one read API, a stored session's
// projection (C28, C34), computed from its stored log by the engine's projection module. A session whose log is not
// complete is never served (C61): `projectionOf` rebuilds it from its recording first, `weekendContext` skips it. The
// weekend context matches a car across sessions by its team and race number (C62).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { DecisionRecord, SessionBasis, SessionUid } from '@pitwall/domain';
import { createLogger } from '../../src/log.ts';
import { basisSidecarPath } from '../../src/pipeline/basis-sidecar.ts';
import { openDatabase, type SessionRow } from '../../src/storage/db.ts';
import { StorageWriter } from '../../src/storage/storage-writer.ts';
import { WeekendRepository } from '../../src/storage/weekend-repository.ts';
import {
  ASTON_14, FERRARI_16, MERCEDES_44, car, event, factRows, key, keyOf, lap, log, projected, session, slot, span, stint, stored, voidFact, type Log,
} from './records.ts';

/** A logger whose lines the test reads. */
function captured() {
  const lines: Array<Record<string, unknown>> = [];
  const logger = createLogger({ level: 'debug', destination: new Writable({ write(c, _e, cb) { lines.push(JSON.parse(String(c)) as Record<string, unknown>); cb(); } }) });
  return { logger, warnings: () => lines.filter((l) => l['level'] === 40) };
}

/** A recording file that exists (its content is never read here: the injected rebuild stands for the real one). */
const recording = (): string => {
  const path = join(mkdtempSync(join(tmpdir(), 'repo-')), 'session.pwrec.gz');
  writeFileSync(path, '');
  return path;
};

function storage() {
  const db = openDatabase(':memory:');
  const writer = new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion: 'unversioned' });
  /** Stores `row` with `l` as its log, complete unless told otherwise. */
  const put = (row: SessionRow, l: Log = log(), complete = true) => {
    writer.upsertSession(row);
    writer.writeLog(keyOf(row), l);
    if (complete) writer.complete(keyOf(row));
  };
  return { db, writer, put };
}

describe('WeekendRepository.sessionsOf', () => {
  it('returns the weekend\'s rows in start order, each with its cars by car id, its rules version and whether it is complete', () => {
    const { db, put } = storage();
    const q = session('2', { startedAt: '2026-10-27T21:00:00.000Z', playerCar: car(3), cars: [slot(3, FERRARI_16, 'Driver Three'), slot(0, MERCEDES_44)] });
    put(q, log(), false);
    put(session('1'));
    put(session('3', { weekendId: 'W2', startedAt: '2026-10-27T19:00:00.000Z' }));
    expect(new WeekendRepository(db).sessionsOf('W1')).toEqual([
      stored(session('1'), true),
      stored({ ...q, cars: [slot(0, MERCEDES_44), slot(3, FERRARI_16, 'Driver Three')] }, false),
    ]);
  });
});

describe('WeekendRepository.projectionOf: the one read API (C34)', () => {
  it('is the stored log\'s projection; a key nothing is stored under has none', async () => {
    const { db, put } = storage();
    const l = log({ laps: [lap(1, 1)], stints: [stint(1, 1)], spans: { 'weekend-phase': [span('weekend-phase', 'practice', { detail: { format: 'practice', segment: 1 } })] } });
    put(session('1'), l);
    const repo = new WeekendRepository(db);
    expect(await repo.projectionOf(key('1'))).toEqual(projected(l));
    expect(await repo.projectionOf(key('1', 'W1', car(0)))).toBeUndefined();
    expect(await repo.projectionOf(key('9'))).toBeUndefined();
  });

  it('a session stored without complete is rebuilt from its recording before it is read, once', async () => {
    const { db, writer, put } = storage();
    const row = session('1', { pwrecPath: recording() });
    put(row, log({ laps: [lap(1, 1)] }), false);                        // the bridge was killed before the session ended
    const full = log({ laps: [lap(1, 1), lap(1, 2)], events: [event(3)] });
    const rebuild = vi.fn(async (r: SessionRow) => { writer.replaceLog(r, full, 'unversioned'); });
    const repo = new WeekendRepository(db, { log: captured().logger, rebuild });
    expect(await repo.projectionOf(keyOf(row))).toEqual(projected(full));
    expect(rebuild).toHaveBeenCalledOnce();
    expect(rebuild.mock.calls[0]![0]).toMatchObject({ sessionUid: '1', weekendId: 'W1', playerCar: 1, pwrecPath: row.pwrecPath });
    expect(repo.sessionsOf('W1')).toEqual([stored(row, true)]);
    expect(await repo.projectionOf(keyOf(row))).toEqual(projected(full));
    expect(rebuild).toHaveBeenCalledOnce();
  });

  it('an incomplete session whose recording is missing is neither served nor deleted, with a warning (C24, C61)', async () => {
    const { db, put } = storage();
    const row = session('1', { pwrecPath: join(mkdtempSync(join(tmpdir(), 'repo-')), 'gone.pwrec.gz') });
    put(row, log({ laps: [lap(1, 1)] }), false);
    const before = factRows(db, keyOf(row));
    const rebuild = vi.fn(async () => {});
    const { logger, warnings } = captured();
    const repo = new WeekendRepository(db, { log: logger, rebuild });
    expect(await repo.projectionOf(keyOf(row))).toBeUndefined();
    expect(rebuild).not.toHaveBeenCalled();
    expect(warnings()).toEqual([expect.objectContaining({ sessionUid: '1', weekendId: 'W1' })]);
    expect(repo.sessionsOf('W1')).toEqual([stored(row, false)]);
    expect(factRows(db, keyOf(row))).toEqual(before);
  });
});

describe('WeekendRepository.weekendContext (C39, C62)', () => {
  // The player's car is FERRARI_16. Practice: player in slot 1. Qualifying: the same car in slot 3 (the slots differ).
  // A second feed of qualifying whose player is MERCEDES_44. The race (the current session) puts the player in slot 5.
  const practice = session('P', { startedAt: '2026-10-27T20:00:00.000Z' });
  const qualifying = session('Q', { startedAt: '2026-10-27T21:00:00.000Z', playerCar: car(3),
    cars: [slot(0, MERCEDES_44, 'Driver Zero'), slot(3, FERRARI_16, 'Driver Three'), slot(4, ASTON_14)] });
  const otherFeed = session('Q', { startedAt: '2026-10-27T21:00:00.000Z', playerCar: car(0), cars: qualifying.cars });
  const race = session('R', { startedAt: '2026-10-27T22:00:00.000Z', playerCar: car(5), cars: [slot(5, FERRARI_16)] });
  const later = session('L', { startedAt: '2026-10-27T23:00:00.000Z' });
  const elsewhere = session('X', { weekendId: 'W2', startedAt: '2026-10-27T19:00:00.000Z' });
  const practiceLog = log({ laps: [lap(1, 1), lap(0, 1)], spans: { 'weekend-phase': [span('weekend-phase', 'practice', { detail: { format: 'practice', segment: 1 } })] } });
  const qualifyingLog = log({ laps: [lap(3, 1)], spans: { 'weekend-phase': [span('weekend-phase', 'qualifying', { detail: { format: 'grandPrix', segment: 1 } })] } });

  function weekend(o: { qualifyingComplete?: boolean } = {}) {
    const { db, put } = storage();
    put(practice, practiceLog);
    // an incomplete session's recording exists, so it can be rebuilt
    put(o.qualifyingComplete === false ? { ...qualifying, pwrecPath: recording() } : qualifying, qualifyingLog, o.qualifyingComplete ?? true);
    put(otherFeed, log({ laps: [lap(0, 1)] }));
    put(race);
    put(later, log({ laps: [lap(1, 1)] }));
    put(elsewhere, log({ laps: [lap(1, 1)] }));
    return db;
  }
  /**
   * A session as the weekend context holds it: every slot's team and race number (C39, C62), not its driver name (SP4.1a
   * fx2: the name is stored with the row for the calibration panel only).
   */
  // contract change 8 (race model Plan 2 P1): each stored session also carries its start time and settings from the
  // row (these rows store none of the settings: each unknown, the race length 'unknown') and its association from the
  // slots: the track's, each slot's team's (by car id, a slot without a car none), each compound its laps and stints ran
  // (here C3, code 18), each AI driver's (these slots record no driver id: none); human frames none
  const associationOf = (row: SessionRow) => {
    const slots = Array.from({ length: Math.max(...row.cars.map((c) => c.carId)) + 1 }, (_, i) => row.cars.find((c) => c.carId === i));
    return {
      track: `track:${row.trackId}`,
      car: slots.map((c) => (c === undefined ? null : `car:${c.carKey.teamId}`)),
      tyre: { 18: 'tyre:18' },
      aiDriver: slots.map(() => null),
      humanDriver: slots.map(() => null),
    };
  };
  const notStored = expect.objectContaining({ known: false });
  const storedSession = (row: SessionRow, l: Log) => ({
    sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar,
    cars: [...row.cars].sort((a, b) => a.carId - b.carId).map(({ carId, carKey }) => ({ carId, carKey })), projection: projected(l),
    startedAt: row.startedAt,
    settings: { aiDifficulty: notStored, equalCars: notStored, totalLaps: notStored, raceLength: 'unknown' },
    association: associationOf(row),
  });

  it('matches cars by team and race number when the slots differ between sessions: the player\'s earlier sessions, oldest first', () => {
    const repo = new WeekendRepository(weekend());
    expect(repo.weekendContext('W1', FERRARI_16, keyOf(race))).toEqual({
      context: { basis: { practice: [{ sessionUid: 'P', weekendId: 'W1' }], qualifying: { sessionUid: 'Q', weekendId: 'W1' } }, player: FERRARI_16, sessions: [storedSession(practice, practiceLog), storedSession(qualifying, qualifyingLog)] },
      incomplete: [],
    });
  });
  it('an earlier session is the player\'s when its own player car had the player\'s key, whatever its slot', () => {
    const repo = new WeekendRepository(weekend());
    expect(repo.weekendContext('W1', MERCEDES_44, keyOf(race)).context.sessions.map((s) => [s.sessionUid, s.playerCar])).toEqual([['Q', 0]]);
    expect(repo.weekendContext('W1', ASTON_14, keyOf(race)).context.sessions).toEqual([]);
  });
  it('holds only sessions that started before the current one, of its own weekend', () => {
    const repo = new WeekendRepository(weekend());
    expect(repo.weekendContext('W1', FERRARI_16, keyOf(qualifying)).context.sessions.map((s) => s.sessionUid)).toEqual(['P']);
    expect(repo.weekendContext('W1', FERRARI_16, keyOf(practice)).context.sessions).toEqual([]);
  });
  it('skips a session whose log is not complete, warns and returns its key for a rebuild', () => {
    const { logger, warnings } = captured();
    const repo = new WeekendRepository(weekend({ qualifyingComplete: false }), { log: logger });
    const { context, incomplete } = repo.weekendContext('W1', FERRARI_16, keyOf(race));
    expect(context.sessions.map((s) => s.sessionUid)).toEqual(['P']);
    expect(incomplete).toEqual([keyOf(qualifying)]);
    expect(warnings()).toEqual([expect.objectContaining({ sessionUid: 'Q', weekendId: 'W1' })]);
  });
  it('the weekend phase of a stored session is its projection\'s weekend-phase span; no text copy exists', () => {
    const repo = new WeekendRepository(weekend());
    const [p] = repo.weekendContext('W1', FERRARI_16, keyOf(race)).context.sessions;
    expect(p!.projection.spans['weekend-phase']).toEqual(practiceLog.spans['weekend-phase']);
    expect(p).not.toHaveProperty('sessionType');
  });

  // The game reuses a session uid across weekends (C60's key holds the weekend): ported from the DriverKey tests at
  // 3364669 (Task 27 fix round 1, C82)
  it('a session\'s cars and projection come from its own weekend when the same uid also exists in another weekend', () => {
    const { db, put } = storage();
    const inW1 = session('1', { playerCar: car(0), cars: [slot(0, FERRARI_16)] });
    const inW2 = session('1', { weekendId: 'W2', playerCar: car(0), cars: [slot(0, MERCEDES_44), slot(1, FERRARI_16)] });
    const w1Log = log({ laps: [lap(0, 1)] });
    put(inW1, w1Log);
    put(inW2, log({ laps: [lap(0, 1, { lapTimeMs: 91_000 }), lap(1, 1)] }));
    const current = session('R', { startedAt: '2026-10-27T22:00:00.000Z', playerCar: car(0), cars: [slot(0, FERRARI_16)] });
    put(current);
    const repo = new WeekendRepository(db);
    expect(repo.weekendContext('W1', FERRARI_16, keyOf(current))).toEqual({
      context: { basis: { practice: [], qualifying: null }, player: FERRARI_16, sessions: [storedSession(inW1, w1Log)] },
      incomplete: [],
    });
    // MERCEDES_44 was the player car only of the W2 session
    expect(repo.weekendContext('W1', MERCEDES_44, keyOf(current)).context.sessions).toEqual([]);
  });

  it('`before`\'s start time comes from its own weekend, not from the same uid in another weekend', () => {
    const { db, put } = storage();
    put(session('P', { weekendId: 'W2', startedAt: '2026-10-27T20:00:00.000Z' }));
    const q = session('Q', { weekendId: 'W2', startedAt: '2026-10-27T21:00:00.000Z' });
    put(q);
    put(session('Q', { weekendId: 'W1', startedAt: '2026-10-20T19:00:00.000Z' }));   // the same uid, an earlier weekend
    expect(new WeekendRepository(db).weekendContext('W2', FERRARI_16, keyOf(q)).context.sessions.map((s) => s.sessionUid)).toEqual(['P']);
  });
});

// Task 28 (C61): the repository knows the current rules version (`rulesVersion`). A session stored under another one is
// stale and treated like an incomplete one wherever completeness is checked: never served, rebuilt first, skipped by the
// weekend context. An unchanged, complete session is served as it is.
describe('WeekendRepository: a stale rules version (C61)', () => {
  const OLD = 'old-rules';
  const NEW = 'new-rules';

  /** Storage whose rows are written under `OLD`: an earlier bridge stored them. */
  function staleStorage() {
    const db = openDatabase(':memory:');
    const old = new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion: OLD });
    const current = new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion: NEW });
    /** Stores `row` complete with `l` as its log, under `OLD` unless `version` says `NEW`. */
    const put = (row: SessionRow, l: Log = log(), version: typeof OLD | typeof NEW = OLD) => {
      const writer = version === OLD ? old : current;
      writer.upsertSession(row);
      writer.writeLog(keyOf(row), l);
      writer.complete(keyOf(row));
    };
    return { db, current, put };
  }

  it('a complete session of another rules version is rebuilt from its recording before it is read, once', async () => {
    const { db, current, put } = staleStorage();
    const row = session('1', { pwrecPath: recording() });
    put(row, log({ laps: [lap(1, 1)] }));
    const rebuiltLog = log({ laps: [lap(1, 1)], events: [event(3)] });
    const rebuild = vi.fn(async (r: SessionRow) => { current.replaceLog(r, rebuiltLog, NEW); });
    const repo = new WeekendRepository(db, { log: captured().logger, rebuild, rulesVersion: NEW });
    expect(await repo.projectionOf(keyOf(row))).toEqual(projected(rebuiltLog));
    expect(rebuild).toHaveBeenCalledOnce();
    expect(rebuild.mock.calls[0]![0]).toMatchObject({ sessionUid: '1', weekendId: 'W1', playerCar: 1, rulesVersion: OLD, complete: true });
    expect(repo.sessionsOf('W1')).toEqual([stored(row, true, NEW)]);
    expect(await repo.projectionOf(keyOf(row))).toEqual(projected(rebuiltLog));
    expect(rebuild).toHaveBeenCalledOnce();
  });

  it('an unchanged rules version rebuilds nothing: a complete session of the current version is served as stored', async () => {
    const { db, put } = staleStorage();
    const row = session('1', { pwrecPath: recording() });
    const l = log({ laps: [lap(1, 1)] });
    put(row, l, NEW);
    const before = factRows(db, keyOf(row));
    const rebuild = vi.fn(async () => {});
    const repo = new WeekendRepository(db, { rebuild, rulesVersion: NEW });
    expect(await repo.projectionOf(keyOf(row))).toEqual(projected(l));
    expect(rebuild).not.toHaveBeenCalled();
    expect(factRows(db, keyOf(row))).toEqual(before);
  });

  it('a stale session whose recording is missing is kept and not served, with a warning (C24)', async () => {
    const { db, put } = staleStorage();
    const row = session('1', { pwrecPath: join(mkdtempSync(join(tmpdir(), 'repo-')), 'gone.pwrec.gz') });
    put(row, log({ laps: [lap(1, 1)] }));
    const before = factRows(db, keyOf(row));
    const rebuild = vi.fn(async () => {});
    const { logger, warnings } = captured();
    const repo = new WeekendRepository(db, { log: logger, rebuild, rulesVersion: NEW });
    expect(await repo.projectionOf(keyOf(row))).toBeUndefined();
    expect(rebuild).not.toHaveBeenCalled();
    expect(warnings()).toEqual([expect.objectContaining({ sessionUid: '1', weekendId: 'W1' })]);
    expect(repo.sessionsOf('W1')).toEqual([stored(row, true, OLD)]);
    expect(factRows(db, keyOf(row))).toEqual(before);
  });

  it('a rebuild that no longer produces the session keeps the stored row and log, never serves it, and warns once (C24)', async () => {
    const { db, put } = staleStorage();
    const row = session('1', { pwrecPath: recording() });
    put(row, log({ laps: [lap(1, 1)] }));
    const before = factRows(db, keyOf(row));
    // the recording now yields no such session: the rebuild writes nothing under its key
    const rebuild = vi.fn(async () => {});
    const { logger, warnings } = captured();
    const repo = new WeekendRepository(db, { log: logger, rebuild, rulesVersion: NEW });
    expect(await repo.projectionOf(keyOf(row))).toBeUndefined();
    expect(await repo.projectionOf(keyOf(row))).toBeUndefined();
    expect(warnings()).toEqual([expect.objectContaining({ sessionUid: '1', weekendId: 'W1' })]);
    expect(repo.sessionsOf('W1')).toEqual([stored(row, true, OLD)]);
    expect(factRows(db, keyOf(row))).toEqual(before);
  });

  it('weekendContext skips a session of another rules version, warns and returns its key for a rebuild', () => {
    const { db, put } = staleStorage();
    const practice = session('P', { startedAt: '2026-10-27T20:00:00.000Z' });
    const qualifying = session('Q', { startedAt: '2026-10-27T21:00:00.000Z' });
    const race = session('R', { startedAt: '2026-10-27T22:00:00.000Z' });
    put(practice, log({ laps: [lap(1, 1)] }), NEW);
    put(qualifying, log({ laps: [lap(1, 1)] }));
    put(race, log(), NEW);
    const { logger, warnings } = captured();
    const repo = new WeekendRepository(db, { log: logger, rulesVersion: NEW });
    const { context, incomplete } = repo.weekendContext('W1', FERRARI_16, keyOf(race));
    expect(context.sessions.map((s) => s.sessionUid)).toEqual(['P']);
    expect(incomplete).toEqual([keyOf(qualifying)]);
    expect(warnings()).toEqual([expect.objectContaining({ sessionUid: 'Q', weekendId: 'W1' })]);
  });
});

// SP4.1a Task 5 (C34, C61, C62a): the calibration store reads the stored sessions of one track. Only complete sessions
// are offered; one of another rules version is offered as stale, without its projection (it is never served, C61).
describe('WeekendRepository.sessionsOnTrack', () => {
  it('returns the complete sessions on the track in start order with their weekend phase; another rules version is stale and has no projection', () => {
    const db = openDatabase(':memory:');
    const writer = (rulesVersion: string) => new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion });
    const current = writer('current'), old = writer('old');
    const put = (w: StorageWriter, row: SessionRow, l: Log, complete = true) => {
      w.upsertSession(row);
      w.writeLog(keyOf(row), l);
      if (complete) w.complete(keyOf(row));
    };
    const race = { 'weekend-phase': [span('weekend-phase', 'race', { detail: { format: 'grandPrix' } })] };
    const later = session('2', { startedAt: '2026-10-27T21:00:00.000Z' });
    const earlier = session('1', { startedAt: '2026-10-27T20:00:00.000Z' });
    put(current, later, log({ stints: [stint(1, 1)], laps: [lap(1, 1)], spans: race }));
    put(old, earlier, log({ stints: [stint(1, 1)], spans: race }));
    put(current, session('3', { startedAt: '2026-10-27T22:00:00.000Z' }), log({ spans: race }), false);
    put(current, session('4', { weekendId: 'W2', trackId: 27 }), log({ spans: race }));

    const sessions = new WeekendRepository(db, { rulesVersion: 'current' }).sessionsOnTrack(26);
    expect(sessions.map((s) => [s.sessionUid, s.stale])).toEqual([['1', true], ['2', false]]);
    const fresh = sessions[1];
    expect(fresh?.stale === false ? fresh.phase : undefined).toEqual({ kind: 'race', format: 'grandPrix' });
    expect(sessions[0]?.projection).toBeUndefined();
    expect(sessions[1]?.projection?.stints).toEqual([stint(1, 1)]);
    expect(sessions[1]?.projection?.laps).toEqual([lap(1, 1)]);
    expect(sessions[1]).toMatchObject({ weekendId: 'W1', playerCar: car(1), trackId: 26, startedAt: '2026-10-27T21:00:00.000Z', cars: later.cars });
  });

  it('a stale session\'s phase is not read from its log', () => {
    const db = openDatabase(':memory:');
    const old = new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion: 'old' });
    const row = session('1');
    old.upsertSession(row);
    old.writeLog(keyOf(row), log({ stints: [stint(1, 1)], spans: { 'weekend-phase': [span('weekend-phase', 'race', { detail: { format: 'grandPrix' } })] } }));
    old.complete(keyOf(row));

    const [stale, ...rest] = new WeekendRepository(db, { rulesVersion: 'current' }).sessionsOnTrack(26);
    expect(rest).toEqual([]);
    expect(stale).toMatchObject({ sessionUid: '1', stale: true, projection: undefined });
    // The stale log is never served (C61): not as a projection, and not as the weekend phase read from it.
    expect(stale !== undefined && 'phase' in stale).toBe(false);
  });
});

// SP4.1a f34 (F3, C43, C60): the session row carries the teammate the engine placed (`teammateCar`, `null` without one),
// stored with the row like its player car, so the calibration store takes our cars from the row, never by its own rule.
describe('the stored teammate', () => {
  it('a row\'s teammate is stored with it and read back by sessionsOf and sessionsOnTrack; none is null', () => {
    const { db, put } = storage();
    const cars = [slot(0, MERCEDES_44), slot(1, FERRARI_16), slot(2, FERRARI_16)];
    put(session('1', { cars, teammateCar: car(2) }));
    put(session('2', { startedAt: '2026-10-27T21:00:00.000Z', cars, teammateCar: null }));
    const repo = new WeekendRepository(db);
    expect(repo.sessionsOf('W1').map((s) => [s.sessionUid, s.teammateCar])).toEqual([['1', 2], ['2', null]]);
    expect(repo.sessionsOnTrack(26).map((s) => [s.sessionUid, s.teammateCar])).toEqual([['1', 2], ['2', null]]);
  });

  it('a newer row of the session replaces its teammate (the newest wins); a rebuild writes the rebuilt one', () => {
    const { db, writer } = storage();
    const row = session('1', { teammateCar: null });
    writer.upsertSession(row);
    writer.upsertSession({ ...row, teammateCar: car(0) });
    const repo = new WeekendRepository(db);
    expect(repo.sessionsOf('W1')[0]?.teammateCar).toBe(0);
    writer.replaceLog({ ...row, teammateCar: null }, log(), 'unversioned');
    expect(repo.sessionsOf('W1')[0]?.teammateCar).toBeNull();
  });
});

// SP4.1a fx2 (C3, C54, C62a): the calibration panel draws, per source row, its car's driver name (CAR), and without a
// running session the track of the newest stored session.
describe('the stored driver names and the newest track', () => {
  it('sessionsOnTrack carries each slot\'s stored driver name; a slot without one is unknown', () => {
    const { db, put } = storage();
    put(session('1', { cars: [slot(0, MERCEDES_44, 'Driver Zero'), slot(1, FERRARI_16)] }));
    expect(new WeekendRepository(db).sessionsOnTrack(26)[0]?.cars).toEqual([
      { carId: car(0), carKey: MERCEDES_44, driver: { known: true, value: 'Driver Zero', at: 0 }, driverId: null },
      { carId: car(1), carKey: FERRARI_16, driver: { known: false, reason: 'notReceived' }, driverId: null },
    ]);
  });

  it('newestTrackId is the track of the newest stored session by start, of any weekend; null when none is stored', () => {
    const { db, put } = storage();
    const repo = new WeekendRepository(db);
    expect(repo.newestTrackId()).toBeNull();
    put(session('1', { trackId: 26, startedAt: '2026-10-27T20:00:00.000Z' }));
    put(session('2', { weekendId: 'W2', trackId: 27, startedAt: '2026-10-29T20:00:00.000Z' }));
    put(session('3', { weekendId: 'W3', trackId: 28, startedAt: '2026-10-28T20:00:00.000Z' }));
    expect(repo.newestTrackId()).toBe(27);
    put(session('4', { weekendId: 'W1', trackId: 26, startedAt: '2026-10-30T20:00:00.000Z' }));
    expect(repo.newestTrackId()).toBe(26);
  });
});

// Race model F2 (C27a, C28, C62, C62c): a session's final basis (what learning and the next start read) is its newest
// basis-chosen decision, else the basis it started on, else its own weekend's earlier sessions. `finalBasisInputs` gives
// the first two as storage holds them: the row's start basis (from its recording's basis sidecar; `null` without one) and
// the `basisChosen` decisions of the session's projection, in order, every other decision kind left out. Read from the
// projection, never the log (C28): a decision a flashback voided never happened (C27a) and is not among them.
describe('WeekendRepository.finalBasisInputs (F2, C28, C62)', () => {
  const ref = (uid: string) => ({ sessionUid: uid as SessionUid, weekendId: 'W1' });
  const START: SessionBasis = { practice: [ref('p1')], qualifying: null };
  const chosen = (basis: SessionBasis, frame: number): DecisionRecord => ({ kind: 'basisChosen', basis, frame });
  /** A recording path in a fresh temporary directory (C84) with `start` as its basis sidecar's start. */
  const recordingWithBasis = (start: SessionBasis): string => {
    const path = recording();
    writeFileSync(basisSidecarPath(path), JSON.stringify({ start, preselected: { practice: [ref('p1'), ref('p2')], qualifying: ref('q1') } }));
    return path;
  };

  it('the row\'s start basis and the projection\'s basisChosen decisions in order; every other kind and a voided one left out', () => {
    const { db, put } = storage();
    const first = chosen({ practice: [ref('p1'), ref('p2')], qualifying: null }, 3);
    const undone = chosen({ practice: [], qualifying: ref('q1') }, 8);
    const after = chosen({ practice: [ref('p2')], qualifying: ref('q1') }, 12);
    const decisions: DecisionRecord[] = [
      first,
      { kind: 'planCleared', carId: car(1), frame: 4 },
      undone,
      { kind: 'snapshotChosen', snapshot: 'fingerprint-1', frame: 10 },
      after,
    ];
    // a flashback to frame 6 voided position 2 (`undone`); the frames replayed after it appended the rest again
    const row = session('1', { pwrecPath: recordingWithBasis(START) });
    put(row, log({ decisions, voids: [voidFact({ decisions: [2, 3] }, 6)] }));
    const inputs = new WeekendRepository(db).finalBasisInputs(keyOf(row));
    expect(inputs.startBasis).toEqual(START);
    expect(inputs.decisions).toEqual([first, after]);
  });

  it('a session whose recording has no basis sidecar and that holds no basisChosen decision: start basis null, no decisions', () => {
    const { db, put } = storage();
    put(session('1'), log({ decisions: [{ kind: 'planCleared', carId: car(1), frame: 4 }] }));
    expect(new WeekendRepository(db).finalBasisInputs(key('1'))).toEqual({ startBasis: null, decisions: [] });
  });

  it('each feed\'s stored session is its own: the inputs are read under the key asked for (C1a)', () => {
    const { db, put } = storage();
    const mine = chosen({ practice: [ref('p1')], qualifying: ref('q1') }, 5);
    put(session('1', { playerCar: car(1), pwrecPath: recordingWithBasis(START) }), log({ decisions: [mine] }));
    put(session('1', { playerCar: car(0), cars: [slot(0, MERCEDES_44), slot(1, FERRARI_16)] }), log());
    expect(new WeekendRepository(db).finalBasisInputs(key('1', 'W1', car(1)))).toEqual({ startBasis: START, decisions: [mine] });
    expect(new WeekendRepository(db).finalBasisInputs(key('1', 'W1', car(0)))).toEqual({ startBasis: null, decisions: [] });
  });
});

import Database from 'better-sqlite3';
import { mkdtempSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BasisSidecar, SessionUid } from '@pitwall/domain';
import { basisSidecarPath } from '../../src/pipeline/basis-sidecar.ts';
import { createRebuildService } from '../../src/storage/rebuild-service.ts';
import type { RebuildService } from '../../src/storage/rebuild-service-types.ts';
import { SCHEMA_VERSION, SchemaVersionError, openDatabase, type SessionKey } from '../../src/storage/db.ts';
import { WeekendRepository } from '../../src/storage/weekend-repository.ts';
import { factsWithRowids, NEW, newPlace, silent, storeSegment } from './rebuild-fixtures.ts';
const file = () => join(mkdtempSync(join(tmpdir(), 'db-')), 'pitwall.db');
/** Schema 4's tables of the weekends and the session rows: a row without the teammate. */
const SCHEMA_4_SESSIONS = `CREATE TABLE weekends (weekend_id TEXT PRIMARY KEY, season_id TEXT NOT NULL, track_id INTEGER NOT NULL) STRICT;
CREATE TABLE sessions (
  session_uid TEXT NOT NULL, weekend_id TEXT NOT NULL REFERENCES weekends(weekend_id), player_car INTEGER NOT NULL,
  track_id INTEGER NOT NULL, started_at TEXT NOT NULL, pwrec_path TEXT, settings TEXT NOT NULL,
  rules_version TEXT NOT NULL, complete INTEGER NOT NULL, PRIMARY KEY (session_uid, weekend_id, player_car)) STRICT;`;

describe('openDatabase', () => {
  // Task 27 (C24, C60, C1a): each session's log in generic tables, keyed per feed by the player car. SP4.1a f34 (C43,
  // C60): schema 5 stores the teammate the engine placed with the session row, so a schema-4 database is outdated.
  // SP4.1a fx2 (C60, C62): schema 6 stores each slot's driver name with its cars row, so a schema-5 database is outdated.
  // SP4.3e R9 (C61, C62): schema 7 stores each session's weekend-phase kind with its row; a schema-6 database is migrated
  // in place (`session-kind.test.ts`), never refused.
  // Race model F2 (C61, C62, C62c): schema 8 stores each slot's game driver id (`cars.driver_id`) and each session's start
  // basis (`sessions.start_basis`); a schema-7 database is migrated in place (below), never refused.
  it('creates schema 8: weekends, sessions, cars and facts, with foreign keys on', () => {
    const db = openDatabase(':memory:');
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all())
      .toEqual(['cars', 'facts', 'sessions', 'weekends']);
    expect(SCHEMA_VERSION).toBe(8);
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });
  it('keys a session by uid, weekend and the feed\'s player car; its cars and facts by that key', () => {
    const db = openDatabase(':memory:');
    const key = (table: string) => db.prepare(`SELECT name FROM pragma_table_info('${table}') WHERE pk > 0 ORDER BY pk`).pluck().all();
    expect(key('weekends')).toEqual(['weekend_id']);
    expect(key('sessions')).toEqual(['session_uid', 'weekend_id', 'player_car']);
    expect(key('cars')).toEqual(['session_uid', 'weekend_id', 'player_car', 'car_id']);
    expect(key('facts')).toEqual(['session_uid', 'weekend_id', 'player_car', 'list', 'seq']);
  });
  it('the session row holds the recording\'s values, the player car, the teammate the engine placed, the rules version, complete, its weekend-phase kind and its start basis; a car row its driver name and driver id', () => {
    const db = openDatabase(':memory:');
    const columns = (table: string) => db.prepare(`SELECT name FROM pragma_table_info('${table}') ORDER BY cid`).pluck().all();
    // `kind`, then `start_basis` last; `driver_id` last of the cars: a new database has the columns a migrated schema-6
    // or schema-7 one has, in the same order
    expect(columns('sessions')).toEqual(['session_uid', 'weekend_id', 'player_car', 'teammate_car', 'track_id', 'started_at', 'pwrec_path', 'settings', 'rules_version', 'complete', 'kind', 'start_basis']);
    expect(columns('cars')).toEqual(['session_uid', 'weekend_id', 'player_car', 'car_id', 'team_id', 'race_number', 'name', 'driver_id']);
    expect(columns('facts')).toEqual(['session_uid', 'weekend_id', 'player_car', 'list', 'seq', 'car_id', 'record']);
    expect(columns('weekends')).toEqual(['weekend_id', 'season_id', 'track_id']);
  });
  it('indexes the cars by team and race number (C62)', () => {
    const db = openDatabase(':memory:');
    expect(db.prepare("SELECT name FROM pragma_index_info('cars_by_key') ORDER BY seqno").pluck().all()).toEqual(['team_id', 'race_number']);
  });
  it('reopens an existing database', () => {
    const path = file();
    openDatabase(path).close();
    expect(() => openDatabase(path).close()).not.toThrow();
  });
  it.each([[9, ''], [0, 'CREATE TABLE foreign_table (x INTEGER)']])('throws SchemaVersionError for version %i', (version, ddl) => {
    const path = file();
    const raw = new Database(path);
    if (ddl) raw.exec(ddl);
    raw.pragma(`user_version = ${version}`);
    raw.close();
    expect(() => openDatabase(path)).toThrow(SchemaVersionError);
    try { openDatabase(path); } catch (e) { expect(e).toMatchObject({ found: version, expected: SCHEMA_VERSION }); }
  });
  it.each([2, 3])('refuses a schema-%i database (the per-list tables) with SchemaVersionError, so `live` rebuilds it', (version) => {
    const path = file();
    const raw = new Database(path);
    raw.exec('CREATE TABLE sessions (session_uid TEXT, weekend_id TEXT, PRIMARY KEY (session_uid, weekend_id)); CREATE TABLE laps (x INTEGER)');
    raw.pragma(`user_version = ${version}`);
    raw.close();
    expect(() => openDatabase(path)).toThrow(expect.objectContaining({ name: 'SchemaVersionError', found: version, expected: SCHEMA_VERSION }));
  });
  it('the teammate column is nullable: a session the engine placed no teammate in stores none', () => {
    const db = openDatabase(':memory:');
    expect(db.prepare("SELECT \"notnull\" FROM pragma_table_info('sessions') WHERE name = 'teammate_car'").pluck().get()).toBe(0);
  });
  it('the driver name column is nullable text: a slot the game names no driver for stores none', () => {
    const db = openDatabase(':memory:');
    expect(db.prepare("SELECT type, \"notnull\" FROM pragma_table_info('cars') WHERE name = 'name'").get()).toEqual({ type: 'TEXT', notnull: 0 });
  });
  it('refuses a schema-5 database (car rows without the driver name) with SchemaVersionError, so `live` rebuilds it', () => {
    const path = file();
    const raw = new Database(path);
    raw.exec(`${SCHEMA_4_SESSIONS}
CREATE TABLE cars (session_uid TEXT NOT NULL, weekend_id TEXT NOT NULL, player_car INTEGER NOT NULL, car_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL, race_number INTEGER NOT NULL, PRIMARY KEY (session_uid, weekend_id, player_car, car_id)) STRICT;`);
    raw.pragma('user_version = 5');
    raw.close();
    expect(() => openDatabase(path)).toThrow(expect.objectContaining({ name: 'SchemaVersionError', found: 5, expected: SCHEMA_VERSION }));
  });
  it('refuses a schema-4 database (session rows without the teammate) with SchemaVersionError, so `live` rebuilds it', () => {
    const path = file();
    const raw = new Database(path);
    raw.exec(SCHEMA_4_SESSIONS);
    raw.pragma('user_version = 4');
    raw.close();
    expect(() => openDatabase(path)).toThrow(expect.objectContaining({ name: 'SchemaVersionError', found: 4, expected: SCHEMA_VERSION }));
  });
  it('refuses a version-1 database (sessions keyed by uid alone) with SchemaVersionError', () => {
    const path = file();
    const raw = new Database(path);
    raw.exec('CREATE TABLE sessions (session_uid TEXT PRIMARY KEY, weekend_id TEXT NOT NULL)');
    raw.pragma('user_version = 1');
    raw.close();
    expect(() => openDatabase(path)).toThrow(expect.objectContaining({ name: 'SchemaVersionError', found: 1, expected: SCHEMA_VERSION }));
  });
});

// Race model F2, supervisor ruling (C24, C59, C60, C61): a schema-7 database is migrated in place like the schema-6 one
// (`session-kind.test.ts`): `cars.driver_id` and `sessions.start_basis` are added, NULL for every existing row, and every
// migrated session is marked stale, so the rebuild service rebuilds each from its recording when it is first used, which
// refills both columns. Nothing is rebuilt when the database opens (C61: "nothing at bridge start"). The stale marker is
// the session's rules version (a value no rules version equals), as a changed rules version makes a session stale; the
// session stays complete, so it is never taken for a live session to continue (C59).
//
// The stored session is the committed segment race-zandvoort-lap10 (fixtures/index.json: 5 s of a 20-car race), stored by
// this bridge under its rules version and then taken back to schema 7 as an earlier bridge left it (its two new columns
// dropped); a basis sidecar is written next to its recording, as a live session that started on a basis writes one.
describe('schema 7 → 8: each slot\'s driver id and the session\'s start basis, migrated in place (F2, C24, C61)', { timeout: 120_000 }, () => {
  const SEGMENT = 'race-zandvoort-lap10.pwrec.gz';
  const services: RebuildService[] = [];
  afterEach(async () => {
    for (const service of services.splice(0)) await service.close();
  });

  /** The basis the sidecar names: sessions this data dir never stored (a basis names sessions, never carries them, C76). */
  const START: BasisSidecar['start'] = { practice: [{ sessionUid: '901' as SessionUid, weekendId: '77' }], qualifying: { sessionUid: '902' as SessionUid, weekendId: '77' } };
  const PRESELECTED: BasisSidecar['preselected'] = { practice: [{ sessionUid: '901' as SessionUid, weekendId: '77' }, { sessionUid: '903' as SessionUid, weekendId: '77' }], qualifying: { sessionUid: '902' as SessionUid, weekendId: '77' } };

  /** Drops `column` of `table` when the database has it: schema 7 as an earlier bridge created it. */
  const dropIfPresent = (raw: Database.Database, table: string, column: string) => {
    const has = raw.prepare(`SELECT count(*) FROM pragma_table_info('${table}') WHERE name = ?`).pluck().get(column) !== 0;
    if (has) raw.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
  };

  /** A schema-7 database holding the segment's session, complete and current under `NEW`, with a basis sidecar beside its recording. */
  async function schema7Database(): Promise<{ place: ReturnType<typeof newPlace>; key: SessionKey; facts: unknown[] }> {
    const place = newPlace();
    const { key, file: recording } = await storeSegment(place, SEGMENT, NEW);
    place.db.close();
    const raw = new Database(place.dirs.dbPath);
    dropIfPresent(raw, 'cars', 'driver_id');
    dropIfPresent(raw, 'sessions', 'start_basis');
    raw.pragma('user_version = 7');
    const facts = raw.prepare('SELECT rowid, * FROM facts ORDER BY rowid').all();
    raw.close();
    writeFileSync(basisSidecarPath(recording), JSON.stringify({ start: START, preselected: PRESELECTED } satisfies BasisSidecar));
    return { place, key, facts };
  }

  it('a schema 7 database is migrated and its sessions rebuild on first use, not at start', async () => {
    const { place, key, facts } = await schema7Database();
    const raw = new Database(place.dirs.dbPath, { readonly: true });
    const sessionsBefore = raw.prepare('SELECT rowid, * FROM sessions ORDER BY rowid').all() as Array<Record<string, unknown>>;
    const carsBefore = raw.prepare('SELECT rowid, * FROM cars ORDER BY rowid').all();
    raw.close();

    const db = openDatabase(place.dirs.dbPath);
    expect(db.pragma('user_version', { simple: true })).toBe(8);
    // the two new columns, NULL for every existing row
    expect(db.prepare('SELECT DISTINCT driver_id FROM cars').pluck().all()).toEqual([null]);
    expect(db.prepare('SELECT DISTINCT start_basis FROM sessions').pluck().all()).toEqual([null]);
    // every stored session, car and fact kept (C24): same rows, same rowids, the old columns' values unchanged but the
    // rules version, which marks the session stale
    expect(db.prepare('SELECT rowid, * FROM facts ORDER BY rowid').all()).toEqual(facts);
    expect((db.prepare('SELECT rowid, * FROM cars ORDER BY rowid').all() as Array<Record<string, unknown>>).map(({ driver_id: _d, ...rest }) => rest)).toEqual(carsBefore);
    const sessionsAfter = db.prepare('SELECT rowid, * FROM sessions ORDER BY rowid').all() as Array<Record<string, unknown>>;
    const withoutVersion = ({ rules_version: _v, start_basis: _b, ...rest }: Record<string, unknown>) => rest;
    expect(sessionsAfter.map(withoutVersion)).toEqual(sessionsBefore.map(withoutVersion));
    expect(sessionsAfter.map((s) => s['rules_version'])).not.toContain(NEW);

    // stale under this bridge's rules version, still complete: listed stale, never taken for a live session to continue (C59)
    const service = createRebuildService({ db, dataDir: place.dirs, rulesVersion: NEW, log: silent });
    services.push(service);
    let rebuilds = 0;
    const repo = new WeekendRepository(db, {
      rulesVersion: NEW,
      rebuild: async (row) => {
        rebuilds += 1;
        await service.ensureCurrent([{ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar }]);
      },
    });
    expect(repo.sessionOf(key)).toMatchObject({ complete: true, startBasis: null });
    expect(repo.sessionOf(key)?.rulesVersion).not.toBe(NEW);
    expect(repo.staleSessionsOf(key.weekendId).map((s) => s.sessionUid)).toEqual([key.sessionUid]);
    expect(repo.incompleteSessions()).toEqual([]);
    // nothing rebuilt at open, nor by a read of the rows (C61): the stored log as it was, row for row
    expect(rebuilds).toBe(0);
    expect(factsWithRowids(db, key)).toEqual(facts);

    // first use: the session is rebuilt from its recording, then served; the rebuild refills both columns
    const projection = await repo.projectionOf(key);
    expect(rebuilds).toBe(1);
    expect(projection).toBeDefined();
    const rebuilt = repo.sessionOf(key);
    expect(rebuilt).toMatchObject({ rulesVersion: NEW, complete: true, startBasis: START });
    // the race's AI slots carry the game's driver id; 255 (no driver id) is stored as none, never as 255
    expect(rebuilt?.cars.some((c) => c.driverId !== null)).toBe(true);
    for (const c of rebuilt?.cars ?? []) expect(c.driverId === null || (Number.isInteger(c.driverId) && c.driverId >= 0 && c.driverId < 255)).toBe(true);
    // the raw column agrees: no 255 stored
    expect(db.prepare('SELECT count(*) FROM cars WHERE driver_id = 255').pluck().get()).toBe(0);
    db.close();
  });

  it('a migrated database reopens as version 8 without a second migration: its sessions stay stale until rebuilt, nothing rebuilt', async () => {
    const { place, key, facts } = await schema7Database();
    openDatabase(place.dirs.dbPath).close();
    const db = openDatabase(place.dirs.dbPath);
    expect(db.pragma('user_version', { simple: true })).toBe(8);
    expect(db.prepare("SELECT count(*) FROM pragma_table_info('cars') WHERE name = 'driver_id'").pluck().get()).toBe(1);
    expect(db.prepare("SELECT count(*) FROM pragma_table_info('sessions') WHERE name = 'start_basis'").pluck().get()).toBe(1);
    const repo = new WeekendRepository(db, { rulesVersion: NEW });
    expect(repo.staleSessionsOf(key.weekendId).map((s) => s.sessionUid)).toEqual([key.sessionUid]);
    expect(factsWithRowids(db, key)).toEqual(facts);
    db.close();
  });
});

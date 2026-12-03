import Database from 'better-sqlite3';
import type { CarId, CarKey, Known, SessionBasis, SessionUid, WeekendPhaseKind } from '@pitwall/domain';
import { projectionOfLog } from '@pitwall/engine/log';
import { logOfRows, type StoredFact } from './log-rows.ts';
import { SchemaVersionError } from './schema-version-error.ts';

export { SchemaVersionError };

export type Db = Database.Database;

export const SCHEMA_VERSION = 8;

/** A session's weekend-phase kind as its row stores it: the weekend-phase span's kind; `none` while pending or without one. */
export type StoredSessionKind = WeekendPhaseKind | 'none';

/** Every per-session table refers to its session by the three key columns (C1a, C60). */
const SESSION_REF = `session_uid TEXT NOT NULL, weekend_id TEXT NOT NULL, player_car INTEGER NOT NULL`;
const SESSION_FK = `FOREIGN KEY (session_uid, weekend_id, player_car) REFERENCES sessions(session_uid, weekend_id, player_car)`;

/**
 * Storage is a rebuildable cache of the logs (C60): each session's log as it is, in generic tables. `facts.list` is a
 * log list (`laps` … `clock`), `voids` or `spans:<machine>`, so a new sub-machine adds rows, not tables.
 */
const DDL = `
CREATE TABLE weekends (weekend_id TEXT PRIMARY KEY, season_id TEXT NOT NULL, track_id INTEGER NOT NULL) STRICT;
/*
 * Keyed by session uid, weekend id and the feed's player car: the game reuses a session uid across online weekends, and
 * two feeds of one session are stored side by side (C1a). The row holds only values from the recording, the player
 * car, the teammate the engine placed (the newest live.teammateCar of the session's run, NULL without one), the rules
 * version of its log, whether that log is complete, its weekend-phase kind and the basis it started on (start_basis:
 * JSON SessionBasis, the start of its recording's basis sidecar; NULL without one) (C32, C43, C61, C62). The kind,
 * then the start basis, are last, where schema 6's and schema 7's in-place migrations add them.
 */
CREATE TABLE sessions (
  session_uid TEXT NOT NULL, weekend_id TEXT NOT NULL REFERENCES weekends(weekend_id), player_car INTEGER NOT NULL,
  teammate_car INTEGER, track_id INTEGER NOT NULL, started_at TEXT NOT NULL, pwrec_path TEXT, settings TEXT NOT NULL /* JSON */,
  rules_version TEXT NOT NULL, complete INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'none', start_basis TEXT /* JSON */,
  PRIMARY KEY (session_uid, weekend_id, player_car)) STRICT;
CREATE INDEX sessions_by_weekend ON sessions (weekend_id, started_at);
/*
 * Every slot's team and race number (C62), its driver name (shown only, never part of the key; NULL when the game
 * names none) and the game's driver id (C62c; NULL where the game sends 255: none, a human), as the session's
 * Participants last named them. The driver id is last, where schema 7's in-place migration adds it.
 */
CREATE TABLE cars (
  ${SESSION_REF}, car_id INTEGER NOT NULL, team_id INTEGER NOT NULL, race_number INTEGER NOT NULL, name TEXT, driver_id INTEGER,
  PRIMARY KEY (session_uid, weekend_id, player_car, car_id), ${SESSION_FK}) STRICT;
CREATE INDEX cars_by_key ON cars (team_id, race_number);
/* The log (C21, C24): one row per fact, by its list and its position in it; append-only. */
CREATE TABLE facts (
  ${SESSION_REF}, list TEXT NOT NULL, seq INTEGER NOT NULL /* position in the log list */, car_id INTEGER,
  record TEXT NOT NULL /* JSON */, PRIMARY KEY (session_uid, weekend_id, player_car, list, seq), ${SESSION_FK}) STRICT;
`;

/** A stored session (C1a, C60): the game reuses session uids across weekends, and a session has one log per feed. */
export type SessionKey = { sessionUid: SessionUid; weekendId: string; playerCar: CarId };

export type SessionRow = {
  sessionUid: SessionUid;
  /** Decimal `weekendLinkIdentifier`. */
  weekendId: string;
  /** Decimal `seasonLinkIdentifier`. */
  seasonId: string;
  /** The feed's player car: the player car index of the session's first frame. */
  playerCar: CarId;
  /** The teammate the engine placed: the newest `live.teammateCar` of the session's run; `null` when it placed none. */
  teammateCar: CarId | null;
  trackId: number;
  /** ISO 8601. */
  startedAt: string;
  pwrecPath: string | null;
  /** The game settings as the engine reads them (`GameSettings`). */
  settings: Record<string, string | number | boolean>;
  /**
   * Every slot's team and race number (C62) and its driver name as the Participants last named it (shown only, never
   * part of the key; `notReceived` when the game names none), ordered by car id when read.
   */
  cars: ReadonlyArray<StoredCar>;
  /**
   * The session's weekend-phase kind (C14, C62): its weekend-phase span's kind once the weekend phase is decided, `none`
   * before (pending) or without one. Row metadata, so a stale session's kind is known without reading its log (C61).
   */
  kind: StoredSessionKind;
};

/**
 * One slot of a stored session (C62): its team and race number, its driver name (shown only; `notReceived` when the game
 * names none) and the game's driver id (`null` where the game sends 255: no driver id, a human).
 */
export type StoredCar = { carId: CarId; carKey: CarKey; driver: Known<string>; driverId: number | null };

/**
 * A row as storage returns it: with the rules version of its log, whether that log is complete (C61) and the basis the
 * session started on, as its recording's basis sidecar names it (`start`, C62); `null` without a basis sidecar.
 */
export type StoredSessionRow = SessionRow & { rulesVersion: string; complete: boolean; startBasis: SessionBasis | null };

/**
 * Schema 6 → 7 in place (C24, C60: every stored session kept): the session row gains its kind, backfilled from the
 * session's projection (C28, C34: a fact a void covers is never read): its first visible weekend-phase span's kind,
 * `none` without one. Runs inside the migration's transaction.
 */
function migrate6To7(db: Db): void {
  db.exec(`ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'none'`);
  const sessions = db.prepare('SELECT session_uid AS sessionUid, weekend_id AS weekendId, player_car AS playerCar FROM sessions').all() as SessionKey[];
  const facts = db.prepare(`SELECT list, record FROM facts WHERE ${OF_KEY} ORDER BY list, seq`);
  const setKind = db.prepare(`UPDATE sessions SET kind = @kind WHERE ${OF_KEY}`);
  for (const key of sessions) {
    const projection = projectionOfLog(logOfRows(facts.all(key) as StoredFact[]));
    const kind: StoredSessionKind = projection.spans['weekend-phase']?.[0]?.kind as StoredSessionKind | undefined ?? 'none';
    setKind.run({ ...key, kind });
  }
}

/**
 * The rules version schema 7 → 8 marks every migrated session with: no computed rules version equals it, so each
 * session is stale (C61) and rebuilt from its recording when first used, which fills its driver ids and start basis.
 */
const MIGRATED_FROM_7 = 'schema-7: rebuild';

/**
 * Schema 7 → 8 in place (C24, C60: every stored session, car and fact kept): `cars.driver_id` and
 * `sessions.start_basis` are added, NULL for every existing row, and every session is marked stale by its rules version
 * (`MIGRATED_FROM_7`; its completeness unchanged, so none is taken for a live session to continue, C59). A session
 * without a recording stays stale, unserved: its NULL driver ids are never read as humans. Nothing is rebuilt here: a
 * stale session is rebuilt when first used (C61). Runs inside the migration's transaction.
 */
function migrate7To8(db: Db): void {
  db.exec('ALTER TABLE cars ADD COLUMN driver_id INTEGER');
  db.exec('ALTER TABLE sessions ADD COLUMN start_basis TEXT');
  db.prepare('UPDATE sessions SET rules_version = ?').run(MIGRATED_FROM_7);
}

const OF_KEY = 'session_uid = @sessionUid AND weekend_id = @weekendId AND player_car = @playerCar';

/**
 * Opens the pitwall database at `path` read only, as it is: nothing created, migrated or marked (a reader beside its
 * writer, e.g. a worker thread of `pitwall reprocess --workers`, C61).
 */
export function openDatabaseReadOnly(path: string): Db {
  return new Database(path, { readonly: true, fileMustExist: true });
}

/**
 * Opens (creating it if empty) the pitwall database; a schema-6 one is migrated in place to schema 7 and on to 8, a
 * schema-7 one to 8; a database of any other schema version is refused.
 */
export function openDatabase(path: string): Db {
  const db = new Database(path);
  try {
    db.pragma('foreign_keys = ON');
    if (path !== ':memory:') db.pragma('journal_mode = WAL');
    const version = db.pragma('user_version', { simple: true }) as number;
    if (version === 0 && !hasTables(db)) {
      db.transaction(() => {
        db.exec(DDL);
        db.pragma(`user_version = ${SCHEMA_VERSION}`);
      })();
    } else if (version === 6 || version === 7) {
      db.transaction(() => {
        if (version === 6) migrate6To7(db);
        migrate7To8(db);
        db.pragma(`user_version = ${SCHEMA_VERSION}`);
      })();
    } else if (version !== SCHEMA_VERSION) {
      throw new SchemaVersionError(version, SCHEMA_VERSION);
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function hasTables(db: Db): boolean {
  return db.prepare("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().get() !== 0;
}

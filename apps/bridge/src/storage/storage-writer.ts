import type { Log } from '@pitwall/engine/log';
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { Statement } from 'better-sqlite3';
import { recordingBasis } from '../pipeline/basis-sidecar.ts';
import type { Db, SessionKey, SessionRow } from './db.ts';
import { logRows, type FactRow } from './log-rows.ts';

export interface StorageWriterOptions {
  /** Called with every failed write; the writer itself never throws, so storage cannot stop the live feed. */
  readonly onError: (error: unknown) => void;
  /** The rules version a live session's row is stored with (C61). */
  readonly rulesVersion: string;
  /**
   * Called with each log a rebuild replaced (`replaceLog`), after its transaction: what it wrote, so another writer can
   * write the same rows into another database (`replaceRows`; the offline rebuild's worker threads, C61).
   */
  readonly onReplaced?: (replaced: ReplacedLog) => void;
}

/** One rebuild's write (`replaceLog`): the session's row, its log as rows, the rules version and whether it is complete. */
export type ReplacedLog = { row: SessionRow; rows: FactRow[]; rulesVersion: string; complete: boolean };

/** The rows of one stored session, bound to `@sessionUid`, `@weekendId` and `@playerCar`. */
const OF_SESSION = 'session_uid = @sessionUid AND weekend_id = @weekendId AND player_car = @playerCar';

/** The named parameters of a key; a caller's key object may carry more fields than a statement binds. */
const keyParams = ({ sessionUid, weekendId, playerCar }: SessionKey) => ({ sessionUid, weekendId, playerCar });
const keyString = ({ sessionUid, weekendId, playerCar }: SessionKey): string => `${sessionUid}/${weekendId}/${playerCar}`;

/** The game's driver id of a slot it names no driver id for (a human): stored as none (C3). */
const NO_DRIVER_ID = 255;

/**
 * The start basis a session row stores (C59, C62): the `start` of the basis sidecar beside its recording, as JSON; none
 * (NULL) without a recording, without a sidecar or with one that does not decode. Read at every row write, so a live
 * row written before its sidecar (written at the first Participants) gets it at its next write.
 */
const startBasisOf = (pwrecPath: string | null): string | null => {
  const sidecar = pwrecPath === null ? null : recordingBasis(pwrecPath);
  return sidecar === null ? null : JSON.stringify(sidecar.start);
};

/**
 * Writes each session's log as it is (C24, C60), one transaction per call. A live session appends what each list of its
 * log gained since the writer's last write (`writeLog`) and is marked complete once its closing spans are written
 * (`complete`); no fact row is ever changed or removed. A rebuild replaces a session's log as a whole (`replaceLog`).
 */
export class StorageWriter {
  readonly #db: Db;
  readonly #onError: (error: unknown) => void;
  readonly #rulesVersion: string;
  readonly #onReplaced: ((replaced: ReplacedLog) => void) | undefined;
  readonly #statements;
  /** Per session key, the log positions written so far, by list (`voids` and `spans:<machine>` included). */
  readonly #written = new Map<string, Map<string, number>>();

  constructor(db: Db, options: StorageWriterOptions) {
    this.#db = db;
    this.#onError = options.onError;
    this.#rulesVersion = options.rulesVersion;
    this.#onReplaced = options.onReplaced;
    this.#statements = {
      insertWeekend: db.prepare('INSERT OR IGNORE INTO weekends (weekend_id, season_id, track_id) VALUES (?, ?, ?)'),
      upsertSession: db.prepare(
        `INSERT INTO sessions (session_uid, weekend_id, player_car, teammate_car, track_id, started_at, pwrec_path, settings, rules_version, complete, kind, start_basis)
         VALUES (@sessionUid, @weekendId, @playerCar, @teammateCar, @trackId, @startedAt, @pwrecPath, @settings, @rulesVersion, @complete, @kind, @startBasis)
         ON CONFLICT (session_uid, weekend_id, player_car) DO UPDATE SET teammate_car = excluded.teammate_car, track_id = excluded.track_id, started_at = excluded.started_at,
           pwrec_path = excluded.pwrec_path, settings = excluded.settings, rules_version = excluded.rules_version, complete = excluded.complete, kind = excluded.kind,
           start_basis = excluded.start_basis`,
      ),
      deleteCars: db.prepare(`DELETE FROM cars WHERE ${OF_SESSION}`),
      insertCar: db.prepare(
        `INSERT INTO cars (session_uid, weekend_id, player_car, car_id, team_id, race_number, name, driver_id)
         VALUES (@sessionUid, @weekendId, @playerCar, @carId, @teamId, @raceNumber, @name, @driverId)`,
      ),
      insertFact: db.prepare(
        `INSERT INTO facts (session_uid, weekend_id, player_car, list, seq, car_id, record)
         VALUES (@sessionUid, @weekendId, @playerCar, @list, @seq, @carId, @record)`,
      ),
      deleteFacts: db.prepare(`DELETE FROM facts WHERE ${OF_SESSION}`),
      complete: db.prepare(`UPDATE sessions SET complete = 1 WHERE ${OF_SESSION}`),
      rulesVersionOf: db.prepare(`SELECT rules_version FROM sessions WHERE ${OF_SESSION}`),
      listLengths: db.prepare(`SELECT list, COUNT(*) AS length FROM facts WHERE ${OF_SESSION} GROUP BY list`),
    };
  }

  /**
   * Inserts the weekend if new, writes the session's row (not complete, with this writer's rules version) and replaces
   * its cars: the newest Participants win.
   */
  upsertSession(row: SessionRow): void {
    this.#guarded(() => this.#db.transaction(() => this.#writeRow(row, this.#rulesVersion, false))());
  }

  /**
   * A live session starts under `row`'s key, in one transaction with its row (not complete) and cars. `continued`: the
   * run continues the session's stored recording (C59), replaying it first. With the stored log's rules version this
   * writer's, the log is kept and only positions beyond each stored list's length are appended, so a replayed fact is
   * never written twice (C24); otherwise (another rules version, or a run that does not continue the recording) the
   * stored log, if any, is replaced whole by the one the run appends from position 0 (C61).
   */
  startSession(row: SessionRow, opts: { continued: boolean }): void {
    const key = keyParams(row);
    this.#guarded(() => {
      const written = this.#db.transaction(() => {
        const stored = this.#statements.rulesVersionOf.get(key) as { rules_version: string } | undefined;
        const keep = opts.continued && stored?.rules_version === this.#rulesVersion;
        if (!keep) this.#statements.deleteFacts.run(key);
        this.#writeRow(row, this.#rulesVersion, false);
        const lengths = keep ? (this.#statements.listLengths.all(key) as Array<{ list: string; length: number }>) : [];
        return new Map(lengths.map(({ list, length }) => [list, length]));
      })();
      this.#written.set(keyString(row), written);
    });
  }

  /** Appends what each list of `log` gained since this writer's last write for `key`; nothing new writes nothing (C24). */
  writeLog(key: SessionKey, log: DeepReadonly<Log>): void {
    const written = this.#written.get(keyString(key)) ?? new Map<string, number>();
    const rows = logRows(log, (list) => written.get(list) ?? 0);
    if (rows.length === 0) return;
    this.#guarded(() => {
      this.#db.transaction(() => {
        for (const row of rows) this.#statements.insertFact.run({ ...keyParams(key), ...row });
      })();
      for (const row of rows) written.set(row.list, row.seq + 1);
      this.#written.set(keyString(key), written);
    });
  }

  /** The session's log is complete: its closing spans are written (C61). */
  complete(key: SessionKey): void {
    this.#guarded(() => this.#statements.complete.run(keyParams(key)));
  }

  /**
   * A rebuild (C24, C61): in one transaction, deletes the session's fact and car rows and writes `log` whole, the cars
   * and the row with `rulesVersion`, complete unless `complete` is false (a recording without its session end: the row
   * stays incomplete, so the live run that continues its recording appends to it, C59). A failure leaves the old log and
   * row as they were.
   */
  replaceLog(row: SessionRow, log: DeepReadonly<Log>, rulesVersion: string, opts: { complete: boolean } = { complete: true }): void {
    const replaced: ReplacedLog = { row, rows: logRows(log, () => 0), rulesVersion, complete: opts.complete };
    if (this.replaceRows(replaced)) this.#onReplaced?.(replaced);
  }

  /**
   * `replaceLog` of a log given as its rows (`ReplacedLog`): the same transaction, the same rows in the same order. True
   * when it was written; a failure goes to `onError` and leaves the old log and row as they were.
   */
  replaceRows({ row, rows, rulesVersion, complete }: ReplacedLog): boolean {
    const key = keyParams(row);
    let done = false;
    this.#guarded(() => {
      this.#db.transaction(() => {
        this.#statements.deleteFacts.run(key);
        this.#writeRow(row, rulesVersion, complete);
        for (const fact of rows) this.#statements.insertFact.run({ ...key, ...fact });
      })();
      const written = new Map<string, number>();
      for (const fact of rows) written.set(fact.list, fact.seq + 1);
      this.#written.set(keyString(row), written);
      done = true;
    });
    return done;
  }

  /**
   * A rebuild in parts (C24, C61; the rebuild service): one part of the session's rebuilt log is written into its
   * staging rows, in one transaction. Staging rows live in this connection's temporary schema, so no reader of `facts`
   * ever sees them; the session's stored log stays as it is until `swapStaged`. Throws on a failed write.
   */
  stagePart(key: SessionKey, rows: readonly FactRow[]): void {
    const staging = this.#staging();
    const params = keyParams(key);
    this.#db.transaction(() => {
      for (const row of rows) staging.insert.run({ ...params, ...row });
    })();
  }

  /**
   * The rebuild's swap (C24, C61): in one transaction, the session's fact and car rows are deleted and its staged log,
   * its row (with `rulesVersion`, complete unless `complete` is false, and its kind) and cars written in their place;
   * the staging rows are dropped. Throws on a failed write, which leaves the old log and row as they were.
   */
  swapStaged(row: SessionRow, rulesVersion: string, opts: { complete: boolean }): void {
    const staging = this.#staging();
    const key = keyParams(row);
    this.#db.transaction(() => {
      this.#statements.deleteFacts.run(key);
      this.#writeRow(row, rulesVersion, opts.complete);
      staging.swap.run(key);
      staging.drop.run(key);
    })();
    this.#written.delete(keyString(row));
  }

  /** Drops the session's staging rows (a rebuild that does not swap). Throws on a failed write. */
  dropStaged(key: SessionKey): void {
    this.#staging().drop.run(keyParams(key));
  }

  #stagingStatements: { insert: Statement; swap: Statement; drop: Statement } | undefined;

  #staging(): { insert: Statement; swap: Statement; drop: Statement } {
    if (this.#stagingStatements !== undefined) return this.#stagingStatements;
    this.#db.exec(
      `CREATE TEMP TABLE IF NOT EXISTS staged_facts (
         session_uid TEXT NOT NULL, weekend_id TEXT NOT NULL, player_car INTEGER NOT NULL, list TEXT NOT NULL, seq INTEGER NOT NULL,
         car_id INTEGER, record TEXT NOT NULL, PRIMARY KEY (session_uid, weekend_id, player_car, list, seq)) STRICT`,
    );
    this.#stagingStatements = {
      insert: this.#db.prepare(
        `INSERT OR REPLACE INTO temp.staged_facts (session_uid, weekend_id, player_car, list, seq, car_id, record)
         VALUES (@sessionUid, @weekendId, @playerCar, @list, @seq, @carId, @record)`,
      ),
      swap: this.#db.prepare(
        `INSERT INTO facts (session_uid, weekend_id, player_car, list, seq, car_id, record)
         SELECT session_uid, weekend_id, player_car, list, seq, car_id, record FROM temp.staged_facts WHERE ${OF_SESSION} ORDER BY list, seq`,
      ),
      drop: this.#db.prepare(`DELETE FROM temp.staged_facts WHERE ${OF_SESSION}`),
    };
    return this.#stagingStatements;
  }

  #writeRow(row: SessionRow, rulesVersion: string, complete: boolean): void {
    const s = this.#statements;
    const key = keyParams(row);
    s.insertWeekend.run(row.weekendId, row.seasonId, row.trackId);
    s.upsertSession.run({
      ...key,
      teammateCar: row.teammateCar,
      trackId: row.trackId,
      startedAt: row.startedAt,
      pwrecPath: row.pwrecPath,
      settings: JSON.stringify(row.settings),
      rulesVersion,
      complete: complete ? 1 : 0,
      kind: row.kind,
      startBasis: startBasisOf(row.pwrecPath),
    });
    s.deleteCars.run(key);
    for (const { carId, carKey, driver, driverId } of row.cars) {
      // A driver name the game does not send is stored as none (NULL), never as an empty string (C3); so is the game's
      // driver id 255 (no driver id: a human).
      const name = driver.known ? driver.value : null;
      s.insertCar.run({ ...key, carId, teamId: carKey.teamId, raceNumber: carKey.raceNumber, name, driverId: driverId === NO_DRIVER_ID ? null : driverId });
    }
  }

  #guarded(write: () => void): void {
    try {
      write();
    } catch (error) {
      this.#onError(error);
    }
  }
}

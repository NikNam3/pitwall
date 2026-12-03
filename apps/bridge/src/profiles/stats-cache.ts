// The per-session statistics cache (C32, C62a): one statistic per estimator, estimator version, session, feed read and
// rules version (the estimator's own `S`), in `<data dir>/profile-stats.sqlite`. A cache, not user data: rebuilt freely,
// and a deleted file opens empty.
import Database from 'better-sqlite3';
import { join } from 'node:path';
import type { CarId, SessionRef } from '@pitwall/domain';
import type { EstimatorId } from '@pitwall/engine/readers';

/**
 * The per-session statistics cache (C32, C62a): one statistic per estimator, estimator version, session, feed read and
 * rules version (the estimator's own `S`), in `<data dir>/profile-stats.sqlite`; rebuilt freely.
 */
export type StatsCache = {
  get(estimator: EstimatorId, version: number, session: SessionRef, feedCar: CarId, rulesVersion: string): unknown;
  put(estimator: EstimatorId, version: number, session: SessionRef, feedCar: CarId, rulesVersion: string, stat: unknown): void;
  clear(): void;
};

const sessionKey = (session: SessionRef): string => `${session.sessionUid}/${session.weekendId}`;

/** The cache in `<data dir>/profile-stats.sqlite`. */
export class SqliteStatsCache implements StatsCache {
  readonly #db: Database.Database;
  readonly #get;
  readonly #put;
  readonly #clear;

  constructor(dataDir: string) {
    this.#db = new Database(join(dataDir, 'profile-stats.sqlite'));
    this.#db.exec(`CREATE TABLE IF NOT EXISTS stats (
      estimator TEXT NOT NULL, version INTEGER NOT NULL, session_key TEXT NOT NULL, feed_car INTEGER NOT NULL, rules_version TEXT NOT NULL,
      stat_json TEXT NOT NULL,
      PRIMARY KEY (estimator, version, session_key, feed_car, rules_version)) STRICT`);
    this.#get = this.#db.prepare('SELECT stat_json FROM stats WHERE estimator = ? AND version = ? AND session_key = ? AND feed_car = ? AND rules_version = ?');
    this.#put = this.#db.prepare('INSERT OR REPLACE INTO stats (estimator, version, session_key, feed_car, rules_version, stat_json) VALUES (?, ?, ?, ?, ?, ?)');
    this.#clear = this.#db.prepare('DELETE FROM stats');
  }

  get(estimator: EstimatorId, version: number, session: SessionRef, feedCar: CarId, rulesVersion: string): unknown {
    const row = this.#get.get(estimator, version, sessionKey(session), feedCar, rulesVersion) as { stat_json: string } | undefined;
    return row === undefined ? undefined : JSON.parse(row.stat_json);
  }

  put(estimator: EstimatorId, version: number, session: SessionRef, feedCar: CarId, rulesVersion: string, stat: unknown): void {
    this.#put.run(estimator, version, sessionKey(session), feedCar, rulesVersion, JSON.stringify(stat));
  }

  clear(): void {
    this.#clear.run();
  }

  close(): void {
    if (this.#db.open) this.#db.close();
  }
}

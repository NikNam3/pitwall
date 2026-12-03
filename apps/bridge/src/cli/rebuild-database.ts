import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadFeatureConfig, recordingConfig, type FeatureConfig } from '../feature-config.ts';
import { FEATURES } from '../features/index.generated.ts';
import type { Logger } from '../log.ts';
import type { DataDir } from '../storage/data-dir.ts';
import { openDatabase, SCHEMA_VERSION, SchemaVersionError, type Db, type SessionKey, type StoredSessionRow } from '../storage/db.ts';
import { createRebuildService } from '../storage/rebuild-service.ts';
import type { RebuildService } from '../storage/rebuild-service-types.ts';
import { cliLogger, type CliIo } from './io.ts';
import { replayInWorkers } from './parallel-reprocess.ts';
import { processRecording } from './process-recording.ts';

const RECORDING_SUFFIX = '.pwrec.gz';

/** Every recording in `recordingsDir`, in name order. */
function allRecordings(recordingsDir: string): string[] {
  return readdirSync(recordingsDir)
    .filter((name) => name.endsWith(RECORDING_SUFFIX))
    .sort()
    .map((name) => join(recordingsDir, name));
}

/** A recording and the config it is processed with. */
export type RecordingJob = { file: string; config: FeatureConfig };

/**
 * Each of `files` with the config stored next to it (read leniently, problems warned to `log`), or the current one
 * (`<dataDir>/config.json`). Throws `StartupError` for a broken config, so call it before anything is deleted.
 */
export function recordingJobs(files: readonly string[], dirs: DataDir, log: Logger): RecordingJob[] {
  const current = loadFeatureConfig(dirs.root, FEATURES);
  return files.map((file) => ({ file, config: recordingConfig(file, FEATURES, current, log) }));
}

const INCOMPLETE = 'pitwall: interrupted; the database is incomplete, run "pitwall reprocess" again';
/** The interruption of a reprocess into a database of the current schema (nothing deleted, C24). */
export const KEPT = 'pitwall: interrupted; the sessions not reprocessed keep their stored logs';

/** A rebuild's progress: `done` of `total` recordings finished. */
export type RebuildProgress = (done: number, total: number) => void;

/**
 * Runs `jobs` in order into `db`, reporting `onProgress` before the first and after each recording. False when
 * `io.signal` stopped it, and the user has been told so (`interrupted`; by default: the database is incomplete, run
 * `pitwall reprocess` again). `workers` > 1 (`pitwall reprocess --workers n` only, C61): up to that many recordings
 * replayed at once on worker threads (`replayInWorkers`), with the same database and report as one at a time.
 */
export async function processRecordings(
  jobs: readonly RecordingJob[],
  db: Db,
  io: CliIo,
  rulesVersion: string,
  interrupted = INCOMPLETE,
  onProgress?: RebuildProgress,
  workers = 1,
): Promise<boolean> {
  const log = cliLogger(io, 'warn');
  /** One recording processed into `db` on this thread; false when `io.signal` stopped it (the user has been told). */
  const inThread = async ({ file, config }: RecordingJob): Promise<boolean> => {
    try {
      await processRecording(file, db, log, io.signal, config, rulesVersion);
      return true;
    } catch (error) {
      if (!io.signal.aborted) throw error;
      io.err(interrupted);
      return false;
    }
  };
  // A database in memory cannot be read by another thread: one recording at a time.
  if (workers > 1 && jobs.length > 1 && db.name !== ':memory:') return replayInWorkers(jobs, db, io, rulesVersion, interrupted, workers, inThread, onProgress);
  onProgress?.(0, jobs.length);
  for (const [i, job] of jobs.entries()) {
    if (!(await inThread(job))) return false;
    onProgress?.(i + 1, jobs.length);
  }
  return true;
}

/**
 * Deletes the database files and rebuilds the database from every recording. Returns the open database and the number
 * of recordings, or undefined (database closed) when `io.signal` stopped it.
 *
 * Until the last recording is in, the database is marked with `user_version` 0: a rebuild stopped by a signal, an
 * error or a crash leaves an outdated database, which `openDatabase` refuses and the next `live` rebuilds again.
 * `onProgress` reports the recordings finished (`processRecordings`); `workers`: `pitwall reprocess --workers` only (the
 * live bridge's startup rebuild runs one recording at a time, C61).
 */
export async function rebuildDatabase(
  dirs: DataDir,
  io: CliIo,
  rulesVersion: string,
  onProgress?: RebuildProgress,
  workers = 1,
): Promise<{ db: Db; recordings: number } | undefined> {
  const files = allRecordings(dirs.recordings);
  const jobs = recordingJobs(files, dirs, cliLogger(io, 'warn'));
  for (const suffix of ['', '-wal', '-shm']) rmSync(dirs.dbPath + suffix, { force: true });
  const db = openDatabase(dirs.dbPath);
  try {
    db.pragma('user_version = 0');
    if (!(await processRecordings(jobs, db, io, rulesVersion, INCOMPLETE, onProgress, workers))) {
      db.close();
      return undefined;
    }
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
    return { db, recordings: files.length };
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * `pitwall reprocess` of every recording. On a database of the current schema nothing is deleted (C24): every recording
 * runs into the open database, each session's log replaced in one transaction, so an interrupted run leaves the
 * sessions it did not reach as they were, and a session without a recording is kept. Only a missing database or one of
 * an older schema (which cannot be read) is rebuilt from scratch (`rebuildDatabase`). Returns the number of recordings,
 * or undefined when `io.signal` stopped it (the user has been told). `workers`: recordings replayed at once (C61).
 */
export async function reprocessAll(dirs: DataDir, io: CliIo, rulesVersion: string, workers = 1): Promise<number | undefined> {
  const current = existsSync(dirs.dbPath) ? openCurrent(dirs.dbPath) : undefined;
  if (current === undefined) {
    const rebuilt = await rebuildDatabase(dirs, io, rulesVersion, undefined, workers);
    rebuilt?.db.close();
    return rebuilt?.recordings;
  }
  try {
    const files = allRecordings(dirs.recordings);
    const jobs = recordingJobs(files, dirs, cliLogger(io, 'warn'));
    const done = await processRecordings(jobs, current, io, rulesVersion, KEPT, undefined, workers);
    return done ? files.length : undefined;
  } finally {
    current.close();
  }
}

/** The database at `path` when it has the current schema; undefined for an older one. */
function openCurrent(path: string): Db | undefined {
  try {
    return openDatabase(path);
  } catch (error) {
    if (error instanceof SchemaVersionError) return undefined;
    throw error;
  }
}

/** The sessions the feeds run now (C59); an entry is `undefined` for a feed that runs none. */
export type RunningSessions = () => ReadonlyArray<SessionKey | undefined>;

/**
 * The live bridge's rebuilds of stale stored sessions (C61: a log not complete, or of another rules version) from their
 * recordings, with the config stored next to each recording (else `config`), under `rulesVersion`: it delegates to the
 * one rebuild service (`createRebuildService`), which rebuilds nothing until a reader asks (none at bridge start).
 */
export class StaleSessions {
  readonly #io: CliIo;
  readonly #service: RebuildService;

  /**
   * `running`: the sessions the feeds run now (`serve`'s running sessions), read at every check of the service (when a
   * rebuild is asked for, when it starts, at its swap): such a session is never rebuilt under its feed (C24, C59).
   */
  constructor(db: Db, config: FeatureConfig, io: CliIo, rulesVersion: string, opts: { running?: RunningSessions } = {}) {
    this.#io = io;
    this.#service = createRebuildService({ db, config, rulesVersion, log: cliLogger(io, 'warn'), ...(opts.running && { running: opts.running }) });
  }
  /** The one rebuild service itself, for readers that ask with a priority (a running session's basis, C61, C62). */
  get rebuildService(): Pick<RebuildService, 'ensureCurrent' | 'replayToEnd'> {
    return this.#service;
  }

  /**
   * Rebuilds one stale session (C61), for a first read: through the one rebuild service, one session at a time. A session whose recording is missing, or whose
   * recording no longer yields it, is kept as it is (C24), never served, and warned about once.
   */
  readonly rebuild = (row: StoredSessionRow): Promise<void> => {
    if (row.pwrecPath !== null && existsSync(row.pwrecPath)) this.#io.err(`pitwall: rebuilding ${row.pwrecPath} (a stale stored session)`);
    return this.#service.ensureCurrent([row]);
  };

  /** Finishes the session being rebuilt and stops the service's worker. */
  close(): Promise<void> {
    return this.#service.close();
  }
}

/** The live bridge's rebuild of one stale stored session (`StaleSessions.rebuild`), for `WeekendRepository` and `SessionStorage`. */
export function sessionRebuilder(
  db: Db,
  config: FeatureConfig,
  io: CliIo,
  rulesVersion: string,
  opts: { running?: RunningSessions } = {},
): (row: StoredSessionRow) => Promise<void> {
  return new StaleSessions(db, config, io, rulesVersion, opts).rebuild;
}

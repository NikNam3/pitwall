import { existsSync } from 'node:fs';
import { bridgeHolds, bridgeLockPath, holdBridgeLock } from '../../profiles/data-lock.ts';
import { StartupError } from '../../startup-error.ts';
import { dataDir, type DataDir } from '../../storage/data-dir.ts';
import { openDatabase, type Db } from '../../storage/db.ts';
import { rulesVersion, SOURCE_ROOT } from '../../storage/rules-version.ts';
import { WeekendRepository } from '../../storage/weekend-repository.ts';
import type { Logger } from '../../log.ts';
import { cliLogger, dataRoot, EXIT_INTERRUPTED, type CliIo } from '../io.ts';
import { KEPT, processRecordings, recordingJobs, reprocessAll, type RecordingJob } from '../rebuild-database.ts';
import { UsageError } from '../usage.ts';

/**
 * The recordings the stored sessions of one weekend came from, with their configs. Nothing is deleted: each run replaces
 * its session's log in one transaction (C24), so an interrupted reprocess leaves the old log. A missing recording or a
 * broken config stops it before anything runs. A session without a file cannot be rebuilt and is kept. Undefined when
 * none is stored.
 */
function weekendJobs(db: Db, weekendId: string, dirs: DataDir, log: Logger): RecordingJob[] | undefined {
  const sessions = new WeekendRepository(db).sessionsOf(weekendId);
  if (sessions.length === 0) return undefined;
  const paths = sessions.flatMap((s) => (s.pwrecPath === null ? [] : [s.pwrecPath]));
  const missing = paths.find((path) => !existsSync(path));
  if (missing) throw new StartupError(`recording ${missing} not found; nothing was reprocessed`);
  return recordingJobs([...new Set(paths)], dirs, log);
}

type Values = { weekend?: string | undefined; workers?: string | undefined };

/** `--workers n`: a whole number ≥ 1, default 1; a usage error otherwise (C3: reported as a value by `main`). */
function workersOf(text: string | undefined): number {
  if (text === undefined) return 1;
  if (!/^[1-9]\d*$/.test(text)) throw new UsageError(`--workers is a whole number ≥ 1, got "${text}"`);
  return Number(text);
}

/**
 * `pitwall reprocess [--weekend id] [--workers n]`: reprocesses the recordings, all of them or one weekend's, into the
 * database, up to n at once (C61: the offline rebuild only), with the same database at any n (C38).
 */
export async function run(_positionals: string[], values: Values, io: CliIo): Promise<number> {
  // Rejected before anything is held or written.
  const workers = workersOf(values.workers);
  // A storage writer: beside a running bridge (its one rebuild service, C61) it refuses outright (handoff Q6 b; review G7).
  const root = dataRoot(io.env);
  const holder = bridgeHolds(root);
  if (holder !== null) {
    io.err(`pitwall: a bridge holds the data dir ${root} (${bridgeLockPath(root)}, pid ${holder.pid}): stop it before reprocessing`);
    return 1;
  }
  // For as long as it writes it holds the data dir (C61 "one rebuild service"): a bridge started meanwhile refuses,
  // naming the lock; released also when it fails.
  const release = holdBridgeLock(root);
  try {
    return await reprocess(values, workers, io);
  } finally {
    release();
  }
}

/** The reprocess itself, run while the data dir's lock is held. */
async function reprocess(values: Values, workers: number, io: CliIo): Promise<number> {
  const dirs = dataDir(io.env);
  const version = await rulesVersion(SOURCE_ROOT);
  if (values.weekend === undefined) {
    const recordings = await reprocessAll(dirs, io, version, workers);
    if (recordings === undefined) return EXIT_INTERRUPTED;
    io.out(`reprocessed ${recordings} recordings`);
    return 0;
  }
  const db = openDatabase(dirs.dbPath);
  try {
    const jobs = weekendJobs(db, values.weekend, dirs, cliLogger(io, 'warn'));
    if (jobs === undefined) {
      io.err(`pitwall: no stored sessions of weekend ${values.weekend}`);
      return 1;
    }
    if (!(await processRecordings(jobs, db, io, version, KEPT, undefined, workers))) return EXIT_INTERRUPTED;
    io.out(`reprocessed ${jobs.length} recordings`);
    return 0;
  } finally {
    db.close();
  }
}

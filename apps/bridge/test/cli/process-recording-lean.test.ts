// Task REBUILDLEAN (C22, C23, C24, C38, C61): a rebuild replays a recording with no feature. `processRecording`, the one
// function every log rebuild goes through (`pitwall reprocess`, `--workers n`, the live bridge's rebuild service,
// `pitwall import`), stores only the log, and the log holds no unit output (C23): only the machine, the recorders and the
// runner append to it (C22). So the database it writes equals, table by table and row by row (rowids included), the one
// today's run with every feature writes.
//
// The oracle is today's behaviour, built here: `recordingPipeline` with `FEATURES` and the storage options
// `processRecording` gives it (`mode: 'replace'`), run to its end, each recording into the same database in name order.
// Recordings: committed segments copied into a temporary dir (C84), none with a sidecar; and one recording a live run
// of a committed segment wrote with its sidecars (config, track, snapshot, decisions with a `snapshotChosen` decision).
// Each recording runs with the config `pitwall reprocess` gives it (`recordingJobs`). No timing assertion.
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { BasisContext } from '@pitwall/engine';
import type { CliIo } from '../../src/cli/io.ts';
import { main } from '../../src/cli/pitwall.ts';
import { processRecording, recordingHub, recordingPipeline, runToEnd } from '../../src/cli/process-recording.ts';
import { recordingJobs, type RecordingJob } from '../../src/cli/rebuild-database.ts';
import { FEATURES } from '../../src/features/index.generated.ts';
import { createLogger } from '../../src/log.ts';
import type { FeedPipeline } from '../../src/pipeline/feed-pipeline.ts';
import type { StorageReadCall } from '../../src/pipeline/session-storage.ts';
import { SessionFeeds } from '../../src/profiles/association/session-feeds.ts';
import { dataDir, type DataDir } from '../../src/storage/data-dir.ts';
import { openDatabase, type Db } from '../../src/storage/db.ts';
import { segmentPath } from '../fixtures/replay.ts';
import { fakeRatingsFor, profileStore, run as liveRun } from '../pipeline/snapshot-support.ts';

const log = createLogger({ level: 'silent' });
const RULES = 'rules-of-this-bridge';

/** A fresh data dir (C84) holding copies of `segments`, each under its own name. */
function place(segments: readonly string[]): DataDir {
  const dirs = dataDir({ PITWALL_DATA_DIR: mkdtempSync(join(tmpdir(), 'pitwall-rebuildlean-')) });
  for (const segment of segments) copyFileSync(segmentPath(segment), join(dirs.recordings, segment));
  return dirs;
}

/** Every recording in the data dir, in name order, with the config `pitwall reprocess` runs it with. */
function jobsOf(dirs: DataDir): RecordingJob[] {
  const files = readdirSync(dirs.recordings).filter((name) => name.endsWith('.pwrec.gz')).sort().map((name) => join(dirs.recordings, name));
  return recordingJobs(files, dirs, log);
}

/** A read of a stored session, with the recording it was made for. */
type Read = { file: string; call: StorageReadCall; result: unknown };

/**
 * Today's `processRecording`, built here: `recordingPipeline` with every feature and the same storage options, run to its
 * end. Its reads of stored sessions go to `reads`.
 */
async function oracle(job: RecordingJob, db: Db, reads: Read[]): Promise<void> {
  let pipeline: FeedPipeline | undefined = undefined;
  const hub = recordingHub(() => pipeline);
  pipeline = recordingPipeline({
    path: job.file, hub, log, config: job.config, features: FEATURES,
    storage: { db, sourcePath: job.file, rulesVersion: RULES, mode: 'replace', onRead: (call, result) => void reads.push({ file: job.file, call, result }) },
  });
  await runToEnd(pipeline, job.file, new AbortController().signal);
}

/** The recordings run one after another into one database at `path`, by `each`. */
async function into(path: string, jobs: readonly RecordingJob[], each: (job: RecordingJob, db: Db) => Promise<void>): Promise<Db> {
  const db = openDatabase(path);
  for (const job of jobs) await each(job, db);
  return db;
}

const TABLES = 'SELECT name FROM sqlite_master WHERE type = \'table\' AND name NOT LIKE \'sqlite_%\' ORDER BY name';
/** Every table, every row with its rowid: the database row for row. */
function everything(db: Db): Record<string, unknown[]> {
  const tables = (db.prepare(TABLES).all() as Array<{ name: string }>).map((t) => t.name);
  return Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT rowid, * FROM ${t} ORDER BY rowid`).all()]));
}

const opened: Db[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

/**
 * The recordings of `dirs` processed by the oracle and by `processRecording`, each into a fresh database (in the same
 * dir, so the recordings' paths agree): both databases' rows, and the oracle's reads of stored sessions.
 */
async function both(dirs: DataDir): Promise<{ expected: Record<string, unknown[]>; actual: Record<string, unknown[]>; reads: Read[] }> {
  const jobs = jobsOf(dirs);
  expect(jobs.length).toBeGreaterThan(0);
  const reads: Read[] = [];
  const reference = await into(join(dirs.root, 'oracle.db'), jobs, (job, db) => oracle(job, db, reads));
  opened.push(reference);
  const lean = await into(join(dirs.root, 'lean.db'), jobs, (job, db) => processRecording(job.file, db, log, new AbortController().signal, job.config, RULES));
  opened.push(lean);
  return { expected: everything(reference), actual: everything(lean), reads };
}

/** The tables `processRecording` writes, each non-empty in `rows`: the comparison is not of empty databases. */
const filled = (rows: Record<string, unknown[]>, tables: readonly string[] = ['weekends', 'sessions', 'cars', 'facts']): void => {
  for (const t of tables) expect(rows[t]?.length ?? 0, t).toBeGreaterThan(0);
};

/** The fact rows of one list. */
const listRows = (rows: Record<string, unknown[]>, list: string): unknown[] => (rows['facts'] as Array<{ list: string }>).filter((f) => f.list === list);

/** The weekend of the first live test (fixtures/index.json): its practice, its one-shot qualifying and its race, seat 19 in each. */
const WEEKEND = ['practice-garage-restart-line.pwrec.gz', 'qualifying-texas-send.pwrec.gz', 'race-texas-grid.pwrec.gz'] as const;

describe('processRecording stores what the run with every feature stores, row for row (C22, C23, C38)', { timeout: 180_000 }, () => {
  it('a race with a flashback (C27): the void fact and the replayed facts as the run with every feature stores them', async () => {
    const dirs = place(['race-singapore-wet-flashback.pwrec.gz']);
    const { expected, actual } = await both(dirs);
    filled(expected);
    expect(listRows(expected, 'voids').length, 'the oracle stores a void fact').toBeGreaterThan(0);
    expect(actual).toEqual(expected);
  });

  it('a race through its formation lap and lights out (C29): hidden facts stored as the run with every feature stores them', async () => {
    const dirs = place(['race-singapore-wet-start.pwrec.gz']);
    const { expected, actual } = await both(dirs);
    filled(expected);
    expect(actual).toEqual(expected);
  });

  it('a recording without any sidecar (a penalty in a race)', async () => {
    const dirs = place(['race-drive-through.pwrec.gz']);
    expect(readdirSync(dirs.recordings)).toEqual(['race-drive-through.pwrec.gz']);
    const { expected, actual } = await both(dirs);
    filled(expected);
    expect(actual).toEqual(expected);
  });

  it('a weekend into one database in name order: the race reads its practice and qualifying as its basis (C62), and every row is the same', async () => {
    const dirs = place(WEEKEND);
    const { expected, actual, reads } = await both(dirs);
    filled(expected);
    // one weekend: three sessions of one seat
    expect((expected['sessions'] as unknown[]).length).toBe(3);
    expect(new Set((expected['sessions'] as Array<{ weekend_id: string }>).map((s) => s.weekend_id)).size).toBe(1);
    // not vacuous: the oracle's race read the seat's earlier sessions of the weekend as its basis
    const race = join(dirs.recordings, 'race-texas-grid.pwrec.gz');
    const basis = reads.filter((r) => r.file === race && r.call.method === 'weekendContext').map((r) => r.result as BasisContext | undefined);
    expect(basis.length).toBeGreaterThan(0);
    expect(Math.max(...basis.map((b) => b?.sessions.length ?? 0))).toBe(2);
    expect(actual).toEqual(expected);
  });

  it('a recording with its sidecars (config, track, snapshot, decisions): its decision facts stored as the run with every feature stores them (C76)', async () => {
    const stores = profileStore();
    try {
      const feeds = new SessionFeeds();
      const live = await liveRun(segmentPath('race-zandvoort-lap10.pwrec.gz'), {
        record: true,
        extra: { runSnapshot: { store: stores.store, ratingsFor: fakeRatingsFor(), feeds } },
        // a profile edit while the session runs: a new snapshot and its snapshotChosen decision (C62a, C76)
        after: (index) => {
          if (index === 800) stores.store.apply({ kind: 'profiles.override.set', profile: 'car:population', key: 'car-pace.offset.tauBetween', value: 0.02, note: 'test' });
        },
      });
      const recorded = live.file!;
      const dirs = dataDir({ PITWALL_DATA_DIR: mkdtempSync(join(tmpdir(), 'pitwall-rebuildlean-')) });
      // the recording with every file beside it
      const prefix = basename(recorded).replace(/\.pwrec\.gz$/, '');
      const beside = readdirSync(join(recorded, '..')).filter((name) => name.startsWith(prefix));
      expect(beside.length, 'the live run wrote sidecars').toBeGreaterThan(1);
      for (const name of beside) copyFileSync(join(recorded, '..', name), join(dirs.recordings, name));

      const { expected, actual } = await both(dirs);
      filled(expected);
      expect(JSON.stringify(listRows(expected, 'decisions')), 'the oracle stores the snapshotChosen decision').toContain('snapshotChosen');
      expect(actual).toEqual(expected);
    } finally {
      stores.closeAll();
    }
  });
});

describe('pitwall reprocess --workers 2 on a weekend whose race reads its basis: the database of 1 worker (C38, C61)', { timeout: 180_000 }, () => {
  /** Runs `pitwall <args>` in the data dir: exit code, stdout, stderr. */
  async function pitwall(dirs: DataDir, args: string[]) {
    const out: string[] = [], err: string[] = [];
    const io: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l), env: { PITWALL_DATA_DIR: dirs.root }, signal: new AbortController().signal };
    return { code: await main(args, io), out, err };
  }
  const stored = (dirs: DataDir): Record<string, unknown[]> => {
    const db = new Database(dirs.dbPath, { readonly: true });
    try { return everything(db); } finally { db.close(); }
  };
  const drop = (dirs: DataDir): void => {
    for (const suffix of ['', '-wal', '-shm']) rmSync(dirs.dbPath + suffix, { force: true });
  };

  it('a rebuild from scratch with --workers 2 stores the rows --workers 1 stores, and reports the same', async () => {
    const dirs = place(WEEKEND);
    const one = await pitwall(dirs, ['reprocess', '--workers', '1']);
    expect(one.code).toBe(0);
    expect(one.out.join('\n')).toContain(`reprocessed ${WEEKEND.length} recordings`);
    const expected = stored(dirs);
    filled(expected);
    expect((expected['sessions'] as unknown[]).length).toBe(3);

    drop(dirs);
    const two = await pitwall(dirs, ['reprocess', '--workers', '2']);
    expect({ code: two.code, out: two.out }).toEqual({ code: one.code, out: one.out });
    expect(stored(dirs)).toEqual(expected);
  });
});

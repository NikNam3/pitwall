// `pitwall reprocess [--weekend id] [--workers n]` (task CHECKSPEED rebuildpar; C24, C38, C58, C60, C61 as changed
// 2026-11-30, main 85daf9fb/934d0fcf): the offline rebuild replays up to n recordings at once on worker threads; the
// main thread is the only writer and stores each session's log whole, one session at a time, in the order a 1-worker run
// stores them. So the database is identical, row for row (rowids included), at any worker count (C38); a failing
// recording among good ones gives the same rows, the same exit code and the same report as with 1 worker, the failure
// reported once. `--workers` is a whole number ≥ 1 (default 1); anything else a usage error, reported as a value (C3).
//
// Every data dir is a temporary one the test made, holding copies of committed segments (C84). The two runs compared
// share one data dir (the database is deleted, or restored from a copy, between them), so the recordings' paths agree.
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { CliIo } from '../../src/cli/io.ts';
import { main } from '../../src/cli/pitwall.ts';
import { USAGE } from '../../src/cli/usage.ts';
import { dataDir, type DataDir } from '../../src/storage/data-dir.ts';
import { segmentPath } from '../fixtures/replay.ts';

/**
 * Committed segments, each one session, copied in under a prefix that fixes their name order (the order a 1-worker
 * run stores them): the first is the largest, so with several workers a later recording finishes its replay first.
 */
const SEGMENTS: ReadonlyArray<[prefix: string, segment: string]> = [
  ['a', 'race-drive-through.pwrec.gz'],
  ['c', 'practice-wing-change.pwrec.gz'],
  ['d', 'qualifying-singapore-end.pwrec.gz'],
  ['e', 'practice-zandvoort-warning-late.pwrec.gz'],
];
/** A recording that cannot be processed, second in name order: recordings after it are replayed by other workers meanwhile. */
const BROKEN = 'b-broken.pwrec.gz';

const TABLES = 'SELECT name FROM sqlite_master WHERE type = \'table\' AND name NOT LIKE \'sqlite_%\' ORDER BY name';

function io(dir: string) {
  const out: string[] = [], err: string[] = [];
  const cli: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l), env: { PITWALL_DATA_DIR: dir }, signal: new AbortController().signal };
  return { cli, out, err };
}

/** A temp data dir whose recordings are copies of `SEGMENTS`; no database yet. */
function place(): { dir: string; dirs: DataDir } {
  const dir = mkdtempSync(join(tmpdir(), 'pitwall-reprocess-workers-'));
  const dirs = dataDir({ PITWALL_DATA_DIR: dir });
  for (const [prefix, segment] of SEGMENTS) copyFileSync(segmentPath(segment), join(dirs.recordings, `${prefix}-${segment}`));
  return { dir, dirs };
}

/** Every table, every row with its rowid, and the schema mark: the database row for row. */
function everything(dirs: DataDir): Record<string, unknown> {
  const db = new Database(dirs.dbPath, { readonly: true });
  try {
    const tables = (db.prepare(TABLES).all() as Array<{ name: string }>).map((t) => t.name);
    return {
      user_version: db.pragma('user_version', { simple: true }),
      ...Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT rowid, * FROM ${t} ORDER BY rowid`).all()])),
    };
  } finally {
    db.close();
  }
}

const dropDatabase = (dirs: DataDir): void => {
  for (const suffix of ['', '-wal', '-shm']) rmSync(dirs.dbPath + suffix, { force: true });
};

/** A copy of the database files, and its restore. */
function saved(dirs: DataDir): () => void {
  const copy = mkdtempSync(join(tmpdir(), 'pitwall-reprocess-workers-db-'));
  const db = new Database(dirs.dbPath);
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } finally { db.close(); }
  copyFileSync(dirs.dbPath, join(copy, 'db'));
  return () => {
    dropDatabase(dirs);
    copyFileSync(join(copy, 'db'), dirs.dbPath);
  };
}

const write = (dirs: DataDir, sql: string): void => {
  const db = new Database(dirs.dbPath);
  try { db.exec(sql); } finally { db.close(); }
};

/**
 * A stderr line as the report compares it: a log line (JSON) reduced to what it says (level, message, the session or
 * recording it names, its error's message), without its time, process or stack, which differ between runs and threads;
 * any other line as it is.
 */
function said(line: string): unknown {
  if (!line.startsWith('{')) return line;
  const { time: _time, pid: _pid, hostname: _hostname, err, ...rest } = JSON.parse(line) as Record<string, unknown> & { err?: { message?: unknown } };
  return { ...rest, ...(err !== undefined && { err: err.message }) };
}

/** Runs `pitwall <args>` in `dir`: exit code, stdout, stderr, and the report two runs compare (stderr as `said`). */
async function run(dir: string, args: string[]) {
  const { cli, out, err } = io(dir);
  const code = await main(args, cli);
  return { code, out, err, report: { code, out, err: err.map(said) } };
}

describe('pitwall reprocess --workers: the same database at any worker count (C38, C61)', { timeout: 180_000 }, () => {
  it('a rebuild from scratch with --workers 3 stores the database --workers 1 stores, row for row', async () => {
    const { dir, dirs } = place();
    const one = await run(dir, ['reprocess', '--workers', '1']);
    expect(one).toMatchObject({ code: 0 });
    expect(one.out.join('\n')).toContain(`reprocessed ${SEGMENTS.length} recordings`);
    const expected = everything(dirs);
    expect((expected['sessions'] as unknown[]).length).toBe(SEGMENTS.length);
    expect((expected['facts'] as unknown[]).length).toBeGreaterThan(0);

    dropDatabase(dirs);
    const three = await run(dir, ['reprocess', '--workers', '3']);
    expect(three.report).toEqual(one.report);
    expect(everything(dirs)).toEqual(expected);
  });

  it('without --workers the run is the 1-worker run (default 1)', async () => {
    const { dir, dirs } = place();
    const one = await run(dir, ['reprocess', '--workers', '1']);
    expect(one.code).toBe(0);
    const expected = everything(dirs);
    dropDatabase(dirs);
    expect((await run(dir, ['reprocess'])).report).toEqual(one.report);
    expect(everything(dirs)).toEqual(expected);
  });

  it('on a current schema, --workers 3 replaces each stale log as --workers 1 does, row for row (C24: nothing deleted first)', async () => {
    const { dir, dirs } = place();
    expect((await run(dir, ['reprocess'])).code).toBe(0);
    // every session stale (an older rules version), each log with a row the new run does not produce
    write(dirs, "UPDATE sessions SET rules_version = 'old'; INSERT INTO facts (session_uid, weekend_id, player_car, list, seq, car_id, record) SELECT session_uid, weekend_id, player_car, 'events', 999999, NULL, '{\"stale\":true}' FROM sessions");
    const restore = saved(dirs);

    const one = await run(dir, ['reprocess', '--workers', '1']);
    expect(one.code).toBe(0);
    const expected = everything(dirs);
    expect(JSON.stringify(expected)).not.toContain('"stale":true');

    restore();
    const three = await run(dir, ['reprocess', '--workers', '3']);
    expect(three.report).toEqual(one.report);
    expect(everything(dirs)).toEqual(expected);
  });

  it('more workers than recordings changes nothing', async () => {
    const { dir, dirs } = place();
    const one = await run(dir, ['reprocess']);
    const expected = everything(dirs);
    dropDatabase(dirs);
    expect((await run(dir, ['reprocess', '--workers', String(SEGMENTS.length + 3)])).report).toEqual(one.report);
    expect(everything(dirs)).toEqual(expected);
  });

  it('reprocess --weekend id --workers 2 stores what reprocess --weekend id stores', async () => {
    const { dir, dirs } = place();
    expect((await run(dir, ['reprocess'])).code).toBe(0);
    const db = new Database(dirs.dbPath, { readonly: true });
    const [weekend] = db.prepare('SELECT weekend_id FROM sessions ORDER BY rowid').all() as Array<{ weekend_id: string }>;
    db.close();
    write(dirs, "UPDATE sessions SET rules_version = 'old'");
    const restore = saved(dirs);

    const one = await run(dir, ['reprocess', '--weekend', weekend!.weekend_id]);
    expect(one.code).toBe(0);
    const expected = everything(dirs);
    restore();
    expect((await run(dir, ['reprocess', '--weekend', weekend!.weekend_id, '--workers', '2'])).report).toEqual(one.report);
    expect(everything(dirs)).toEqual(expected);
  });
});

describe('pitwall reprocess --workers: a failing recording among good ones', { timeout: 180_000 }, () => {
  /** The run's report of the failure to the user (`pitwall: cannot process b-broken.pwrec.gz: …`), besides the log lines. */
  const failures = (err: string[]): string[] => err.filter((l) => l.startsWith('pitwall:') && l.includes(BROKEN));

  it('a rebuild from scratch: the same rows, exit code and report with 3 workers as with 1, the failure reported once', async () => {
    const { dir, dirs } = place();
    writeFileSync(join(dirs.recordings, BROKEN), 'not a recording');
    const one = await run(dir, ['reprocess', '--workers', '1']);
    expect(one.code).not.toBe(0);
    expect(failures(one.err)).toHaveLength(1);
    const expected = everything(dirs);
    // as today: the recording before the broken one is stored, none after it (the run stops at the failure)
    expect((expected['sessions'] as Array<{ pwrec_path: string }>).map((s) => s.pwrec_path)).toEqual([join(dirs.recordings, `a-${SEGMENTS[0]![1]}`)]);

    dropDatabase(dirs);
    const three = await run(dir, ['reprocess', '--workers', '3']);
    expect(three.report).toEqual(one.report);
    expect(failures(three.err)).toHaveLength(1);
    expect(everything(dirs)).toEqual(expected);
  });

  it('on a current schema: the sessions the 1-worker run did not reach keep their old logs with 3 workers too', async () => {
    const { dir, dirs } = place();
    expect((await run(dir, ['reprocess'])).code).toBe(0);
    write(dirs, "UPDATE sessions SET rules_version = 'old'");
    const restore = saved(dirs);
    writeFileSync(join(dirs.recordings, BROKEN), 'not a recording');

    const one = await run(dir, ['reprocess', '--workers', '1']);
    expect(one.code).not.toBe(0);
    expect(failures(one.err)).toHaveLength(1);
    const expected = everything(dirs);
    // as today: only the recording before the broken one is reprocessed; the sessions after it keep their old logs
    const versions = (expected['sessions'] as Array<{ pwrec_path: string; rules_version: string }>).map((s) => [s.pwrec_path.slice(dirs.recordings.length + 1, dirs.recordings.length + 2), s.rules_version === 'old']);
    expect(versions.sort()).toEqual([['a', false], ['c', true], ['d', true], ['e', true]]);

    restore();
    const three = await run(dir, ['reprocess', '--workers', '3']);
    expect(three.report).toEqual(one.report);
    expect(failures(three.err)).toHaveLength(1);
    expect(everything(dirs)).toEqual(expected);
  });
});

describe('pitwall reprocess --workers: usage (C3)', () => {
  it('--workers 0, a negative, a fraction, a word or empty is a usage error naming --workers; nothing is reprocessed', async () => {
    for (const bad of ['0', '-1', '1.5', 'four', '', '2x']) {
      for (const args of [['reprocess', `--workers=${bad}`], ['reprocess', '--weekend', '4242', `--workers=${bad}`]]) {
        const { dir, dirs } = place();
        const r = await run(dir, args);
        const err = r.err.join('\n');
        expect(r.code, `${args.join(' ')}`).toBe(1);
        expect(err, bad).toContain('--workers');
        expect(err, bad).toContain('usage: pitwall');
        expect(err, bad).not.toContain('a bug');
        // the option is known: the value is what is rejected
        expect(err, bad).not.toContain('Unknown option');
        expect(r.out.join('\n'), bad).not.toContain('reprocessed');
        // rejected before anything is written: no database made
        expect(() => new Database(dirs.dbPath, { readonly: true, fileMustExist: true }).close(), bad).toThrow();
      }
    }
  });

  it('the usage lists --workers for reprocess', () => {
    const lines = USAGE.split('\n').filter((l) => l.includes('reprocess ['));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.some((l) => l.includes('--workers'))).toBe(true);
  });
});

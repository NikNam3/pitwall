// `pitwall reprocess` holds the data dir while it writes (race model Plan 2 M12 review fix; C61 "one rebuild service, one
// session at a time"): it takes `<data dir>/bridge.lock` for as long as it writes storage and releases it in its
// `finally`, also when it fails; a bridge started meanwhile refuses, naming the lock. A temp data dir the test made
// (C84); no bridge process is started: the writing steps (`reprocessAll`, `processRecordings`) are stubbed to look at
// the lock while they "write".
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliIo } from '../../src/cli/io.ts';
import type * as RebuildDatabaseModule from '../../src/cli/rebuild-database.ts';
import { bridgeHolds, holdBridgeLock } from '../../src/profiles/data-lock.ts';
import { dataDir } from '../../src/storage/data-dir.ts';
import { openDatabase } from '../../src/storage/db.ts';
import { StorageWriter } from '../../src/storage/storage-writer.ts';
import { session as sessionRow } from '../storage/records.ts';

type RebuildDatabase = typeof RebuildDatabaseModule;

const writing = vi.hoisted(() => ({
  all: (): Promise<number | undefined> => Promise.resolve(0),
  weekend: (): Promise<boolean> => Promise.resolve(true),
}));

vi.mock('../../src/cli/rebuild-database.ts', async (importOriginal) => {
  const original = await importOriginal<RebuildDatabase>();
  return {
    ...original,
    reprocessAll: () => writing.all(),
    recordingJobs: () => [],
    processRecordings: () => writing.weekend(),
  };
});

const { run: runReprocess } = await import('../../src/cli/commands/reprocess.ts');

const LOCK = 'bridge.lock';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pitwall-reprocess-lock-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function io(): CliIo & { outLines: string[]; errLines: string[] } {
  const outLines: string[] = [];
  const errLines: string[] = [];
  return { out: (l) => outLines.push(l), err: (l) => errLines.push(l), env: { PITWALL_DATA_DIR: dir, HOME: dir }, signal: new AbortController().signal, outLines, errLines };
}

/** What a bridge start sees while the command writes: who holds the lock, and the bridge's refusal (the message `holdBridgeLock`, which `serve` takes, throws). */
function bridgeStartNow(): { holder: { pid: number } | null; lockText: string | null; refusal: string | null } {
  const lockText = existsSync(join(dir, LOCK)) ? readFileSync(join(dir, LOCK), 'utf8') : null;
  const holder = bridgeHolds(dir);
  let refusal: string | null = null;
  try {
    holdBridgeLock(dir)();
  } catch (error) {
    refusal = error instanceof Error ? error.message : String(error);
  }
  return { holder, lockText, refusal };
}

/** A stored session of weekend `w1` whose recording is the file `pwrec` (made when `exists`). */
function storedSession(exists: boolean): void {
  const pwrecPath = join(dir, 'w1.pwrec.gz');
  if (exists) writeFileSync(pwrecPath, '');
  const db = openDatabase(dataDir({ PITWALL_DATA_DIR: dir }).dbPath);
  try {
    new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion: 'v-before' }).upsertSession(sessionRow('11', { weekendId: 'w1', pwrecPath }));
  } finally {
    db.close();
  }
}

describe('reprocess holds bridge.lock while it writes', () => {
  it('reprocess (every recording) holds bridge.lock while it writes, a bridge start meanwhile refuses naming the lock, and it releases the lock after', async () => {
    let seen: ReturnType<typeof bridgeStartNow> | undefined;
    writing.all = () => {
      seen = bridgeStartNow();
      return Promise.resolve(2);
    };
    const lines = io();
    expect(await runReprocess([], {}, lines)).toBe(0);
    expect(seen).toBeDefined();
    expect(seen!.lockText).toBe(`${process.pid}\n`);
    expect(seen!.holder).toEqual({ pid: process.pid });
    expect(seen!.refusal).toContain(LOCK);
    expect(existsSync(join(dir, LOCK))).toBe(false);
    expect(bridgeHolds(dir)).toBeNull();
  });

  it('reprocess releases bridge.lock also when its writing fails', async () => {
    let held: { pid: number } | null = null;
    writing.all = () => {
      held = bridgeHolds(dir);
      return Promise.reject(new Error('disk full'));
    };
    await expect(runReprocess([], {}, io())).rejects.toThrow('disk full');
    expect(held).toEqual({ pid: process.pid });
    expect(existsSync(join(dir, LOCK))).toBe(false);
    expect(bridgeHolds(dir)).toBeNull();
  });

  it('reprocess --weekend holds bridge.lock while it writes, a bridge start meanwhile refuses naming the lock, and it releases the lock after', async () => {
    storedSession(true);
    let seen: ReturnType<typeof bridgeStartNow> | undefined;
    writing.weekend = () => {
      seen = bridgeStartNow();
      return Promise.resolve(true);
    };
    const lines = io();
    expect(await runReprocess([], { weekend: 'w1' }, lines)).toBe(0);
    expect(seen).toBeDefined();
    expect(seen!.lockText).toBe(`${process.pid}\n`);
    expect(seen!.holder).toEqual({ pid: process.pid });
    expect(seen!.refusal).toContain(LOCK);
    expect(existsSync(join(dir, LOCK))).toBe(false);
  });

  it('reprocess --weekend releases bridge.lock also when its writing fails', async () => {
    storedSession(true);
    let held: { pid: number } | null = null;
    writing.weekend = () => {
      held = bridgeHolds(dir);
      return Promise.reject(new Error('disk full'));
    };
    await expect(runReprocess([], { weekend: 'w1' }, io())).rejects.toThrow('disk full');
    expect(held).toEqual({ pid: process.pid });
    expect(existsSync(join(dir, LOCK))).toBe(false);
  });

  it('reprocess --weekend that stops before writing (a missing recording) leaves no lock behind', async () => {
    storedSession(false);
    await expect(runReprocess([], { weekend: 'w1' }, io())).rejects.toThrow('not found');
    expect(existsSync(join(dir, LOCK))).toBe(false);
    expect(bridgeHolds(dir)).toBeNull();
  });
});

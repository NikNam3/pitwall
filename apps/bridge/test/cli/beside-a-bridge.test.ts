// The commands beside a running bridge (race model Plan 2 Task M12; handoff Q6 b; C61 "one rebuild service"; review B4,
// G7): a temp data dir the test made (C84) whose `bridge.lock` holds a live pid (this test process's own); no bridge is
// started. A second bridge refuses to start; `reprocess`, a storage writer, refuses outright; `profiles check` (and the
// other diagnostic readers) rebuild nothing, read the current sessions and list the stale ones; `profiles learn` never
// saves.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carId, feedId, unknown, type SessionRef } from '@pitwall/domain';
import { cliStoredSlices, run as runProfiles } from '../../src/cli/commands/profiles.ts';
import { run as runReprocess } from '../../src/cli/commands/reprocess.ts';
import { serve } from '../../src/cli/serve.ts';
import type { CliIo } from '../../src/cli/io.ts';
import type { CheckRepository } from '../../src/profiles/check/stored-slices.ts';
import { bridgeHolds } from '../../src/profiles/data-lock.ts';
import { heldName } from '../../src/profiles/check/held-out.ts';
import { openDatabase, type SessionKey, type StoredSessionRow } from '../../src/storage/db.ts';
import { ManualSource } from '../helpers/manual-source.ts';
import { pwrecHeader } from '../pwrec/helpers.ts';
import { history, session as sessionRow, stored } from '../storage/records.ts';

const LOCK = 'bridge.lock';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pitwall-beside-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A running bridge on the data dir: its lock with a live pid. */
const bridgeRuns = (): void => writeFileSync(join(dir, LOCK), `${process.pid}\n`);

function io(): CliIo & { outLines: string[]; errLines: string[] } {
  const outLines: string[] = [];
  const errLines: string[] = [];
  return { out: (l) => outLines.push(l), err: (l) => errLines.push(l), env: { PITWALL_DATA_DIR: dir, HOME: dir }, signal: new AbortController().signal, outLines, errLines };
}

/** A command's refusal as text: the message it threw, or its error lines with a non-zero exit. */
async function refusal(run: () => Promise<number>, errLines: readonly string[]): Promise<string> {
  try {
    const code = await run();
    expect(code, 'a refusal exits non-zero').not.toBe(0);
    return errLines.join('\n');
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** A bridge started on the data dir now: its refusal text (a rejection's message, or its error lines with a non-zero exit); fails when it starts listening. */
async function bridgeStart(): Promise<string> {
    const lines = io();
    const abort = new AbortController();
    const db = openDatabase(join(dir, 'pitwall.db'));
    const done = serve({
      source: new ManualSource(feedId('live')),
      feed: { kind: 'udp', label: 'test' },
      wsPort: 0,
      dumpsDir: join(dir, 'dumps'),
      uiDir: join(dir, 'ui'),
      storage: { db, recordingsDir: join(dir, 'recordings'), rulesVersion: 'test' },
      io: { ...lines, signal: abort.signal },
    });
    // it either refuses (a rejection or a non-zero exit) or, wrongly, starts listening
    const listening = vi
      .waitFor(() => expect(lines.outLines.join('\n')).toMatch(/listening ws:\/\//), { timeout: 10_000 })
      .then(() => 'listening' as const)
      .catch(() => 'timeout' as const);
    const outcome = await Promise.race([done.then((code) => ({ code }), (error: unknown) => ({ error })), listening]);
    abort.abort();
    await done.catch(() => {});
    expect(outcome).not.toBe('listening');
    expect(outcome).not.toBe('timeout');
    const text = typeof outcome === 'object' && 'error' in outcome ? String((outcome.error as Error).message ?? outcome.error) : lines.errLines.join('\n');
    if (typeof outcome === 'object' && 'code' in outcome) expect(outcome.code).not.toBe(0);
    return text;
}

describe('a second bridge', () => {
  it('a second bridge on the data dir refuses to start, naming the lock and its pid', { timeout: 20_000 }, async () => {
    bridgeRuns();
    const text = await bridgeStart();
    expect(text).toContain(LOCK);
    expect(text).toContain(String(process.pid));
  });
});

describe('reprocess beside a bridge', () => {
  it('reprocess beside a bridge refuses, naming the lock, and writes no database', async () => {
    bridgeRuns();
    const lines = io();
    const text = await refusal(() => runReprocess([], {}, lines), lines.errLines);
    expect(text).toContain(LOCK);
    expect(text).toContain(String(process.pid));
    expect(existsSync(join(dir, 'pitwall.db'))).toBe(false);
  });

  it('reprocess --weekend beside a bridge refuses too', async () => {
    bridgeRuns();
    const lines = io();
    const text = await refusal(() => runReprocess([], { weekend: 'w1' }, lines), lines.errLines);
    expect(text).toContain(LOCK);
    expect(existsSync(join(dir, 'pitwall.db'))).toBe(false);
  });
});

describe('profiles learn beside a bridge', () => {
  it('profiles learn beside a bridge refuses to save, naming the lock: no profile file is written', async () => {
    bridgeRuns();
    const lines = io();
    const before = readdirSync(dir).sort();
    const text = await refusal(() => runProfiles(['learn'], {}, lines), lines.errLines);
    expect(text).toContain(LOCK);
    expect(existsSync(join(dir, 'profiles'))).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(before);
  });
});

describe('profiles check beside a bridge (cliStoredSlices)', () => {
  const CURRENT = 'v-now';
  const keyText = (k: SessionKey): string => `${k.sessionUid}/${k.weekendId}/${k.playerCar}`;

  /** A stored practice of feed car 1 with its recording (an existing file) in the temp dir; stale under another rules version. */
  function row(uid: string, rulesVersion = CURRENT): StoredSessionRow {
    const pwrecPath = join(dir, `${uid}.pwrec.gz`);
    writeFileSync(pwrecPath, gzipSync(pwrecHeader()));
    return stored(sessionRow(uid, { weekendId: 'w1', kind: 'practice', playerCar: carId(1), pwrecPath }), true, rulesVersion);
  }

  /** A repository over `rows` as they are when asked; it throws when a stale row's projection is asked for (the read would rebuild it). */
  function repo(rows: StoredSessionRow[]): CheckRepository {
    const find = (k: SessionKey): StoredSessionRow | undefined => rows.find((r) => keyText(r) === keyText(k));
    const current = (k: SessionKey): StoredSessionRow => {
      const r = find(k);
      if (r === undefined) throw new Error(`no row ${keyText(k)}`);
      if (r.rulesVersion !== CURRENT) throw new Error(`stale row rebuilt or read: ${keyText(k)}`);
      return r;
    };
    return {
      sessionsOf: (weekendId) => rows.filter((r) => r.weekendId === weekendId),
      sessionOf: find,
      projectionOf: async (k) => (current(k), history() as Awaited<ReturnType<CheckRepository['projectionOf']>>),
      finalBasisInputs: (k) => ({ startBasis: current(k).startBasis, decisions: [] }),
      seatSessionsBefore: () => [],
    };
  }

  const options = (rows: StoredSessionRow[], rebuild: (refs: SessionRef[]) => Promise<void>, err: (line: string) => void) => ({
    repo: repo(rows),
    weekendIds: ['w1'],
    track: () => unknown('notApplicable'),
    rulesVersion: CURRENT,
    dataDir: dir,
    rebuild,
    err,
  });

  it('with a bridge holding the data dir, profiles check rebuilds nothing, checks the current sessions and lists the stale ones', async () => {
    bridgeRuns();
    const fresh = row('11');
    const stale = row('12', 'v-before');
    const rebuilt: SessionRef[] = [];
    const errLines: string[] = [];
    const set = await cliStoredSlices(options([fresh, stale], async (refs) => void rebuilt.push(...refs), (l) => errLines.push(l)));
    expect(rebuilt).toEqual([]);
    expect(set.sessions.map((s) => heldName(s.ref))).toEqual([heldName(fresh)]);
    expect(set.skipped).toEqual([{ ref: { sessionUid: stale.sessionUid, weekendId: stale.weekendId }, why: 'stale' }]);
    expect(errLines.join('\n')).toContain(heldName(stale));
  });

  it('without a bridge it makes each stale session current through its own rebuild and reads it', async () => {
    const fresh = row('11');
    const stale = row('12', 'v-before');
    const rows = [fresh, stale];
    const rebuilt: SessionRef[] = [];
    const set = await cliStoredSlices(
      options(rows, async (refs) => {
        rebuilt.push(...refs);
        // the CLI's own rebuild: the stale row is current afterwards
        rows[1] = { ...stale, rulesVersion: CURRENT };
      }, () => {}),
    );
    expect(rebuilt.map(heldName)).toEqual([heldName(stale)]);
    expect(set.sessions.map((s) => heldName(s.ref)).sort()).toEqual([heldName(fresh), heldName(stale)].sort());
    expect(set.skipped).toEqual([]);
  });

  // M12 review fix (C61 "one rebuild service, one session at a time"): the CLI's own rebuild holds the data dir.
  it('while profiles check rebuilds a stale session it holds bridge.lock, and a bridge start in that time refuses, naming the lock; after it the lock is free', { timeout: 30_000 }, async () => {
    const fresh = row('11');
    const stale = row('12', 'v-before');
    const rows = [fresh, stale];
    let held: { pid: number } | null = null;
    let lockText: string | null = null;
    let refusal: string | undefined;
    const set = await cliStoredSlices(
      options(rows, async () => {
        held = bridgeHolds(dir);
        lockText = existsSync(join(dir, LOCK)) ? readFileSync(join(dir, LOCK), 'utf8') : null;
        refusal = await bridgeStart();
        rows[1] = { ...stale, rulesVersion: CURRENT };
      }, () => {}),
    );
    expect(held).toEqual({ pid: process.pid });
    expect(lockText).toBe(`${process.pid}\n`);
    expect(refusal).toContain(LOCK);
    expect(set.skipped).toEqual([]);
    expect(existsSync(join(dir, LOCK))).toBe(false);
    expect(bridgeHolds(dir)).toBeNull();
  });

  it('profiles check releases bridge.lock also when its rebuild fails', async () => {
    const stale = row('12', 'v-before');
    let held: { pid: number } | null = null;
    await expect(
      cliStoredSlices(
        options([stale], async () => {
          held = bridgeHolds(dir);
          throw new Error('rebuild failed');
        }, () => {}),
      ),
    ).rejects.toThrow('rebuild failed');
    expect(held).toEqual({ pid: process.pid });
    expect(existsSync(join(dir, LOCK))).toBe(false);
  });

  it('a read-only check beside no bridge with nothing stale takes no lock', async () => {
    const fresh = row('11');
    const base = options([fresh], async () => {
      throw new Error('nothing is stale: no rebuild');
    }, () => {});
    let lockSeen = false;
    const set = await cliStoredSlices({
      ...base,
      repo: {
        ...base.repo,
        projectionOf: async (k) => {
          lockSeen ||= existsSync(join(dir, LOCK));
          return base.repo.projectionOf(k);
        },
      },
    });
    expect(set.sessions.map((s) => heldName(s.ref))).toEqual([heldName(fresh)]);
    expect(lockSeen).toBe(false);
    expect(existsSync(join(dir, LOCK))).toBe(false);
  });
});

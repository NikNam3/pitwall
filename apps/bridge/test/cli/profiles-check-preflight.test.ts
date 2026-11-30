// `pitwall profiles check` ready for an unattended Euler run (task CHECKSPEED round 3; user 2026-11-28; C3, C58, C61):
// - `--preflight`: no fit, no projection read, nothing rebuilt; what the check would read and run (rules version, stored
//   sessions total / complete / stale, folds, estimators in chain order, threads asked, available parallelism, node
//   version, data dir); exit 1 when a session it would read is stale (a rebuild: no job for a batch node) or none is
//   complete, else 0; printed, and with `--json` written;
// - `--max-folds <n>` and `--threads <n>` whole numbers ≥ 1, else a usage error (a value, not a throw);
// - `--json` of a run carries `meta`, its thread count 1 without `--threads`; progress never on stdout;
// - the usage lists `--preflight`, `--max-folds`, `--threads`.
// Synthetic stored rows in a fake repository, and an empty database in a temporary data dir the test made (C84).
import { availableParallelism, tmpdir } from 'node:os';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { carId } from '@pitwall/domain';
import { chainOrder, type Estimator } from '@pitwall/engine/readers';
import { checkPreflight, parseCheckArgs, type CheckAllMeta, type CheckPreflightReport } from '../../src/cli/commands/profiles.ts';
import type { CliIo } from '../../src/cli/io.ts';
import { main } from '../../src/cli/pitwall.ts';
import { USAGE, UsageError } from '../../src/cli/usage.ts';
import type { CheckRepository } from '../../src/profiles/check/stored-slices.ts';
import { openDatabase, type SessionKey, type StoredSessionRow } from '../../src/storage/db.ts';
import { pwrecHeader } from '../pwrec/helpers.ts';
import { session as sessionRow, stored } from '../storage/records.ts';
import { toys } from '../profiles/check/fold-world.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'checkspeed-preflight-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const CURRENT = 'v-now';
const keyText = (k: SessionKey): string => `${k.sessionUid}/${k.weekendId}/${k.playerCar}`;

/** A stored race of feed car 1 in its own weekend, its recording an existing file; stale under another rules version. */
function row(uid: string, o: { complete?: boolean; rulesVersion?: string } = {}): StoredSessionRow {
  const pwrecPath = join(dir, `${uid}.pwrec.gz`);
  writeFileSync(pwrecPath, gzipSync(pwrecHeader()));
  return stored(sessionRow(uid, { weekendId: `w${uid}`, kind: 'race', playerCar: carId(1), pwrecPath }), o.complete ?? true, o.rulesVersion ?? CURRENT);
}

/** A repository over `rows` that throws on any projection read or rebuild: the preflight fits nothing. */
function repo(rows: readonly StoredSessionRow[]): CheckRepository {
  return {
    sessionsOf: (weekendId) => rows.filter((r) => r.weekendId === weekendId),
    sessionOf: (k) => rows.find((r) => keyText(r) === keyText(k)),
    projectionOf: async (k) => {
      throw new Error(`the preflight read a projection: ${keyText(k)}`);
    },
    finalBasisInputs: (k) => ({ startBasis: rows.find((r) => keyText(r) === keyText(k))?.startBasis ?? null, decisions: [] }),
    seatSessionsBefore: () => [],
  };
}

/** Estimators that count any statistic or fit: the preflight runs none. */
function untouched(): { estimators: Estimator<unknown>[]; calls: () => number } {
  let calls = 0;
  const estimators = toys({ withReads: true, levelReader: true }).estimators.map((e): Estimator<unknown> => ({
    ...e,
    measure: (slice, ctx) => ((calls += 1), e.measure(slice, ctx)),
    estimate: (s, prior, read, ctx) => ((calls += 1), e.estimate(s, prior, read, ctx)),
  }));
  return { estimators, calls: () => calls };
}

const preflight = (rows: readonly StoredSessionRow[], o: { leave?: 'session' | 'round'; threads?: number } = {}) => {
  const est = untouched();
  const out = checkPreflight({
    slices: { repo: repo(rows), weekendIds: [...new Set(rows.map((r) => r.weekendId))], rulesVersion: CURRENT, dataDir: dir },
    estimators: est.estimators,
    leave: o.leave ?? 'session',
    ...(o.threads !== undefined && { threads: o.threads }),
  });
  return { out, est };
};

describe('checkPreflight: what the check would read and run, without a fit (CHECKSPEED round 3)', () => {
  it('all current: counts, folds, estimators in chain order, threads, parallelism, node version, data dir; exit 0', async () => {
    // three complete current races (three weekends, so three rounds) and one incomplete
    const rows = [row('11'), row('12'), row('13'), row('14', { complete: false })];
    for (const leave of ['session', 'round'] as const) {
      const { out, est } = preflight(rows, { leave, threads: 4 });
      const { code, report } = await out;
      expect(code, leave).toBe(0);
      expect(report).toEqual<CheckPreflightReport>({
        rulesVersion: CURRENT,
        sessions: { total: 4, complete: 3, stale: 0 },
        folds: 3,
        estimators: chainOrder(est.estimators).map((e) => e.id),
        threads: 4,
        availableParallelism: availableParallelism(),
        nodeVersion: process.version,
        dataDir: dir,
        excluded: 0,
      });
      expect(est.calls(), 'no statistic measured, nothing fitted').toBe(0);
    }
  });

  it('without a thread count it reports one thread (never the core count)', async () => {
    const { code, report } = await preflight([row('11')]).out;
    expect(code).toBe(0);
    expect(report.threads).toBe(1);
  });

  it('a stale session (complete, another rules version) it would read: exit 1, counted, nothing rebuilt', async () => {
    const rows = [row('11'), row('12'), row('13', { rulesVersion: 'v-before' })];
    const { out, est } = preflight(rows);
    const { code, report } = await out;
    expect(code).toBe(1);
    expect(report.sessions).toEqual({ total: 3, complete: 3, stale: 1 });
    expect(est.calls()).toBe(0);
  });

  it('no complete session: exit 1', async () => {
    const { code, report } = await preflight([row('11', { complete: false }), row('12', { complete: false })]).out;
    expect(code).toBe(1);
    expect(report.sessions).toEqual({ total: 2, complete: 0, stale: 0 });
  });
});

describe('parseCheckArgs: --preflight and --max-folds (CHECKSPEED round 3)', () => {
  it('--preflight with --all and --leave; --max-folds a whole number ≥ 1; without them neither', () => {
    expect(parseCheckArgs(['check'], { all: true, preflight: true, leave: 'round' })).toMatchObject({ all: true, preflight: true, leave: 'round' });
    expect(parseCheckArgs(['check'], { all: true, 'max-folds': '2' })).toMatchObject({ all: true, maxFolds: 2 });
    const plain = parseCheckArgs(['check'], { all: true });
    expect(plain).not.toHaveProperty('maxFolds');
    expect(plain.preflight ?? false).toBe(false);
  });

  it('--max-folds 0, a negative, a fraction or a word is a usage error naming --max-folds', () => {
    for (const bad of ['0', '-1', '1.5', 'two', '', '2x']) {
      expect(() => parseCheckArgs(['check'], { all: true, 'max-folds': bad }), bad).toThrow(UsageError);
      expect(() => parseCheckArgs(['check'], { all: true, 'max-folds': bad }), bad).toThrow(/--max-folds/);
    }
  });
});

/** An io capturing both streams over the temp data dir. */
function capture(): CliIo & { stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { stdout, stderr, out: (l) => stdout.push(l), err: (l) => stderr.push(l), env: { PITWALL_DATA_DIR: dir, HOME: dir }, signal: new AbortController().signal };
}

/** An empty database in the temp data dir: no stored session. */
const emptyDatabase = (): void => {
  openDatabase(join(dir, 'pitwall.db')).close();
};

const PROGRESS = /^(full chain done|fold \d+\/\d+|done \d)/;

describe('pitwall profiles check from the CLI (CHECKSPEED round 3)', { timeout: 120_000 }, () => {
  it('--preflight --all over an empty database: prints what it found, writes --json, exit 1 (no session complete)', async () => {
    emptyDatabase();
    const out = join(dir, 'preflight.json');
    const io = capture();
    const code = await main(['profiles', 'check', '--preflight', '--all', '--json', out], io);
    expect(io.stderr.join('\n')).not.toMatch(/usage:|Unknown option/);
    expect(code).toBe(1);
    expect(existsSync(out)).toBe(true);
    const report = JSON.parse(readFileSync(out, 'utf8')) as CheckPreflightReport;
    expect(report.sessions).toEqual({ total: 0, complete: 0, stale: 0 });
    expect(report.folds).toBe(0);
    expect(report.threads).toBe(1);
    expect(report.dataDir).toBe(dir);
    expect(report.nodeVersion).toBe(process.version);
    expect(report.estimators.length).toBeGreaterThan(0);
    const printed = io.stdout.join('\n');
    expect(printed).toContain(report.rulesVersion);
    expect(printed).toContain(dir);
  });

  it('a run\'s --json carries meta, one thread without --threads, the asked count with it; no progress line on stdout', async () => {
    emptyDatabase();
    for (const [args, threads] of [[[], 1], [['--threads', '3'], 3]] as const) {
      const out = join(dir, `run-${threads}.json`);
      const io = capture();
      const code = await main(['profiles', 'check', '--all', ...args, '--json', out], io);
      expect(code, io.stderr.join('\n')).toBe(0);
      const meta = (JSON.parse(readFileSync(out, 'utf8')) as { meta?: CheckAllMeta }).meta;
      expect(meta, 'meta in the json').toBeDefined();
      expect(meta?.threads).toBe(threads);
      expect(meta?.foldsRun).toBe(0);
      expect(meta?.foldsTotal).toBe(0);
      for (const l of io.stdout) expect(l, 'progress goes to stderr').not.toMatch(PROGRESS);
    }
  });

  it('the CLI accepts --max-folds 2 and answers --max-folds 0 or 1.5 with a usage error: an exit code, no throw (C3)', async () => {
    emptyDatabase();
    const ok = capture();
    expect(await main(['profiles', 'check', '--all', '--max-folds', '2'], ok), ok.stderr.join('\n')).toBe(0);
    expect(ok.stderr.join('\n')).not.toMatch(/usage:|Unknown option/);
    for (const bad of ['0', '1.5']) {
      const io = capture();
      const code = await main(['profiles', 'check', '--all', '--max-folds', bad], io);
      const err = io.stderr.join('\n');
      expect(code, bad).toBe(1);
      expect(err, bad).toContain('--max-folds');
      expect(err, bad).toContain('usage: pitwall');
      expect(err, bad).not.toContain('Unknown option');
      expect(err, bad).not.toContain('a bug');
    }
  });
});

describe('the usage (CHECKSPEED round 3)', () => {
  it('lists --preflight, --max-folds and --threads for profiles check', () => {
    const lines = USAGE.split('\n').filter((l) => l.includes('profiles check'));
    for (const flag of ['--preflight', '--max-folds', '--threads']) expect(lines.some((l) => l.includes(flag)), flag).toBe(true);
  });
});

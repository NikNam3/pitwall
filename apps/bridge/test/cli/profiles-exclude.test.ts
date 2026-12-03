// `--exclude <file>` of `pitwall profiles check` (with and without `--all`, `--preflight` included) and `profiles learn`
// (task CHECKSPEED, the exclude list; user 2026-11-29; C3, C47, C62a):
// - the file `{ note?, sessions: [{ sessionUid, weekendId }, …] }` is only read; a file that cannot be read or is not of
//   that shape is a usage error naming `--exclude`: exit 1 with the usage, no throw (C3);
// - every listed session is left out as if not stored: the preflight counts sessions and folds without them (a stale
//   listed one makes no exit 1) and reports `excluded <n>`;
// - a listed session not stored: one line on stderr naming it, the run goes on;
// - the usage lists `--exclude` for `profiles check`, `profiles learn` and `profiles closure` (closure: supervisor, minor).
// Synthetic stored rows in a fake repository, and an empty database in a temporary data dir the test made (C84).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { carId, type SessionRef } from '@pitwall/domain';
import { checkPreflight, parseCheckArgs, parseClosureArgs, parseLearnArgs, readExcludeFile, type CheckPreflightReport } from '../../src/cli/commands/profiles.ts';
import type { CliIo } from '../../src/cli/io.ts';
import { main } from '../../src/cli/pitwall.ts';
import { USAGE, UsageError } from '../../src/cli/usage.ts';
import { FEATURES } from '../../src/features/index.generated.ts';
import type { CheckRepository } from '../../src/profiles/check/stored-slices.ts';
import { openDatabase, type SessionKey, type StoredSessionRow } from '../../src/storage/db.ts';
import { pwrecHeader } from '../pwrec/helpers.ts';
import { session as sessionRow, stored } from '../storage/records.ts';
import { toys } from '../profiles/check/fold-world.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'checkspeed-exclude-'));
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

/** A repository over `rows` that throws on any projection read: the preflight fits nothing. */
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

const ref = (uid: string): SessionRef => ({ sessionUid: uid, weekendId: `w${uid}` });

/** An exclude file in the temp dir with `content` as is (a string) or as JSON. */
function excludeFile(content: unknown, name = 'exclude.json'): string {
  const path = join(dir, name);
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
}

const preflight = (rows: readonly StoredSessionRow[], leave: 'session' | 'round', exclude?: SessionRef[]) =>
  checkPreflight({
    slices: { repo: repo(rows), weekendIds: [...new Set(rows.map((r) => r.weekendId))], rulesVersion: CURRENT, dataDir: dir },
    estimators: toys({ withReads: true }).estimators,
    leave,
    ...(exclude !== undefined && { exclude: { file: join(dir, 'exclude.json'), sessions: exclude } }),
  });

describe('readExcludeFile: the exclude list', () => {
  it('reads every listed session in the file\'s order; the note is ignored', () => {
    const path = excludeFile({ note: 'start practice, track 13 (user 2026-11-29)', sessions: [ref('13'), ref('11'), { sessionUid: '7', weekendId: 'w-other' }] });
    expect(readExcludeFile(path)).toEqual([ref('13'), ref('11'), { sessionUid: '7', weekendId: 'w-other' }]);
    expect(readExcludeFile(excludeFile({ sessions: [] }, 'empty.json'))).toEqual([]);
  });

  it('a missing file, not JSON, not an object, no sessions list, or an entry without string ids is a usage error naming --exclude', () => {
    const bad: [string, string][] = [
      ['missing', join(dir, 'no-such-file.json')],
      ['not json', excludeFile('{ sessions: [', 'a.json')],
      ['an array', excludeFile([ref('11')], 'b.json')],
      ['no sessions', excludeFile({ note: 'x' }, 'c.json')],
      ['sessions not a list', excludeFile({ sessions: { sessionUid: '11', weekendId: 'w11' } }, 'd.json')],
      ['no weekend id', excludeFile({ sessions: [{ sessionUid: '11' }] }, 'e.json')],
      ['a numeric session uid', excludeFile({ sessions: [{ sessionUid: 11, weekendId: 'w11' }] }, 'f.json')],
      ['an entry not an object', excludeFile({ sessions: ['11/w11'] }, 'g.json')],
    ];
    for (const [what, path] of bad) {
      expect(() => readExcludeFile(path), what).toThrow(UsageError);
      expect(() => readExcludeFile(path), what).toThrow(/--exclude/);
    }
  });
});

describe('parse: --exclude', () => {
  it('check (one estimator or --all, with --preflight) and learn take --exclude <file>; without it none', () => {
    expect(parseCheckArgs(['check'], { all: true, exclude: 'x.json' })).toMatchObject({ all: true, exclude: 'x.json' });
    expect(parseCheckArgs(['check'], { all: true, preflight: true, exclude: 'x.json' })).toMatchObject({ preflight: true, exclude: 'x.json' });
    expect(parseCheckArgs(['check', 'pit-stop'], { exclude: 'x.json' })).toMatchObject({ estimator: 'pit-stop', exclude: 'x.json' });
    expect(parseCheckArgs(['check'], { all: true })).not.toHaveProperty('exclude');
    expect(parseLearnArgs(['learn'], { exclude: 'x.json' })).toEqual({ fromNeutral: false, exclude: 'x.json' });
    expect(parseLearnArgs(['learn'], {})).not.toHaveProperty('exclude');
    expect(parseClosureArgs(['closure'], { exclude: 'x.json' })).toEqual({ exclude: 'x.json' });
    expect(parseClosureArgs(['closure'], {})).not.toHaveProperty('exclude');
  });
});

describe('checkPreflight --exclude: counts and folds without the listed sessions', () => {
  for (const leave of ['session', 'round'] as const) {
    it(`leave one ${leave} out: a listed stale session makes no exit 1; sessions, folds as without them; excluded counted`, async () => {
      const rows = [row('11'), row('12'), row('13'), row('14', { rulesVersion: 'v-before' }), row('15', { complete: false })];
      const reference = await preflight([row('11'), row('12'), row('15', { complete: false })], leave);
      const { code, report } = await preflight(rows, leave, [ref('13'), ref('14'), ref('99')]);
      expect(code).toBe(0);
      expect(report.sessions).toEqual({ total: 3, complete: 2, stale: 0 });
      expect(report.folds).toBe(2);
      expect(report.excluded).toBe(2);
      const { excluded: _e, ...rest } = report;
      const { excluded: _r, ...want } = reference.report;
      expect(rest).toEqual(want);
      expect(reference.report.excluded).toBe(0);
    });
  }

  it('without --exclude it reports excluded 0, and a stale session still exits 1', async () => {
    const { code, report } = await preflight([row('11'), row('14', { rulesVersion: 'v-before' })], 'session');
    expect(code).toBe(1);
    expect(report.excluded).toBe(0);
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

const MISSING: SessionRef = { sessionUid: '424242', weekendId: 'w-missing' };
const naming = (lines: readonly string[], r: SessionRef): string[] => lines.filter((l) => l.includes(`${r.sessionUid}/${r.weekendId}`));

describe('pitwall profiles … --exclude from the CLI', { timeout: 120_000 }, () => {
  it('check --all, check --preflight --all and learn: a listed session not stored gets one stderr line naming it; the run goes on', async () => {
    emptyDatabase();
    const path = excludeFile({ note: 'n', sessions: [MISSING] });
    for (const args of [['check', '--all'], ['learn']]) {
      const io = capture();
      const code = await main(['profiles', ...args, '--exclude', path], io);
      expect(io.stderr.join('\n'), args.join(' ')).not.toMatch(/usage:|Unknown option/);
      expect(code, `${args.join(' ')}: ${io.stderr.join('\n')}`).toBe(0);
      expect(naming(io.stderr, MISSING), args.join(' ')).toHaveLength(1);
      expect(naming(io.stdout, MISSING), args.join(' ')).toEqual([]);
    }
    const io = capture();
    const out = join(dir, 'preflight.json');
    // no complete session: exit 1, as without the list
    expect(await main(['profiles', 'check', '--preflight', '--all', '--exclude', path, '--json', out], io)).toBe(1);
    expect(io.stderr.join('\n')).not.toMatch(/usage:|Unknown option/);
    expect(naming(io.stderr, MISSING)).toHaveLength(1);
    expect(io.stdout).toContain('excluded 0');
    expect((JSON.parse(readFileSync(out, 'utf8')) as CheckPreflightReport).excluded).toBe(0);
  });

  it('a check --all run\'s --json meta names the file and counts none excluded over an empty store', async () => {
    emptyDatabase();
    const path = excludeFile({ sessions: [MISSING] });
    const out = join(dir, 'run.json');
    const io = capture();
    expect(await main(['profiles', 'check', '--all', '--exclude', path, '--json', out], io), io.stderr.join('\n')).toBe(0);
    const meta = (JSON.parse(readFileSync(out, 'utf8')) as { meta: { excluded?: number; excludeFile?: string | null } }).meta;
    expect(meta.excluded).toBe(0);
    expect(meta.excludeFile).toBe(path);
  });

  it('a malformed or missing file: a usage error naming --exclude, exit 1, no throw (C3), for every command taking it', async () => {
    emptyDatabase();
    const estimator = FEATURES.flatMap((f) => f.estimators ?? [])[0]?.id;
    expect(estimator, 'a registered estimator').toBeDefined();
    const files = [excludeFile('not json'), excludeFile({ sessions: [{ sessionUid: '1' }] }, 'shape.json'), join(dir, 'absent.json')];
    const commands = [['check', '--all'], ['check', '--all', '--preflight'], ['check', estimator as string], ['check', estimator as string, '--preflight'], ['learn']];
    for (const path of files) {
      for (const args of commands) {
        const io = capture();
        const what = `${args.join(' ')} ${path}`;
        const code = await main(['profiles', ...args, '--exclude', path], io);
        const err = io.stderr.join('\n');
        expect(code, what).toBe(1);
        expect(err, what).toContain('--exclude');
        expect(err, what).toContain('usage: pitwall');
        expect(err, what).not.toContain('Unknown option');
        expect(err, what).not.toContain('a bug');
      }
    }
  });
});

describe('the usage (CHECKSPEED, the exclude list)', () => {
  it('lists --exclude for profiles check (one estimator and --all) and profiles learn', () => {
    const lines = USAGE.split('\n');
    const check = lines.filter((l) => l.includes('profiles check'));
    expect(check.length).toBeGreaterThanOrEqual(2);
    for (const l of check) expect(l, l).toContain('--exclude');
    const learn = lines.filter((l) => l.includes('profiles learn'));
    expect(learn.length, 'a profiles learn line').toBeGreaterThan(0);
    expect(learn.some((l) => l.includes('--exclude'))).toBe(true);
    const closure = lines.filter((l) => l.includes('profiles closure'));
    expect(closure.some((l) => l.includes('--exclude')), 'profiles closure lists --exclude').toBe(true);
  });
});

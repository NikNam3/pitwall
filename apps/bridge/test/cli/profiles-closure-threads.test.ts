// `pitwall profiles closure --threads <n> [--max-folds <n>]` (task CLOSURETHREADS; C3, C47, C58, C84):
// - `parseClosureArgs` takes `--threads` and `--max-folds` as whole numbers ≥ 1 (default: neither, so 1 thread and every
//   fold; never the core count); anything else a usage error naming the flag, reported by the CLI as a value (exit code
//   and usage), never an escaping throw; the usage lists both for `profiles closure`;
// - `runClosureAll` (the closure over sessions already read, as `runCheckAll` for the check): at the default its report
//   is today's `closureAll` report exactly (`{ sessions, folds, rows, summary, dataErrors }` from `closureFolds`), the
//   same at 3 threads; one progress line per fold, `fold <i>/<N> <round> <s> s rss <MB> MB thread <t>`, on the progress
//   sink only (the CLI's stderr), never in the report; with `--max-folds 2` two lines of the whole closure's N.
// Synthetic sessions only (the closure's level world); an empty temporary data dir the test made (C84). No timer assertion.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closureSummary } from '@pitwall/analysis';
import { parseClosureArgs, runClosureAll, type ClosureReport, type ClosureRunOptions } from '../../src/cli/commands/profiles.ts';
import type { CliIo } from '../../src/cli/io.ts';
import { main } from '../../src/cli/pitwall.ts';
import { USAGE, UsageError } from '../../src/cli/usage.ts';
import { closureFolds } from '../../src/profiles/check/closure.ts';
import { memoryStatsCache, sessionName } from '../../src/profiles/learn/chain.ts';
import { T_MS } from '../../../../packages/analysis/test/shared/closure/support.ts';
import { BASE_ID, closureWorld, type WorldRound } from '../profiles/check/closure-world.ts';

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'closurethreads-cli-'));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

/** An io capturing both streams, over the empty data dir. */
function capture(): CliIo & { stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { stdout, stderr, out: (l) => stdout.push(l), err: (l) => stderr.push(l), env: { PITWALL_DATA_DIR: dataDir, HOME: dataDir }, signal: new AbortController().signal };
}

describe('parseClosureArgs: --threads and --max-folds (CLOSURETHREADS)', () => {
  it('takes --threads and --max-folds as whole numbers ≥ 1; without them neither (1 thread, every fold)', () => {
    expect(parseClosureArgs(['closure'], { threads: '3' })).toEqual({ threads: 3 });
    expect(parseClosureArgs(['closure'], { 'max-folds': '2' })).toEqual({ maxFolds: 2 });
    expect(parseClosureArgs(['closure'], { threads: '1', 'max-folds': '10', track: '26', json: 'out.json' })).toEqual({ threads: 1, maxFolds: 10, track: 26, json: 'out.json' });
    const none = parseClosureArgs(['closure'], {});
    expect(none).not.toHaveProperty('threads');
    expect(none).not.toHaveProperty('maxFolds');
  });

  it('--threads or --max-folds 0, a negative, a fraction, a word or empty is a usage error naming the flag', () => {
    for (const bad of ['0', '-1', '1.5', 'four', '', '2x']) {
      expect(() => parseClosureArgs(['closure'], { threads: bad }), `--threads ${bad}`).toThrow(UsageError);
      expect(() => parseClosureArgs(['closure'], { threads: bad }), `--threads ${bad}`).toThrow(/--threads/);
      expect(() => parseClosureArgs(['closure'], { 'max-folds': bad }), `--max-folds ${bad}`).toThrow(UsageError);
      expect(() => parseClosureArgs(['closure'], { 'max-folds': bad }), `--max-folds ${bad}`).toThrow(/--max-folds/);
    }
  });

  it('the CLI accepts --threads 2 --max-folds 3 (no usage error; here: no database to read)', async () => {
    const io = capture();
    const code = await main(['profiles', 'closure', '--threads', '2', '--max-folds', '3'], io);
    const err = io.stderr.join('\n');
    expect(err).not.toContain('usage:');
    expect(err).not.toMatch(/--threads|--max-folds|Unknown option/);
    expect(err).toContain('no database');
    expect(code).toBe(1);
  });

  it('the CLI answers --threads 0 and --max-folds 1.5 with a usage error: an exit code and the usage, no throw (C3)', async () => {
    for (const [flag, bad] of [['--threads', '0'], ['--max-folds', '1.5']] as const) {
      const io = capture();
      const code = await main(['profiles', 'closure', flag, bad], io);
      const err = io.stderr.join('\n');
      expect(code, `${flag} ${bad}`).toBe(1);
      expect(err, `${flag} ${bad}`).toContain(flag);
      expect(err, `${flag} ${bad}`).toContain('usage: pitwall');
      expect(err, `${flag} ${bad}`).not.toContain('a bug');
      expect(err, `${flag} ${bad}`).not.toContain('Unknown option');
    }
  });

  it('the usage lists --threads and --max-folds for profiles closure', () => {
    const lines = USAGE.split('\n').filter((l) => l.includes('profiles closure'));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.some((l) => l.includes('--threads')), 'profiles closure lists --threads').toBe(true);
    expect(lines.some((l) => l.includes('--max-folds')), 'profiles closure lists --max-folds').toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// runClosureAll: the closure's report over sessions already read

const CLOSURE_WORLD = new URL('../profiles/check/closure-world.ts', import.meta.url).href;

const LEVEL: readonly WorldRound[] = [
  { round: 'r0', levelMs: T_MS },
  { round: 'r1', levelMs: T_MS },
  { round: 'r2', levelMs: T_MS },
  { round: 'hi', levelMs: T_MS * 1.015 },
];
const ROUNDS = LEVEL.map((r) => r.round);

/** `closureAll`'s report before the task, over the world: `closureFolds` in this thread. */
function todayReport(): ClosureReport {
  const world = closureWorld(LEVEL);
  const closed = closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID]);
  return {
    sessions: new Set(world.sessions.map((s) => sessionName(s.ref))).size,
    folds: new Set(world.sessions.map((s) => s.round)).size,
    rows: closed.reduce((n, s) => n + s.rows.length, 0),
    summary: closureSummary(closed),
    dataErrors: [],
  };
}

/** The closure over the world, its progress lines collected. */
async function closureOf(o: Partial<Pick<ClosureRunOptions, 'threads' | 'maxFolds'>> = {}): Promise<{ report: ClosureReport; lines: string[] }> {
  const world = closureWorld(LEVEL);
  const lines: string[] = [];
  const report = await runClosureAll({
    sessions: world.sessions,
    work: { moduleHref: CLOSURE_WORLD, args: {} },
    chain: world.chain,
    levels: [BASE_ID],
    dataErrors: [],
    ...(o.threads !== undefined && { threads: o.threads }),
    ...(o.maxFolds !== undefined && { maxFolds: o.maxFolds }),
    progress: (line) => lines.push(line),
  });
  return { report, lines };
}

const FOLD = /^fold (\d+)\/(\d+) (\S+) \d+(\.\d+)? s rss \d+ MB\b.*\bthread (\d+)\b/;

/** The fold lines' (index, total, round, thread), in the order they came. */
function folds(lines: readonly string[]): { i: number; n: number; id: string; thread: number }[] {
  return lines.filter((l) => l.startsWith('fold ')).map((l) => {
    const m = FOLD.exec(l);
    expect(m, `a fold line: ${l}`).not.toBeNull();
    const [, i, n, id, , thread] = m as RegExpExecArray;
    return { i: Number(i), n: Number(n), id: id as string, thread: Number(thread) };
  });
}

describe('runClosureAll: the closure report (CLOSURETHREADS)', () => {
  it("at the default (1 thread, every fold) the report is today's closureAll report exactly", async () => {
    const { report } = await closureOf();
    expect(report).toEqual(todayReport());
  });

  it('at 3 threads the same report', async () => {
    const { report } = await closureOf({ threads: 3 });
    expect(report).toEqual(todayReport());
  });

  for (const threads of [1, 3]) {
    it(`one progress line per fold: fold <i>/<N> <round> <s> s rss <MB> MB thread <t>, every index once, the rounds in fold order (${threads} thread(s))`, async () => {
      const { lines, report } = await closureOf({ threads });
      const f = folds(lines);
      expect(f.length).toBe(LEVEL.length);
      const sorted = [...f].sort((a, b) => a.i - b.i);
      expect(sorted.map((x) => x.i)).toEqual([1, 2, 3, 4]);
      expect(sorted.map((x) => x.id)).toEqual(ROUNDS);
      for (const x of f) {
        expect(x.n).toBe(LEVEL.length);
        expect(x.thread).toBeGreaterThanOrEqual(1);
        expect(x.thread).toBeLessThanOrEqual(threads);
      }
      // progress on the sink only, never in the report
      expect(JSON.stringify(report)).not.toContain('rss');
    });
  }

  it('with --max-folds 2: two fold lines, the first two rounds, each of the whole closure\'s 4; the windows only of their sessions', async () => {
    const { lines, report } = await closureOf({ threads: 3, maxFolds: 2 });
    expect([...folds(lines)].sort((a, b) => a.i - b.i).map((x) => [x.i, x.n, x.id])).toEqual([
      [1, 4, 'r0'],
      [2, 4, 'r1'],
    ]);
    const world = closureWorld(LEVEL);
    const first = new Set(ROUNDS.slice(0, 2));
    const closed = closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID]).filter((s) => first.has(s.slice.round));
    expect(report.rows).toBe(closed.reduce((n, s) => n + s.rows.length, 0));
    expect(report.summary).toEqual(closureSummary(closed));
  });
});

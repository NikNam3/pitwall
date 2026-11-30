// `check --all` ready for an unattended Euler run (task CHECKSPEED round 3; user 2026-11-28; C3, C58): over sessions
// already read (`runCheckAll`),
// - `--max-folds n`: the full chain once, then only the first n folds in the check's fold order; their rows equal the
//   same folds of a run without the option, and `meta` says `foldsRun: n` of `foldsTotal: N`;
// - progress: one line per finished stage (`full chain done <s> s`, per fold `fold <i>/<N> <id> <s> s rss <MB> MB` with
//   its thread, then `done <s> s peak rss <MB> MB`), on the progress sink only (the CLI's stderr), never in the report;
// - `meta: { rulesVersion, threads, foldsRun, foldsTotal, nodeVersion, startedAt, endedAt, wallSeconds, peakRssMb,
//   excluded, excludeFile }` (the last two: `--exclude`'s count and path, 0 and null without it),
//   the report minus `meta` deep equal at any thread count (`scripts/euler/verify-smoke.ts` compares exactly that);
// - threads default 1 (never the core count).
// Synthetic sessions only (C84): the oracle's toy world, its folds built by the worker from `fold-world.ts`.
import { describe, expect, it } from 'vitest';
import { runCheckAll, type CheckAllMeta, type CheckAllReport, type CheckRunOptions } from '../../../src/cli/commands/profiles.ts';
import { chainWork, world, type ToysOptions } from './fold-world.ts';

const FOLD_WORLD = new URL('./fold-world.ts', import.meta.url).href;
const ARGS: ToysOptions = { withReads: true };

/** The check over the toy world (four two-session rounds, two rounds of one, an open round, a person), its progress lines collected. */
async function check(o: Partial<Pick<CheckRunOptions, 'threads' | 'maxFolds' | 'leave'>> = {}): Promise<{ report: CheckAllReport; lines: string[] }> {
  const lines: string[] = [];
  const report = await runCheckAll({
    sessions: world(4, 2, { person: true }),
    work: { moduleHref: FOLD_WORLD, args: ARGS },
    chain: chainWork(ARGS),
    leave: o.leave ?? 'session',
    fromNeutral: false,
    expectedOf: () => undefined,
    dataErrors: [],
    ...(o.threads !== undefined && { threads: o.threads }),
    ...(o.maxFolds !== undefined && { maxFolds: o.maxFolds }),
    progress: (line) => lines.push(line),
  });
  return { report, lines };
}

/** The report as `verify-smoke.ts` compares it: everything but `meta`. */
const withoutMeta = ({ meta: _meta, ...rest }: CheckAllReport): Omit<CheckAllReport, 'meta'> => rest;

const metaOf = (r: CheckAllReport): CheckAllMeta => {
  expect(r.meta, 'the report has meta').toBeDefined();
  return r.meta as CheckAllMeta;
};

const FULL = /^full chain done \d+(\.\d+)? s$/;
const FOLD = /^fold (\d+)\/(\d+) (\S+) \d+(\.\d+)? s rss \d+ MB\b.*\bthread (\d+)\b/;
const DONE = /^done \d+(\.\d+)? s peak rss \d+ MB$/;

/** The fold lines' (index, total, id, thread), in the order they came. */
function folds(lines: readonly string[]): { i: number; n: number; id: string; thread: number }[] {
  return lines.filter((l) => l.startsWith('fold ')).map((l) => {
    const m = FOLD.exec(l);
    expect(m, `a fold line: ${l}`).not.toBeNull();
    const [, i, n, id, , thread] = m as RegExpExecArray;
    return { i: Number(i), n: Number(n), id: id as string, thread: Number(thread) };
  });
}

/** The fold ids in the check's fold order (by the fold lines' index). */
const foldOrder = (lines: readonly string[]): string[] => [...folds(lines)].sort((a, b) => a.i - b.i).map((f) => f.id);

describe('runCheckAll: the run facts (CHECKSPEED round 3)', () => {
  it('meta holds exactly the keys verify-smoke reads: rules version, threads, folds run of total, node version, ISO times, wall seconds, peak RSS', async () => {
    const { report } = await check({ threads: 2 });
    const meta = metaOf(report);
    expect(Object.keys(meta).sort()).toEqual(['endedAt', 'excludeFile', 'excluded', 'foldsRun', 'foldsTotal', 'nodeVersion', 'peakRssMb', 'rulesVersion', 'startedAt', 'threads', 'wallSeconds']);
    // without --exclude: none left out, no file (CHECKSPEED, the exclude list)
    expect(meta.excluded).toBe(0);
    expect(meta.excludeFile).toBeNull();
    expect(meta.rulesVersion).toBe(chainWork(ARGS).rulesVersion);
    expect(meta.threads).toBe(2);
    expect(meta.foldsTotal).toBe(report.folds);
    expect(meta.foldsRun).toBe(report.folds);
    expect(report.folds).toBeGreaterThan(2);
    expect(meta.nodeVersion).toBe(process.version);
    for (const t of [meta.startedAt, meta.endedAt]) expect(new Date(t).toISOString(), 'an ISO time').toBe(t);
    const ms = Date.parse(meta.endedAt) - Date.parse(meta.startedAt);
    expect(ms).toBeGreaterThanOrEqual(0);
    expect(meta.wallSeconds).toBeGreaterThanOrEqual(0);
    expect(Math.abs(meta.wallSeconds - ms / 1000), 'wall seconds = endedAt − startedAt').toBeLessThanOrEqual(1);
    expect(meta.peakRssMb).toBeGreaterThan(0);
  });

  it('without a thread count the run uses one thread: meta.threads = 1 (never the core count)', async () => {
    const { report } = await check();
    expect(metaOf(report).threads).toBe(1);
  });

  it('the report minus meta is deep equal at 1 and 2 threads (verify-smoke\'s comparison: no run time outside meta)', async () => {
    for (const leave of ['session', 'round'] as const) {
      const one = await check({ threads: 1, leave });
      const two = await check({ threads: 2, leave });
      expect(withoutMeta(two.report), `leave ${leave}`).toStrictEqual(withoutMeta(one.report));
    }
  });
});

describe('runCheckAll: progress on the progress sink (CHECKSPEED round 3)', () => {
  it('one line per finished stage: full chain, each fold with its index of N, id, seconds, RSS and thread, then done with peak RSS', async () => {
    const { report, lines } = await check({ threads: 2 });
    const meta = metaOf(report);
    expect(lines.length, lines.join('\n')).toBe(meta.foldsRun + 2);
    expect(lines[0]).toMatch(FULL);
    expect(lines[lines.length - 1]).toMatch(DONE);
    const middle = lines.slice(1, -1);
    for (const l of middle) expect(l).toMatch(FOLD);
    const fs = folds(middle);
    // each fold once, numbered 1..N of N, on one of the threads asked
    expect(fs.map((f) => f.i).sort((a, b) => a - b)).toEqual(Array.from({ length: meta.foldsTotal }, (_, k) => k + 1));
    for (const f of fs) expect(f.n).toBe(meta.foldsTotal);
    expect(new Set(fs.map((f) => f.id)).size).toBe(fs.length);
    for (const f of fs) expect([1, 2]).toContain(f.thread);
    // each fold's id is the held-out unit its rows carry
    const held = new Set(report.estimators.flatMap((e) => e.perHeldOut.map((r) => r.held)));
    for (const h of held) expect(fs.map((f) => f.id)).toContain(h);
  });

  it('no progress in the report: the report minus meta of a run with a progress sink equals one without', async () => {
    const quiet = await runCheckAll({
      sessions: world(4, 2, { person: true }),
      work: { moduleHref: FOLD_WORLD, args: ARGS },
      chain: chainWork(ARGS),
      leave: 'session',
      fromNeutral: false,
      expectedOf: () => undefined,
      dataErrors: [],
    });
    const { report } = await check();
    expect(withoutMeta(quiet)).toStrictEqual(withoutMeta(report));
    expect(JSON.stringify(withoutMeta(report))).not.toMatch(/full chain done|peak rss/);
  });
});

describe('runCheckAll --max-folds (CHECKSPEED round 3)', () => {
  for (const leave of ['session', 'round'] as const) {
    it(`--max-folds 2 runs the full chain and the first 2 folds in the check's order; their rows equal the full run's (leave ${leave})`, async () => {
      const all = await check({ threads: 1, leave });
      const part = await check({ threads: 2, leave, maxFolds: 2 });
      const metaAll = metaOf(all.report);
      const metaPart = metaOf(part.report);
      expect(metaPart.foldsRun).toBe(2);
      expect(metaPart.foldsTotal).toBe(metaAll.foldsTotal);
      expect(metaAll.foldsTotal).toBeGreaterThan(2);
      // the progress: full chain, two folds numbered 1 and 2 of N, done
      expect(part.lines.length).toBe(4);
      const partFolds = folds(part.lines);
      expect(partFolds.map((f) => f.i).sort()).toEqual([1, 2]);
      for (const f of partFolds) expect(f.n).toBe(metaAll.foldsTotal);
      // the fold order is the check's own (deterministic): the same first two folds as the full run
      const first = foldOrder(all.lines).slice(0, 2);
      expect(foldOrder(part.lines)).toEqual(first);
      // row for row: each estimator's rows are the full run's rows of those two folds, in order; its fitted values the full run's
      expect(part.report.estimators.map((e) => e.estimator)).toEqual(all.report.estimators.map((e) => e.estimator));
      part.report.estimators.forEach((e, k) => {
        const full = all.report.estimators[k] as CheckAllReport['estimators'][number];
        expect(e.perHeldOut, e.estimator).toStrictEqual(full.perHeldOut.filter((r) => first.includes(r.held)));
        expect(e.values, `${e.estimator}: fitted`).toStrictEqual(full.values);
      });
      expect(part.report.estimators.some((e) => e.perHeldOut.length > 0)).toBe(true);
    });
  }
});

// `pitwall profiles check <estimatorId> [--leave session|round] [--track <id>] [--from-neutral] [--json <file>]
// [--against <file>]` (race model Plan 1 Task M11; design §13; the amended default rule 4): the held-out check of one
// estimator over the complete stored sessions, read through the weekend repository as projections (C28), each made
// current first (C61), with the values it fixes from the profile files, resolved as the profile store resolves them
// (`--from-neutral`: every value of the checked estimator's own entries replaced by its neutral start, game-stated ones
// kept). A diagnostic command (C47): it stores and publishes nothing; `--json` writes the report to the file it names.
// Also `profiles check --all`, `profiles learn` (M7a, M7) and `profiles closure [--track id] [--json out]` (X1: the
// closure check, leave-round-out).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEARN_HYPER_DEFAULTS, type Association, type EntryKey, type ProfileId, type SessionRef } from '@pitwall/domain';
import type { ClosureStat, ClosureSummary } from '@pitwall/analysis';
import type { Estimator } from '@pitwall/engine/readers';
import type { FoldWork } from '../../profiles/check/held-out.ts';
import type { CheckReport, CheckReportValue, Expected, TodaysNumbers } from '../../profiles/check/report.ts';
import type { CheckRepository } from '../../profiles/check/stored-slices.ts';
import type { ChainInput, ChainSession } from '../../profiles/learn/chain.ts';
import type { ReadStoredSlicesOptions, SliceDataError, StoredSliceSet } from '../../profiles/slices.ts';
import type { StoredSessionRow } from '../../storage/db.ts';
import { cliLogger, dataRoot, type CliIo } from '../io.ts';
import { UsageError } from '../usage.ts';

/**
 * The options of `pitwall profiles check`: one estimator's check (`estimator`), or with `all` (`check --all`, race model
 * Plan 2 Task M7a) every registered estimator in chain order, one chain run per fold.
 */
export type CheckOptions =
  | { estimator: string; all?: undefined; leave: 'session' | 'round'; track?: number; fromNeutral: boolean; json?: string; against?: string; threads?: number; preflight?: boolean; maxFolds?: number; exclude?: string }
  | { estimator?: undefined; all: true; leave: 'session' | 'round'; track?: number; fromNeutral: boolean; json?: string; against?: string; threads?: number; preflight?: boolean; maxFolds?: number; exclude?: string };

/** The flags `pitwall profiles` reads. */
export type ProfilesValues = {
  leave?: string | undefined;
  track?: string | undefined;
  'from-neutral'?: boolean | undefined;
  json?: string | undefined;
  against?: string | undefined;
  all?: boolean | undefined;
  /** `--threads <n>`: the worker threads `check` runs its folds on (a whole number ≥ 1; default 1, never the core count). */
  threads?: string | undefined;
  /** `--preflight`: no fit; what the check would read and run, exit 1 on a stale session or none complete (CHECKSPEED round 3). */
  preflight?: boolean | undefined;
  /** `--max-folds <n>`: the full chain once, then only the first n folds in the check's fold order (a whole number ≥ 1). */
  'max-folds'?: string | undefined;
  /** `--exclude <file>`: the sessions `{ note?, sessions: [{ sessionUid, weekendId }] }` lists left out entirely, as if not chosen (CHECKSPEED, the exclude list). */
  exclude?: string | undefined;
};

/** `--exclude <file>`: the listed sessions, and the file's path (CHECKSPEED, the exclude list). */
export type ExcludeList = { file: string; sessions: readonly SessionRef[] };

/** `check --all`'s run facts (CHECKSPEED round 3; `scripts/euler/verify-smoke.ts` reads them): ISO times, peak RSS of every thread. */
export type CheckAllMeta = {
  rulesVersion: string;
  threads: number;
  foldsRun: number;
  foldsTotal: number;
  nodeVersion: string;
  startedAt: string;
  endedAt: string;
  wallSeconds: number;
  peakRssMb: number;
  /** The stored sessions `--exclude` left out (0 without it). */
  excluded: number;
  /** The `--exclude` file's path, null without it. */
  excludeFile: string | null;
};

/**
 * `check --all` over sessions already read (CHECKSPEED round 3): the full chain once, then the folds (the first
 * `maxFolds` in the check's fold order when given) on `threads` worker threads (default 1), each thread building the
 * chain from `work`; a progress line per finished stage on `progress` (the CLI's stderr); the report with its `meta`.
 */
export type CheckRunOptions = {
  sessions: readonly ChainSession[];
  /** What each fold thread builds its chain from; needed with more than one thread. */
  work?: FoldWork;
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  leave: 'session' | 'round';
  fromNeutral: boolean;
  expectedOf: (key: EntryKey) => Expected | undefined;
  dataErrors: SliceDataError[];
  threads?: number;
  maxFolds?: number;
  progress?: (line: string) => void;
  /** `--exclude`: the stored sessions it left out and its file, for `meta` (none without it). */
  excluded?: { count: number; file: string };
};

/** `check --all` over sessions already read (CHECKSPEED round 3): the folds' rows, each estimator's report, the run's `meta`. */
export async function runCheckAll(o: CheckRunOptions): Promise<CheckAllReport> {
  const [{ heldOutFolds }, { checkReport }] = await Promise.all([import('../../profiles/check/held-out.ts'), import('../../profiles/check/report.ts')]);
  const startedAt = new Date();
  const threads = o.threads ?? 1;
  const progress = o.progress ?? (() => {});
  const run =
    o.sessions.length === 0
      ? undefined
      : await heldOutFolds({
          chain: o.chain,
          ...(o.work !== undefined && { work: o.work }),
          sessions: o.sessions,
          leave: o.leave,
          threads,
          ...(o.maxFolds !== undefined && { maxFolds: o.maxFolds }),
          onFull: (s) => progress(`full chain done ${s.toFixed(1)} s`),
          onFold: (d) => progress(`fold ${d.index + 1}/${d.of} ${d.held} ${d.seconds.toFixed(1)} s rss ${d.rssMb} MB thread ${d.thread}`),
        });
  const estimators = Object.entries(run?.result.byEstimator ?? {}).map(([estimator, r]) =>
    checkReport(r, { estimator, leave: o.leave, fromNeutral: o.fromNeutral, expectedOf: o.expectedOf, dataErrors: o.dataErrors }),
  );
  const endedAt = new Date();
  const wallSeconds = (endedAt.getTime() - startedAt.getTime()) / 1000;
  // `maxRSS` in kilobytes: the process's peak resident memory so far, every thread's
  const peakRssMb = Math.round(process.resourceUsage().maxRSS / 1024);
  progress(`done ${wallSeconds.toFixed(1)} s peak rss ${peakRssMb} MB`);
  const foldsRun = run?.foldsRun ?? 0;
  return {
    leave: o.leave,
    fromNeutral: o.fromNeutral,
    folds: foldsRun,
    sessions: o.sessions.length,
    estimators,
    dataErrors: o.dataErrors,
    meta: {
      rulesVersion: o.chain.rulesVersion,
      threads,
      foldsRun,
      foldsTotal: run?.foldsTotal ?? 0,
      nodeVersion: process.version,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      wallSeconds,
      peakRssMb,
      excluded: o.excluded?.count ?? 0,
      excludeFile: o.excluded?.file ?? null,
    },
  };
}

/** `profiles check --preflight`'s report (CHECKSPEED round 3): printed, and with `--json` written. */
export type CheckPreflightReport = {
  rulesVersion: string;
  /** Stored sessions by session uid + weekend id: every one, the complete ones, the stale ones (complete, another rules version: a rebuild, C61). */
  sessions: { total: number; complete: number; stale: number };
  /** The folds the check would run (held-out sessions or rounds). */
  folds: number;
  /** The estimators in chain order. */
  estimators: string[];
  threads: number;
  availableParallelism: number;
  nodeVersion: string;
  dataDir: string;
  /** The stored sessions `--exclude` left out (0 without it). */
  excluded: number;
};

/** `checkPreflight`'s input: the stored rows (no projection is read, nothing rebuilt), the estimators, the held-out unit, the threads asked (default 1). */
export type CheckPreflightOptions = {
  slices: { repo: CheckRepository; weekendIds: readonly string[]; rulesVersion: string; dataDir: string; trackId?: number };
  estimators: readonly Estimator<unknown>[];
  leave: 'session' | 'round';
  threads?: number;
  /** `--exclude`: the listed sessions left out, as if not stored. */
  exclude?: ExcludeList;
  /** Where a listed session not stored is reported, one line each. */
  err?: (line: string) => void;
};

/**
 * `profiles check --preflight` (CHECKSPEED round 3): what the check would read and run, from the stored rows only (no
 * projection read, nothing rebuilt, nothing fitted); `code` 1 when a session it would read is stale (complete under
 * another rules version: a rebuild, C61, no job for a batch node) or none is complete, else 0.
 */
export async function checkPreflight(o: CheckPreflightOptions): Promise<{ code: 0 | 1; report: CheckPreflightReport }> {
  const [{ availableParallelism }, { finalBasis }, { checkSessions }, { chainOrder }] = await Promise.all([
    import('node:os'),
    import('@pitwall/analysis'),
    import('../../profiles/check/stored-slices.ts'),
    import('@pitwall/engine/readers'),
  ]);
  const { weekendIds, rulesVersion, trackId } = o.slices;
  const { repo, excluded } = await excluding(o.slices.repo, o.exclude, o.err);
  const sessions = new Map<string, StoredSessionRow[]>();
  for (const weekendId of weekendIds) {
    for (const row of repo.sessionsOf(weekendId)) {
      const key = `${row.sessionUid}/${row.weekendId}`;
      sessions.set(key, [...(sessions.get(key) ?? []), row]);
    }
  }
  const onTrack = [...sessions.values()].filter((rows) => trackId === undefined || rows.some((r) => r.trackId === trackId));
  const complete = onTrack.filter((rows) => rows.some((r) => r.complete));
  const stale = complete.filter((rows) => rows.some((r) => r.complete && r.rulesVersion !== rulesVersion));
  // the rounds over every stored row (C62 "Rounds"), each row's final basis from its stored inputs
  const checkRows = [...sessions.values()].flat().map((row) => {
    const { startBasis, decisions } = repo.finalBasisInputs({ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar });
    const player = row.cars.find((c) => c.carId === row.playerCar)?.carKey;
    const earlier = player === undefined ? [] : repo.seatSessionsBefore(row.weekendId, player, row.startedAt).map((r) => ({ ref: { sessionUid: r.sessionUid, weekendId: r.weekendId }, kind: r.kind }));
    return { ref: { sessionUid: row.sessionUid, weekendId: row.weekendId }, playerCar: row.playerCar, laps: 0, kind: row.kind, trackId: row.trackId, complete: row.complete, basis: finalBasis(startBasis, decisions, earlier, row.kind) };
  });
  const plans = checkSessions(checkRows, trackId === undefined ? {} : { track: trackId });
  const folds = o.leave === 'session' ? plans.length : new Set(plans.map((p) => p.round)).size;
  const report: CheckPreflightReport = {
    rulesVersion,
    sessions: { total: onTrack.length, complete: complete.length, stale: stale.length },
    folds,
    estimators: chainOrder(o.estimators).map((e) => e.id),
    threads: o.threads ?? 1,
    availableParallelism: availableParallelism(),
    nodeVersion: process.version,
    dataDir: o.slices.dataDir,
    excluded,
  };
  return { code: stale.length > 0 || complete.length === 0 ? 1 : 0, report };
}

/** The preflight as the CLI prints it. */
function preflightText(r: CheckPreflightReport): string[] {
  return [
    `rules version ${r.rulesVersion}`,
    `data dir ${r.dataDir}`,
    `stored sessions ${r.sessions.total}, complete ${r.sessions.complete}, stale ${r.sessions.stale}${r.sessions.stale > 0 ? ' (a rebuild first: pitwall reprocess)' : ''}`,
    `excluded ${r.excluded}`,
    `folds ${r.folds}`,
    `threads ${r.threads} (available parallelism ${r.availableParallelism})`,
    `node ${r.nodeVersion}`,
    `estimators (${r.estimators.length}, chain order): ${r.estimators.join(', ')}`,
  ];
}

/** `check --all`'s report (M7a): a row set per estimator, as `checkReport` gives it, from one chain run per fold. */
export type CheckAllReport = {
  leave: 'session' | 'round';
  fromNeutral: boolean;
  /** The held-out units (sessions or rounds). */
  folds: number;
  /** The stored sessions read. */
  sessions: number;
  estimators: CheckReport[];
  dataErrors: SliceDataError[];
  /** The run's facts (CHECKSPEED round 3); its only times. */
  meta: CheckAllMeta;
};

/**
 * `check --all`'s work (M7a): the stored slices read as `cliStoredSlices` reads them, with `readStoredSlices`' default
 * association, the final one (M5's `storedAssociation`; review H2, I3); `heldOutChain` over them with a statistics
 * cache in memory (a diagnostic stores nothing, C47; review I11); one `checkReport` per estimator.
 */
export type CheckAllOptions = {
  slices: Omit<ReadStoredSlicesOptions, 'stale' | 'association'> & { dataDir: string; rebuild: (refs: SessionRef[]) => Promise<void>; err: (line: string) => void };
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  /** What each fold thread builds its chain from (`threads` > 1). */
  work?: FoldWork;
  leave: 'session' | 'round';
  fromNeutral: boolean;
  expectedOf: (key: EntryKey) => Expected | undefined;
  /** `--exclude`: the listed sessions left out entirely, as if not stored; one line on `slices.err` per listed session not stored. */
  exclude?: ExcludeList;
} & Pick<CheckRunOptions, 'threads' | 'maxFolds' | 'progress'>;

/** `check --all` over the stored sessions (M7a): read (each made current first, C61), then `runCheckAll`; statistics in memory (a diagnostic stores nothing, C47; review I11). */
export async function checkAll(o: CheckAllOptions): Promise<CheckAllReport> {
  // the final association (readStoredSlices' default with the data dir's corrections; review H2, I3)
  const { slices, excluded } = await excludingSlices(o.slices, o.exclude);
  const { sessions, dataErrors } = await cliStoredSlices(slices);
  return runCheckAll({
    sessions,
    chain: o.chain,
    ...(o.work !== undefined && { work: o.work }),
    leave: o.leave,
    fromNeutral: o.fromNeutral,
    expectedOf: o.expectedOf,
    dataErrors,
    ...(o.threads !== undefined && { threads: o.threads }),
    ...(o.maxFolds !== undefined && { maxFolds: o.maxFolds }),
    ...(o.progress !== undefined && { progress: o.progress }),
    ...(o.exclude !== undefined && { excluded: { count: excluded, file: o.exclude.file } }),
  });
}

/**
 * `repo` without `exclude`'s sessions (`excludingRepo`: as if not stored), one line on `err` per listed session not
 * stored; `repo` as it is without a list.
 */
async function excluding(repo: CheckRepository, exclude: ExcludeList | undefined, err: ((line: string) => void) | undefined): Promise<{ repo: CheckRepository; excluded: number }> {
  if (exclude === undefined) return { repo, excluded: 0 };
  const { excludingRepo, notStoredLine } = await import('../../profiles/check/stored-slices.ts');
  const out = excludingRepo(repo, exclude.sessions);
  for (const r of out.missing) err?.(notStoredLine(r));
  return { repo: out.repo, excluded: out.excluded };
}

/** The stored slices' options with `exclude`'s sessions left out of their repository (`excluding`), a missing one reported on their `err`. */
export async function excludingSlices<S extends { repo: CheckRepository; err: (line: string) => void }>(slices: S, exclude: ExcludeList | undefined): Promise<{ slices: S; excluded: number }> {
  const { repo, excluded } = await excluding(slices.repo, exclude, slices.err);
  return { slices: { ...slices, repo }, excluded };
}

/** `pitwall profiles learn [--from-neutral] [--json <file>]` (M7): fit everything over the complete stored sessions. */
export type LearnOptions = { fromNeutral: boolean; json?: string; exclude?: string };

/**
 * `profiles learn`'s report (M7; the supervisor's learn-all run at the ready marker): the stored sessions read, the run's
 * duration and the process's peak resident memory, and every learned value beside its entry's expected value (`diff` =
 * learned − expected, unknown without either). A diagnostic (C47): it stores nothing; `--json` writes it.
 */
export type LearnAllReport = {
  fromNeutral: boolean;
  /** The stored sessions read; `used` those learned from (an open round's never). */
  sessions: number;
  used: number;
  durationMs: number;
  peakRssBytes: number;
  values: (CheckReportValue & { noData: boolean })[];
  dataErrors: SliceDataError[];
};

/** `learnAll`'s input: the stored slices as `checkAll` reads them, the chain's input without sessions and cache. */
export type LearnAllOptions = Omit<CheckAllOptions, 'leave'>;

/** `profiles learn` over the stored sessions (M7): one chain run, statistics in memory (C47; review I11), nothing saved. */
export async function learnAll(o: LearnAllOptions): Promise<LearnAllReport> {
  const [{ memoryStatsCache, runChain }, { known, unknown }] = await Promise.all([import('../../profiles/learn/chain.ts'), import('@pitwall/domain')]);
  const started = performance.now();
  const { sessions, dataErrors } = await cliStoredSlices((await excludingSlices(o.slices, o.exclude)).slices);
  const used = sessions.filter((s) => !s.open).length;
  // a diagnostic stores nothing: its statistics in memory (C47; review I11)
  const result = sessions.length === 0 ? null : runChain({ ...o.chain, sessions, stats: memoryStatsCache() });
  const noData = new Set<string>(result?.noData ?? []);
  const values: LearnAllReport['values'] = Object.entries(result?.values ?? {}).flatMap(([profile, byKey]) =>
    Object.entries(byKey).map(([key, v]) => {
      const expected = o.expectedOf(key) ?? null;
      const diff = expected === null ? unknown('notApplicable') : v.value.known ? known(v.value.value - expected.value, 0) : v.value;
      return { profile, key, learned: v.value, total: v.total, expected, diff, noData: noData.has(`${profile}|${key}`) };
    }),
  );
  return {
    fromNeutral: o.fromNeutral,
    sessions: sessions.length,
    used,
    durationMs: performance.now() - started,
    // `maxRSS` in kilobytes: the process's peak resident memory so far
    peakRssBytes: process.resourceUsage().maxRSS * 1024,
    values,
    dataErrors,
  };
}

/**
 * `pitwall profiles closure [--track id] [--json out] [--threads n] [--max-folds n] [--exclude <file>]` (race model Plan 2
 * Task X1; R36, R50, R56; CLOSURETHREADS: its folds on n worker threads, default 1; only the first n rounds).
 */
export type ClosureOptions = { track?: number; json?: string; threads?: number; maxFolds?: number; exclude?: string };

/**
 * `profiles closure`'s report (X1): per window kind and track, and per window kind and race-length setting pooled across
 * tracks, the mean residual ± SE (`closureSummary`), each session's rows from values learned on the other rounds.
 */
export type ClosureReport = {
  /** The stored sessions read. */
  sessions: number;
  /** The held-out rounds. */
  folds: number;
  rows: number;
  summary: ClosureSummary;
  dataErrors: SliceDataError[];
};

/**
 * `profiles closure` over the stored sessions (X1): per round, M7a's chain on every other round's sessions
 * (leave-round-out; a value the fold holds none of is its declared default, as `heldOutChain` reads it), then each of
 * the round's sessions closed against those values (`learnedModel`: C1's lap values, C2's stop cost) window by window,
 * the level nuisance (`session-levels.base`) at the session's own value over its round's earlier sessions and itself,
 * every term a window tests at the fold's value (`closureFolds`; CLOSURELEVEL option a, CHECKEARLY).
 * Statistics in memory (C47; review I11): a diagnostic stores nothing.
 */
export async function closureAll(o: LearnAllOptions & Pick<ClosureRunOptions, 'threads' | 'maxFolds' | 'progress'>): Promise<ClosureReport> {
  const { LEVELS_ID } = await import('@pitwall/analysis');
  const { sessions, dataErrors } = await cliStoredSlices((await excludingSlices(o.slices, o.exclude)).slices);
  return runClosureAll({
    sessions,
    ...(o.work !== undefined && { work: o.work }),
    chain: o.chain,
    levels: [LEVELS_ID],
    dataErrors,
    ...(o.threads !== undefined && { threads: o.threads }),
    ...(o.maxFolds !== undefined && { maxFolds: o.maxFolds }),
    ...(o.progress !== undefined && { progress: o.progress }),
  });
}

/**
 * `profiles closure` over sessions already read (CLOSURETHREADS; as `runCheckAll` for the check): the folds (the first
 * `maxFolds` rounds in `closureFolds`' order when given) on `threads` worker threads (default 1), each thread building
 * the chain from `work`; `levels` the estimators held at the held session's own value (the CLI's: `session-levels.levels`);
 * one progress line per finished fold on `progress` (the CLI's stderr), never in the report. The report's `sessions`
 * counts the stored sessions read, its `folds` the folds run (supervisor ruling Q1 a); statistics in memory (C47).
 */
export type ClosureRunOptions = {
  sessions: readonly ChainSession[];
  /** What each fold thread builds its chain from; needed with more than one thread. */
  work?: FoldWork;
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  levels: readonly string[];
  dataErrors: SliceDataError[];
  threads?: number;
  maxFolds?: number;
  progress?: (line: string) => void;
};

export async function runClosureAll(o: ClosureRunOptions): Promise<ClosureReport> {
  const [{ sessionName }, { closureFoldsOnThreads }, { closureSummary }] = await Promise.all([
    import('../../profiles/learn/chain.ts'),
    import('../../profiles/check/closure.ts'),
    import('@pitwall/analysis'),
  ]);
  const progress = o.progress ?? (() => {});
  const names = new Set(o.sessions.map((s) => sessionName(s.ref)));
  const run =
    o.sessions.length === 0
      ? undefined
      : await closureFoldsOnThreads({
          chain: o.chain,
          ...(o.work !== undefined && { work: o.work }),
          sessions: o.sessions,
          levels: o.levels,
          threads: o.threads ?? 1,
          ...(o.maxFolds !== undefined && { maxFolds: o.maxFolds }),
          onFold: (d) => progress(`fold ${d.index + 1}/${d.of} ${d.held} ${d.seconds.toFixed(1)} s rss ${d.rssMb} MB thread ${d.thread}`),
        });
  const closed = run?.sessions ?? [];
  return { sessions: names.size, folds: run?.foldsRun ?? 0, rows: closed.reduce((n, s) => n + s.rows.length, 0), summary: closureSummary(closed), dataErrors: o.dataErrors };
}

/** `closure` with its flags; a usage error for any other. */
export function parseClosureArgs(positionals: readonly string[], values: ProfilesValues): ClosureOptions {
  const [verb, ...extra] = positionals;
  if (verb !== 'closure') throw new UsageError(`expected profiles closure, got "${verb ?? ''}"`);
  if (extra.length > 0) throw new UsageError(`profiles closure takes no argument, got "${extra.join(' ')}"`);
  if (values.track !== undefined && !/^\d+$/.test(values.track)) throw new UsageError(`--track is a track id (a whole number), got "${values.track}"`);
  return {
    ...(values.track !== undefined && { track: Number(values.track) }),
    ...(values.json !== undefined && { json: values.json }),
    ...(values.threads !== undefined && { threads: wholeNumber('--threads', values.threads) }),
    ...(values['max-folds'] !== undefined && { maxFolds: wholeNumber('--max-folds', values['max-folds']) }),
    ...(values.exclude !== undefined && { exclude: values.exclude }),
  };
}

/** `learn` with its flags; a usage error for any other. */
export function parseLearnArgs(positionals: readonly string[], values: ProfilesValues): LearnOptions {
  const [verb, ...extra] = positionals;
  if (verb !== 'learn') throw new UsageError(`expected profiles learn, got "${verb ?? ''}"`);
  if (extra.length > 0) throw new UsageError(`profiles learn takes no argument, got "${extra.join(' ')}"`);
  return { fromNeutral: values['from-neutral'] === true, ...(values.json !== undefined && { json: values.json }), ...(values.exclude !== undefined && { exclude: values.exclude }) };
}

/** `check <estimatorId>` or `check --all` with its flags (`--leave` defaults to `session`); a usage error otherwise. */
export function parseCheckArgs(positionals: readonly string[], values: ProfilesValues): CheckOptions {
  const [verb, estimator, ...extra] = positionals;
  if (verb !== 'check') throw new UsageError(verb === undefined ? 'profiles needs a command: check' : `unknown profiles command "${verb}"`);
  const all = values.all === true;
  if (all && estimator !== undefined) throw new UsageError(`profiles check --all takes no estimator id, got "${estimator}"`);
  if (!all && (estimator === undefined || estimator === '')) throw new UsageError('profiles check needs an estimator id (or --all)');
  if (extra.length > 0) throw new UsageError(`profiles check takes one estimator id, got also "${extra.join(' ')}"`);
  const leave = values.leave ?? 'session';
  if (leave !== 'session' && leave !== 'round') throw new UsageError(`--leave is session or round, got "${leave}"`);
  if (values.track !== undefined && !/^\d+$/.test(values.track)) throw new UsageError(`--track is a track id (a whole number), got "${values.track}"`);
  const rest = {
    leave,
    ...(values.track !== undefined && { track: Number(values.track) }),
    fromNeutral: values['from-neutral'] === true,
    ...(values.json !== undefined && { json: values.json }),
    ...(values.against !== undefined && { against: values.against }),
    ...(values.threads !== undefined && { threads: wholeNumber('--threads', values.threads) }),
    ...(values.preflight === true && { preflight: true }),
    ...(values['max-folds'] !== undefined && { maxFolds: wholeNumber('--max-folds', values['max-folds']) }),
    ...(values.exclude !== undefined && { exclude: values.exclude }),
  } as const;
  return all ? { all: true, ...rest } : { estimator: estimator as string, ...rest };
}

/** A flag's whole number ≥ 1; a usage error otherwise (C3: reported as a value by `main`). */
export function wholeNumber(flag: string, text: string): number {
  if (!/^[1-9]\d*$/.test(text)) throw new UsageError(`${flag} is a whole number ≥ 1, got "${text}"`);
  return Number(text);
}

/** The registered estimator `id`; a usage error naming the registered ids otherwise. */
export function findEstimator(id: string, estimators: readonly Estimator<unknown>[]): Estimator<unknown> {
  const found = estimators.find((e) => e.id === id);
  if (found !== undefined) return found;
  const ids = estimators.map((e) => e.id).sort();
  throw new UsageError(`no estimator "${id}"; registered: ${ids.length === 0 ? 'none' : ids.join(', ')}`);
}

/**
 * The sessions of an `--exclude <file>` (`{ note?, sessions: [{ sessionUid, weekendId }, …] }`), in the file's order; a
 * file that cannot be read or is not of that shape is a usage error naming `--exclude` (C3).
 */
export function readExcludeFile(path: string): SessionRef[] {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new UsageError(`--exclude ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const shape = `--exclude ${path}: not { note?, sessions: [{ sessionUid, weekendId }, …] }`;
  if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new UsageError(shape);
  const sessions = (json as Record<string, unknown>)['sessions'];
  if (!Array.isArray(sessions)) throw new UsageError(shape);
  return sessions.map((entry: unknown, i): SessionRef => {
    const e = typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? (entry as Record<string, unknown>) : {};
    const { sessionUid, weekendId } = e;
    if (typeof sessionUid !== 'string' || typeof weekendId !== 'string') throw new UsageError(`${shape}: entry ${i}`);
    return { sessionUid, weekendId };
  });
}

/** `--exclude <file>` read (a usage error when malformed), or none without it. */
export const excludeListOf = (path: string | undefined): ExcludeList | undefined => (path === undefined ? undefined : { file: path, sessions: readExcludeFile(path) });

/** Today's numbers of `--against <file>`: `{ meanAbs?, coverage80? }`. */
function readAgainst(path: string): TodaysNumbers {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new UsageError(`--against ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new UsageError(`--against ${path}: not an object { meanAbs?, coverage80? }`);
  const out: TodaysNumbers = {};
  for (const name of ['meanAbs', 'coverage80'] as const) {
    const v = (json as Record<string, unknown>)[name];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new UsageError(`--against ${path}: ${name} is not a number`);
    out[name] = v;
  }
  return out;
}

/**
 * The stored slices a diagnostic CLI (`profiles check|learn`, `score`) reads (handoff Q6 b; C61 "one rebuild service"):
 * beside a bridge (`bridgeHolds(dataDir)`) it rebuilds nothing, reads the current sessions and lists each stale one it
 * skipped on `err`; without one each stale session is made current through `rebuild` (the CLI's own rebuild) first.
 */
export async function cliStoredSlices(
  o: Omit<ReadStoredSlicesOptions, 'stale'> & { dataDir: string; rebuild: (refs: SessionRef[]) => Promise<void>; err: (line: string) => void },
): Promise<StoredSliceSet> {
  const { dataDir, rebuild, err, ...read } = o;
  const [{ bridgeHolds, bridgeLockPath, holdBridgeLock }, { readStoredSlices }] = await Promise.all([import('../../profiles/data-lock.ts'), import('../../profiles/slices.ts')]);
  const holder = bridgeHolds(dataDir);
  // Its own rebuild holds the data dir (C61 "one rebuild service"): the lock is taken at the first stale session it
  // rebuilds (a read with nothing stale takes none) and released once the read is done, also when it fails.
  let release: (() => void) | undefined;
  const heldRebuild = async (refs: SessionRef[]): Promise<void> => {
    release ??= holdBridgeLock(dataDir);
    await rebuild(refs);
  };
  let set: StoredSliceSet;
  try {
    // the data dir's correction files give each session its final association (readStoredSlices' default; review H2, I3)
    set = await readStoredSlices({ ...read, dataDir, stale: holder === null ? { wait: heldRebuild } : 'skip' });
  } finally {
    release?.();
  }
  if (holder !== null) {
    const stale = set.skipped.filter((s) => s.why === 'stale');
    if (stale.length > 0) err(`pitwall: a bridge holds the data dir (${bridgeLockPath(dataDir)}, pid ${holder.pid}): nothing rebuilt beside it; ${stale.length} stale stored sessions skipped:`);
    for (const s of stale) err(`  ${s.ref.sessionUid}/${s.ref.weekendId}`);
  }
  return set;
}

/**
 * `profiles learn` (M7; Q4 a; supervisor ruling Q2 a): every registered estimator in one chain run over the complete
 * stored sessions (`learnAll`), the report printed, `--json` written. A diagnostic (C47): it never saves; beside a
 * bridge it refuses (the store is the bridge's, review B4: learn through the running bridge).
 */
async function learn(o: LearnOptions, exclude: ExcludeList | undefined, io: CliIo): Promise<number> {
  const { bridgeHolds, bridgeLockPath } = await import('../../profiles/data-lock.ts');
  const root = dataRoot(io.env);
  const holder = bridgeHolds(root);
  if (holder !== null) {
    io.err(`pitwall: a bridge holds the data dir ${root} (${bridgeLockPath(root)}, pid ${holder.pid}): profiles learn never saves beside it; learn through the running bridge`);
    return 1;
  }
  return overStored({ fromNeutral: o.fromNeutral, ...(exclude !== undefined && { exclude }) }, io, async (input) => {
    const report = await learnAll(input);
    io.out(`${report.sessions} stored sessions read, ${report.used} learned from, ${report.values.length} values in ${(report.durationMs / 1000).toFixed(1)} s, peak memory ${(report.peakRssBytes / 2 ** 20).toFixed(0)} MiB (nothing saved)`);
    for (const v of report.values) {
      const learned = v.learned.known ? v.learned.value.toFixed(4) : `unknown (${v.learned.reason})`;
      const expected = v.expected === null ? 'none' : `${v.expected.value}${v.expected.spread === undefined ? '' : ` ± ${v.expected.spread}`} (${v.expected.source})`;
      io.out(`  ${v.profile}  ${v.key}  ${learned} ± ${v.total.toFixed(4)}${v.noData ? '  noData' : ''}  expected ${expected}  diff ${v.diff.known ? v.diff.value.toFixed(4) : '—'}`);
    }
    if (o.json !== undefined) writeFileSync(o.json, `${JSON.stringify(report, null, 2)}\n`);
    return 0;
  });
}

/** One cell's numbers: n, mean ± SE, and against the field (n, mean ± SE; — with none). */
const cellText = (c: ClosureStat): string =>
  `n ${c.n}  ${c.meanMs.toFixed(0)} ± ${c.seMs.toFixed(0)} ms  field n ${c.fieldN}  ${c.fieldMeanMs.known && c.fieldSeMs.known ? `${c.fieldMeanMs.value.toFixed(0)} ± ${c.fieldSeMs.value.toFixed(0)} ms` : '—'}`;

/**
 * `profiles closure` from the CLI (X1): over the complete stored sessions (`overStored`, declared defaults as priors),
 * leave-round-out; the cells printed, `--json` written. A diagnostic (C47): it stores and publishes nothing, writes no
 * sidecar; beside a bridge it rebuilds nothing (`cliStoredSlices`).
 */
async function closureRun(o: ClosureOptions, io: CliIo): Promise<number> {
  const exclude = excludeListOf(o.exclude);
  return overStored({ fromNeutral: false, ...(o.track !== undefined && { track: o.track }), ...(exclude !== undefined && { exclude }) }, io, async (input) => {
    // progress on stderr only: stdout and --json stay the report (as the check's, CHECKSPEED round 3)
    const report = await closureAll({
      ...input,
      ...(o.threads !== undefined && { threads: o.threads }),
      ...(o.maxFolds !== undefined && { maxFolds: o.maxFolds }),
      progress: (line) => io.err(line),
    });
    io.out(`${report.sessions} stored sessions read${o.track === undefined ? '' : ` on track ${o.track}`}, ${report.folds} rounds held out, ${report.rows} windows closed`);
    io.out('by window kind and track:');
    for (const c of report.summary.byTrack) io.out(`  ${c.kind}  ${c.track}  ${cellText(c)}`);
    io.out('by window kind and race-length setting (every track):');
    for (const c of report.summary.bySetting) io.out(`  ${c.kind}  ${c.raceLength}  ${cellText(c)}`);
    if (o.json !== undefined) writeFileSync(o.json, `${JSON.stringify(report, null, 2)}\n`);
    return 0;
  });
}

/**
 * `check --all` from the CLI (M7a): every registered estimator in chain order over the complete stored sessions
 * (`overStored`); the report per estimator printed, `--json` written. A diagnostic (C47): nothing stored.
 */
async function runAll(o: Extract<CheckOptions, { all: true }>, exclude: ExcludeList | undefined, io: CliIo): Promise<number> {
  const { reportText } = await import('../../profiles/check/report.ts');
  if (o.preflight === true) return preflightRun(o, exclude, io);
  return overStored({ fromNeutral: o.fromNeutral, ...(o.track !== undefined && { track: o.track }), ...(exclude !== undefined && { exclude }) }, io, async (input) => {
    // progress on stderr only: stdout and --json stay the report (CHECKSPEED round 3)
    const report = await checkAll({
      ...input,
      leave: o.leave,
      ...(o.threads !== undefined && { threads: o.threads }),
      ...(o.maxFolds !== undefined && { maxFolds: o.maxFolds }),
      progress: (line) => io.err(line),
    });
    io.out(`${report.sessions} stored sessions read${o.track === undefined ? '' : ` on track ${o.track}`}, ${report.meta.foldsRun} of ${report.meta.foldsTotal} folds (leave one ${o.leave} out), ${report.meta.threads} threads, ${report.meta.wallSeconds.toFixed(1)} s, peak rss ${report.meta.peakRssMb} MB`);
    for (const r of report.estimators) io.out(`${reportText(r)}\n`);
    if (o.json !== undefined) writeFileSync(o.json, `${JSON.stringify(report, null, 2)}\n`);
    return 0;
  });
}

/**
 * The chain's input over the complete stored sessions as the diagnostic CLIs read them (`check --all`, `learn`): every
 * registered estimator, its priors every value's declared default (C86; `fromNeutral`: each entry's neutral start, a
 * game-stated one kept), its exclusions the profile files'; the CLI's own rebuild for a stale session (never beside a
 * bridge, C61); `exclude`'s sessions left out as if not stored. `use` gets it; the database and the rebuild are closed
 * after. Without a database: a line on `io.err`, 1.
 */
export async function overStored(o: { fromNeutral: boolean; track?: number; exclude?: ExcludeList }, io: CliIo, use: (input: Omit<CheckAllOptions, 'leave'>) => Promise<number>): Promise<number> {
  const [{ openDatabase }, { rulesVersion, SOURCE_ROOT }, { WeekendRepository }, tracks, { StaleSessions }, { registryChain }] = await Promise.all([
    import('../../storage/db.ts'),
    import('../../storage/rules-version.ts'),
    import('../../storage/weekend-repository.ts'),
    import('../../track-files/load.ts'),
    import('../rebuild-database.ts'),
    import('../../profiles/check/registry-chain.ts'),
  ]);
  const root = dataRoot(io.env);
  const dbPath = join(root, 'pitwall.db');
  if (!existsSync(dbPath)) {
    io.err(`pitwall: no database at ${dbPath}: no stored sessions to read`);
    return 1;
  }
  const warn = (text: string): void => io.err(`pitwall: ${text}`);
  const db = openDatabase(dbPath);
  let stale: InstanceType<typeof StaleSessions> | undefined;
  try {
    const version = await rulesVersion(SOURCE_ROOT);
    // the registry's chain over the data dir, and what a fold thread builds the same chain from (`chainWork`)
    const args = { dataDir: root, rulesVersion: version, fromNeutral: o.fromNeutral };
    const { chain, config, expectedOf } = registryChain({ ...args, warn });
    const work: FoldWork = { moduleHref: new URL('../../profiles/check/registry-chain.ts', import.meta.url).href, args };
    const repo = new WeekendRepository(db, { rulesVersion: version, log: cliLogger(io, 'warn') });
    const rebuild = async (refs: SessionRef[]): Promise<void> => {
      stale ??= new StaleSessions(db, config, io, version);
      for (const ref of refs) {
        for (const row of repo.sessionsOf(ref.weekendId)) {
          if (row.sessionUid === ref.sessionUid && row.complete && row.rulesVersion !== version) await stale.rebuild(row);
        }
      }
    };
    return await use({
      slices: {
        repo,
        weekendIds: repo.weekendIds(),
        track: (row) => (row.pwrecPath === null ? tracks.loadTrackFile(row.trackId, tracks.TRACKS_DIR) : tracks.recordingTrack(row.pwrecPath, row.trackId, tracks.TRACKS_DIR)),
        ...(o.track !== undefined && { trackId: o.track }),
        warn,
        rulesVersion: version,
        dataDir: root,
        rebuild,
        err: (line) => io.err(line),
      },
      chain,
      work,
      fromNeutral: o.fromNeutral,
      expectedOf,
      ...(o.exclude !== undefined && { exclude: o.exclude }),
    });
  } finally {
    await stale?.close();
    db.close();
  }
}

/**
 * `profiles check --preflight` from the CLI (CHECKSPEED round 3): over the stored rows only (nothing read from a log,
 * nothing rebuilt, nothing fitted), every registered estimator with `--all`, else the one named (supervisor ruling Q2
 * a); printed, `--json` written; exit 1 when a session it would read is stale or none is complete.
 */
async function preflightRun(o: CheckOptions, exclude: ExcludeList | undefined, io: CliIo): Promise<number> {
  const [{ FEATURES }, { openDatabase }, { rulesVersion, SOURCE_ROOT }, { WeekendRepository }] = await Promise.all([
    import('../../features/index.generated.ts'),
    import('../../storage/db.ts'),
    import('../../storage/rules-version.ts'),
    import('../../storage/weekend-repository.ts'),
  ]);
  const registered = FEATURES.flatMap((f) => f.estimators ?? []);
  const estimators = o.all === true ? registered : [findEstimator(o.estimator, registered)];
  const root = dataRoot(io.env);
  const dbPath = join(root, 'pitwall.db');
  if (!existsSync(dbPath)) {
    io.err(`pitwall: no database at ${dbPath}: no stored sessions to read`);
    return 1;
  }
  const db = openDatabase(dbPath);
  try {
    const version = await rulesVersion(SOURCE_ROOT);
    const repo = new WeekendRepository(db, { rulesVersion: version, log: cliLogger(io, 'warn') });
    const { code, report } = await checkPreflight({
      slices: { repo, weekendIds: repo.weekendIds(), rulesVersion: version, dataDir: root, ...(o.track !== undefined && { trackId: o.track }) },
      estimators,
      leave: o.leave,
      ...(o.threads !== undefined && { threads: o.threads }),
      ...(exclude !== undefined && { exclude }),
      err: (line) => io.err(line),
    });
    for (const line of preflightText(report)) io.out(line);
    if (o.json !== undefined) writeFileSync(o.json, `${JSON.stringify(report, null, 2)}\n`);
    if (report.sessions.stale > 0) io.err(`pitwall: ${report.sessions.stale} stale stored sessions: rebuild them first (pitwall reprocess; it needs the recordings), then run the check`);
    if (report.sessions.complete === 0) io.err('pitwall: no complete stored session: nothing to check');
    return code;
  } finally {
    db.close();
  }
}

/** Every profile an association names for a role. */
const profilesOf = (a: Association): ProfileId[] =>
  [a.track, ...a.car, ...Object.values(a.tyre), ...a.aiDriver, ...a.humanDriver].filter((p): p is ProfileId => p !== null);

export async function run(positionals: string[], values: ProfilesValues, io: CliIo): Promise<number> {
  if (positionals[0] === 'learn') {
    const o = parseLearnArgs(positionals, values);
    return learn(o, excludeListOf(o.exclude), io);
  }
  if (positionals[0] === 'closure') return closureRun(parseClosureArgs(positionals, values), io);
  const o = parseCheckArgs(positionals, values);
  // the list read first: a malformed one is a usage error before anything is opened (C3)
  const exclude = excludeListOf(o.exclude);
  if (o.preflight === true) return preflightRun(o, exclude, io);
  if (o.all === true) return runAll(o, exclude, io);
  const against = o.against === undefined ? undefined : readAgainst(o.against);
  const [
    { ALL_ENTRIES, entryOf, neutralOf, ZERO_POINTS },
    { FEATURES },
    { loadFeatureConfig },
    { openDatabase },
    { rulesVersion, SOURCE_ROOT },
    { WeekendRepository },
    tracks,
    { StaleSessions },
    { committedTrackFiles, declaredValue, holds, POPULATION_IDS },
    { ratingsFor },
    { heldOut, startValues },
    { checkReport, reportText },
    { readProfiles, resolvedOf },
    { fileStatedOf },
  ] = await Promise.all([
    import('@pitwall/analysis'),
    import('../../features/index.generated.ts'),
    import('../../feature-config.ts'),
    import('../../storage/db.ts'),
    import('../../storage/rules-version.ts'),
    import('../../storage/weekend-repository.ts'),
    import('../../track-files/load.ts'),
    import('../rebuild-database.ts'),
    import('../../profiles/defaults.ts'),
    import('../../ratings-files/load.ts'),
    import('../../profiles/check/held-out.ts'),
    import('../../profiles/check/report.ts'),
    import('../../profiles/check/resolved.ts'),
    import('../../profiles/check/registry-chain.ts'),
  ]);
  const estimator = findEstimator(o.estimator, FEATURES.flatMap((f) => f.estimators ?? []));
  const root = dataRoot(io.env);
  const dbPath = join(root, 'pitwall.db');
  if (!existsSync(dbPath)) {
    io.err(`pitwall: no database at ${dbPath}: no stored sessions to check`);
    return 1;
  }
  const warn = (text: string): void => io.err(`pitwall: ${text}`);
  const db = openDatabase(dbPath);
  try {
    const version = await rulesVersion(SOURCE_ROOT);
    const config = loadFeatureConfig(root, FEATURES);
    // The CLI's own rebuild service, made only when a stale session is to be rebuilt (never beside a bridge, C61).
    let stale: InstanceType<typeof StaleSessions> | undefined;
    try {
      const repo = new WeekendRepository(db, { rulesVersion: version, log: cliLogger(io, 'warn') });
      const rebuild = async (refs: SessionRef[]): Promise<void> => {
        stale ??= new StaleSessions(db, config, io, version);
        for (const ref of refs) {
          for (const row of repo.sessionsOf(ref.weekendId)) {
            if (row.sessionUid === ref.sessionUid && row.complete && row.rulesVersion !== version) await stale.rebuild(row);
          }
        }
      };
      const { sessions, dataErrors } = await cliStoredSlices({
        // `--exclude`: the listed sessions as if not stored
        repo: (await excluding(repo, exclude, io.err)).repo,
        weekendIds: repo.weekendIds(),
        track: (row) => (row.pwrecPath === null ? tracks.loadTrackFile(row.trackId, tracks.TRACKS_DIR) : tracks.recordingTrack(row.pwrecPath, row.trackId, tracks.TRACKS_DIR)),
        ...(o.track !== undefined && { trackId: o.track }),
        warn,
        rulesVersion: version,
        dataDir: root,
        rebuild,
        err: (line) => io.err(line),
      });

      // The values it reads and fixes, as resolved; with --from-neutral its own entries (its τ entries included) at their neutral start.
      const ids = new Set<ProfileId>([...POPULATION_IDS, ...sessions.flatMap((s) => profilesOf(s.slice.association as Association))]);
      const sources = {
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        tracks: committedTrackFiles(tracks.TRACKS_DIR, (trackId, dir) => tracks.loadTrackFile(trackId, dir)),
        ratings: ratingsFor(null).file,
      };
      const resolved = resolvedOf(ids, readProfiles(root, ALL_ENTRIES, warn), sources);
      const own = new Set([...estimator.entries, ...ALL_ENTRIES.filter((e) => e.estimator === estimator.id).map((e) => e.key)]);
      const read = startValues(resolved, {
        fromNeutral: o.fromNeutral,
        neutralOf: (key) => (own.has(key) ? neutralOf(key) : undefined),
        // a file-stated entry (R85): the value a committed track file states for the profile, the entry's range
        fileValueOf: (profile, key) => {
          const e = entryOf(key);
          return e === undefined || !holds(e, profile) ? undefined : fileStatedOf(profile, declaredValue(e, profile, sources));
        },
        rangeOf: (key) => entryOf(key)?.range,
      });

      const result = heldOut(estimator, sessions, o.leave, read, { config, hyper: LEARN_HYPER_DEFAULTS });
      const report = checkReport(result, {
        estimator: estimator.id,
        leave: o.leave,
        fromNeutral: o.fromNeutral,
        expectedOf: (key) => entryOf(key)?.expected,
        ...(against !== undefined && { against }),
        dataErrors,
      });
      io.out(`${sessions.length} stored sessions read${o.track === undefined ? '' : ` on track ${o.track}`}, ${sessions.filter((s) => s.open).length} of open rounds (predicted, never learned from)`);
      io.out(reportText(report));
      if (o.json !== undefined) writeFileSync(o.json, `${JSON.stringify(report, null, 2)}\n`);
      return 0;
    } finally {
      await stale?.close();
    }
  } finally {
    db.close();
  }
}

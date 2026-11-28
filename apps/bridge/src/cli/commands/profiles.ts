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
import { cliLogger, dataRoot, type CliIo } from '../io.ts';
import { UsageError } from '../usage.ts';

/**
 * The options of `pitwall profiles check`: one estimator's check (`estimator`), or with `all` (`check --all`, race model
 * Plan 2 Task M7a) every registered estimator in chain order, one chain run per fold.
 */
export type CheckOptions =
  | { estimator: string; all?: undefined; leave: 'session' | 'round'; track?: number; fromNeutral: boolean; json?: string; against?: string; threads?: number; preflight?: boolean; maxFolds?: number }
  | { estimator?: undefined; all: true; leave: 'session' | 'round'; track?: number; fromNeutral: boolean; json?: string; against?: string; threads?: number; preflight?: boolean; maxFolds?: number };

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
};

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
};

/**
 * `check --all` over sessions already read (CHECKSPEED round 3): the full chain once, then the folds (the first
 * `maxFolds` in the check's fold order when given) on `threads` worker threads (default 1), each thread building the
 * chain from `work`; a progress line per finished stage on `progress` (the CLI's stderr); the report with its `meta`.
 */
export type CheckRunOptions = {
  sessions: readonly ChainSession[];
  work: FoldWork;
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  leave: 'session' | 'round';
  fromNeutral: boolean;
  expectedOf: (key: EntryKey) => Expected | undefined;
  dataErrors: SliceDataError[];
  threads?: number;
  maxFolds?: number;
  progress?: (line: string) => void;
};

/** Type-only stub of the test phase (CHECKSPEED round 3). */
export declare function runCheckAll(o: CheckRunOptions): Promise<CheckAllReport>;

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
};

/** `checkPreflight`'s input: the stored rows (no projection is read, nothing rebuilt), the estimators, the held-out unit, the threads asked (default 1). */
export type CheckPreflightOptions = {
  slices: { repo: CheckRepository; weekendIds: readonly string[]; rulesVersion: string; dataDir: string; trackId?: number };
  estimators: readonly Estimator<unknown>[];
  leave: 'session' | 'round';
  threads?: number;
};

/** Type-only stub of the test phase (CHECKSPEED round 3): `code` 1 when a session it would read is stale or none is complete, else 0. */
export declare function checkPreflight(o: CheckPreflightOptions): Promise<{ code: 0 | 1; report: CheckPreflightReport }>;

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
  /** The run's facts (CHECKSPEED round 3); optional only in the test phase's stub. */
  meta?: CheckAllMeta;
};

/**
 * `check --all`'s work (M7a): the stored slices read as `cliStoredSlices` reads them, with `readStoredSlices`' default
 * association, the final one (M5's `storedAssociation`; review H2, I3); `heldOutChain` over them with a statistics
 * cache in memory (a diagnostic stores nothing, C47; review I11); one `checkReport` per estimator.
 */
export type CheckAllOptions = {
  slices: Omit<ReadStoredSlicesOptions, 'stale' | 'association'> & { dataDir: string; rebuild: (refs: SessionRef[]) => Promise<void>; err: (line: string) => void };
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  leave: 'session' | 'round';
  fromNeutral: boolean;
  expectedOf: (key: EntryKey) => Expected | undefined;
};

/** `check --all` over the stored sessions (M7a). */
export async function checkAll(o: CheckAllOptions): Promise<CheckAllReport> {
  const [{ heldOutChain }, { checkReport }, { memoryStatsCache }] = await Promise.all([
    import('../../profiles/check/held-out.ts'),
    import('../../profiles/check/report.ts'),
    import('../../profiles/learn/chain.ts'),
  ]);
  // the final association (readStoredSlices' default with the data dir's corrections; review H2, I3)
  const { sessions, dataErrors } = await cliStoredSlices(o.slices);
  if (sessions.length === 0) return { leave: o.leave, fromNeutral: o.fromNeutral, folds: 0, sessions: 0, estimators: [], dataErrors };
  // a diagnostic stores nothing: its statistics in memory (C47; review I11)
  const result = heldOutChain({ ...o.chain, sessions, stats: memoryStatsCache() }, o.leave);
  const estimators = Object.entries(result.byEstimator).map(([estimator, r]) =>
    checkReport(r, { estimator, leave: o.leave, fromNeutral: o.fromNeutral, expectedOf: o.expectedOf, dataErrors }),
  );
  return { leave: o.leave, fromNeutral: o.fromNeutral, folds: result.folds, sessions: sessions.length, estimators, dataErrors };
}

/** `pitwall profiles learn [--from-neutral] [--json <file>]` (M7): fit everything over the complete stored sessions. */
export type LearnOptions = { fromNeutral: boolean; json?: string };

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
  const { sessions, dataErrors } = await cliStoredSlices(o.slices);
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

/** `pitwall profiles closure [--track id] [--json out]` (race model Plan 2 Task X1; R36, R50, R56). */
export type ClosureOptions = { track?: number; json?: string };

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
 * the round's sessions closed against those values (`learnedModel`: C1's lap values, C2's stop cost) window by window.
 * Statistics in memory (C47; review I11): a diagnostic stores nothing.
 */
export async function closureAll(o: LearnAllOptions): Promise<ClosureReport> {
  const [{ memoryStatsCache, runChain, sessionName }, { closure, closureSummary, learnedModel, windowsOf }] = await Promise.all([
    import('../../profiles/learn/chain.ts'),
    import('@pitwall/analysis'),
  ]);
  const { sessions: read, dataErrors } = await cliStoredSlices(o.slices);
  const seen = new Set<string>();
  const sessions = read.filter((s) => {
    const name = sessionName(s.ref);
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const stats = memoryStatsCache();
  const rounds = new Map<string, typeof sessions>();
  for (const s of sessions) rounds.set(s.round, [...(rounds.get(s.round) ?? []), s]);
  const keys = o.chain.entries.map((e) => e.key);
  const closed: { slice: (typeof sessions)[number]['slice']; rows: ReturnType<typeof closure> }[] = [];
  for (const members of rounds.values()) {
    const training = sessions.filter((s) => !members.includes(s));
    const fold = training.some((s) => !s.open) ? runChain({ ...o.chain, sessions: training, stats }) : undefined;
    const readValue = (profile: ProfileId, key: EntryKey) => fold?.values[profile]?.[key] ?? o.chain.declared(profile, key);
    for (const m of members) {
      const model = learnedModel(m.slice, readValue, keys);
      closed.push({ slice: m.slice, rows: closure(m.slice, model.values, model.stop, windowsOf(m.slice.projection)) });
    }
  }
  return { sessions: sessions.length, folds: rounds.size, rows: closed.reduce((n, s) => n + s.rows.length, 0), summary: closureSummary(closed), dataErrors };
}

/** `closure` with its flags; a usage error for any other. */
export function parseClosureArgs(positionals: readonly string[], values: ProfilesValues): ClosureOptions {
  const [verb, ...extra] = positionals;
  if (verb !== 'closure') throw new UsageError(`expected profiles closure, got "${verb ?? ''}"`);
  if (extra.length > 0) throw new UsageError(`profiles closure takes no argument, got "${extra.join(' ')}"`);
  if (values.track !== undefined && !/^\d+$/.test(values.track)) throw new UsageError(`--track is a track id (a whole number), got "${values.track}"`);
  return { ...(values.track !== undefined && { track: Number(values.track) }), ...(values.json !== undefined && { json: values.json }) };
}

/** `learn` with its flags; a usage error for any other. */
export function parseLearnArgs(positionals: readonly string[], values: ProfilesValues): LearnOptions {
  const [verb, ...extra] = positionals;
  if (verb !== 'learn') throw new UsageError(`expected profiles learn, got "${verb ?? ''}"`);
  if (extra.length > 0) throw new UsageError(`profiles learn takes no argument, got "${extra.join(' ')}"`);
  return { fromNeutral: values['from-neutral'] === true, ...(values.json !== undefined && { json: values.json }) };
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
  } as const;
  return all ? { all: true, ...rest } : { estimator: estimator as string, ...rest };
}

/** The registered estimator `id`; a usage error naming the registered ids otherwise. */
export function findEstimator(id: string, estimators: readonly Estimator<unknown>[]): Estimator<unknown> {
  const found = estimators.find((e) => e.id === id);
  if (found !== undefined) return found;
  const ids = estimators.map((e) => e.id).sort();
  throw new UsageError(`no estimator "${id}"; registered: ${ids.length === 0 ? 'none' : ids.join(', ')}`);
}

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
async function learn(o: LearnOptions, io: CliIo): Promise<number> {
  const { bridgeHolds, bridgeLockPath } = await import('../../profiles/data-lock.ts');
  const root = dataRoot(io.env);
  const holder = bridgeHolds(root);
  if (holder !== null) {
    io.err(`pitwall: a bridge holds the data dir ${root} (${bridgeLockPath(root)}, pid ${holder.pid}): profiles learn never saves beside it; learn through the running bridge`);
    return 1;
  }
  return overStored({ fromNeutral: o.fromNeutral }, io, async (input) => {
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
  return overStored({ fromNeutral: false, ...(o.track !== undefined && { track: o.track }) }, io, async (input) => {
    const report = await closureAll(input);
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
async function runAll(o: Extract<CheckOptions, { all: true }>, io: CliIo): Promise<number> {
  const { reportText } = await import('../../profiles/check/report.ts');
  return overStored({ fromNeutral: o.fromNeutral, ...(o.track !== undefined && { track: o.track }) }, io, async (input) => {
    const report = await checkAll({ ...input, leave: o.leave });
    io.out(`${report.sessions} stored sessions read${o.track === undefined ? '' : ` on track ${o.track}`}, ${report.folds} folds (leave one ${o.leave} out)`);
    for (const r of report.estimators) io.out(`${reportText(r)}\n`);
    if (o.json !== undefined) writeFileSync(o.json, `${JSON.stringify(report, null, 2)}\n`);
    return 0;
  });
}

/**
 * The chain's input over the complete stored sessions as the diagnostic CLIs read them (`check --all`, `learn`): every
 * registered estimator, its priors every value's declared default (C86; `fromNeutral`: each entry's neutral start, a
 * game-stated one kept), its exclusions the profile files'; the CLI's own rebuild for a stale session (never beside a
 * bridge, C61). `use` gets it; the database and the rebuild are closed after. Without a database: a line on `io.err`, 1.
 */
export async function overStored(o: { fromNeutral: boolean; track?: number }, io: CliIo, use: (input: Omit<CheckAllOptions, 'leave'>) => Promise<number>): Promise<number> {
  const [
    { ALL_ENTRIES, entryOf, neutralOf },
    { FEATURES },
    { loadFeatureConfig },
    { openDatabase },
    { rulesVersion, SOURCE_ROOT },
    { WeekendRepository },
    tracks,
    { StaleSessions },
    { committedTrackFiles, declaredValue, holds },
    { ratingsFor },
    { readProfiles },
    { known: knownOf },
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
    import('../../profiles/check/resolved.ts'),
    import('@pitwall/domain'),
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
    const config = loadFeatureConfig(root, FEATURES);
    const repo = new WeekendRepository(db, { rulesVersion: version, log: cliLogger(io, 'warn') });
    const rebuild = async (refs: SessionRef[]): Promise<void> => {
      stale ??= new StaleSessions(db, config, io, version);
      for (const ref of refs) {
        for (const row of repo.sessionsOf(ref.weekendId)) {
          if (row.sessionUid === ref.sessionUid && row.complete && row.rulesVersion !== version) await stale.rebuild(row);
        }
      }
    };
    const sources = { tracks: committedTrackFiles(tracks.TRACKS_DIR, (trackId, dir) => tracks.loadTrackFile(trackId, dir)), ratings: ratingsFor(null).file };
    const byKey = new Map(ALL_ENTRIES.map((e) => [e.key, e]));
    // every value's declared default; with --from-neutral its neutral start (a game-stated one kept)
    const declared = (profile: ProfileId, key: EntryKey) => {
      const e = byKey.get(key);
      if (e === undefined || !holds(e, profile)) return undefined;
      const value = declaredValue(e, profile, sources);
      const neutral = o.fromNeutral ? neutralOf(key) : undefined;
      if (neutral === undefined || 'gameStated' in neutral) return value;
      return { ...value, value: knownOf(neutral.value, 0), total: neutral.spread, own: neutral.spread, source: { kind: 'declared' as const, from: `neutral: ${neutral.note}` } };
    };
    // each profile's excluded sessions, as its profile file lists them (C62a)
    const profiles = readProfiles(root, ALL_ENTRIES, warn);
    const excluded = (profile: ProfileId, ref: SessionRef): boolean =>
      (profiles.get(profile)?.excluded ?? []).some((x) => x.sessionUid === ref.sessionUid && x.weekendId === ref.weekendId);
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
      chain: {
        estimators: FEATURES.flatMap((f) => f.estimators ?? []),
        hyper: LEARN_HYPER_DEFAULTS,
        excluded,
        declared,
        ctx: { config, hyper: LEARN_HYPER_DEFAULTS },
        entries: ALL_ENTRIES,
        rulesVersion: version,
      },
      fromNeutral: o.fromNeutral,
      expectedOf: (key) => entryOf(key)?.expected,
    });
  } finally {
    await stale?.close();
    db.close();
  }
}

/** Every profile an association names for a role. */
const profilesOf = (a: Association): ProfileId[] =>
  [a.track, ...a.car, ...Object.values(a.tyre), ...a.aiDriver, ...a.humanDriver].filter((p): p is ProfileId => p !== null);

export async function run(positionals: string[], values: ProfilesValues, io: CliIo): Promise<number> {
  if (positionals[0] === 'learn') return learn(parseLearnArgs(positionals, values), io);
  if (positionals[0] === 'closure') return closureRun(parseClosureArgs(positionals, values), io);
  const o = parseCheckArgs(positionals, values);
  if (o.all === true) return runAll(o, io);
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
    { committedTrackFiles, POPULATION_IDS },
    { ratingsFor },
    { heldOut, startValues },
    { checkReport, reportText },
    { readProfiles, resolvedOf },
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
        repo,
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
      const resolved = resolvedOf(ids, readProfiles(root, ALL_ENTRIES, warn), {
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        tracks: committedTrackFiles(tracks.TRACKS_DIR, (trackId, dir) => tracks.loadTrackFile(trackId, dir)),
        ratings: ratingsFor(null).file,
      });
      const own = new Set([...estimator.entries, ...ALL_ENTRIES.filter((e) => e.estimator === estimator.id).map((e) => e.key)]);
      const read = startValues(resolved, { fromNeutral: o.fromNeutral, neutralOf: (key) => (own.has(key) ? neutralOf(key) : undefined) });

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

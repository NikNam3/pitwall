// The held-out check (race model Plan 1 Task M11; design §13, math §8.1; C62a, C86): for each held-out session (or
// round) the estimator's statistic of every other training session (the total less the held-out ones, `subtract`,
// exact on per-session statistics) is estimated and compared, per profile and entry the held-out session concerns,
// with that session's own value, its `observe(measure(session))` (contract change 5); `coverage80` = the share of
// held-out values inside the 80 % predictive interval (τ checked by leaving one out). A session of an open round is
// never learned from (C62a) but may be predicted; one session listed by two feeds counts once (by session uid +
// weekend id). The rows are summed up as a whole, by role and by race-length setting (R50, R56). Pure: no I/O (C2).
import { isPerRaceLength, known, RACE_LENGTHS, unknown, type EntryKey, type Known, type ProfileId, type ProfileValue, type RaceLength, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { Neutral } from '@pitwall/analysis';
import { chainOrder, type DeepReadonly, type Estimator, type EstimatorCtx, type EstimatorId, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { heldLevelRead, isHumanProfile, runChain, sessionName, STAGES, statOf, type ChainInput, type ChainResult, type ChainSession } from '../learn/chain.ts';
import type { Worker as FoldThread } from 'node:worker_threads';
import type { ResolvedValue } from '../resolve.ts';

/** The two-sided 80 % normal quantile: a held-out value is inside its 80 % interval when |z| ≤ this. */
export const Z80 = 1.2815515655446004;

/** One stored session as the check reads it: its slice, its round's id, and whether that round is open (a race of it not stored complete). */
export type HeldOutSession = { ref: SessionRef; slice: DeepReadonly<SessionSlice>; round: string; open: boolean };

/**
 * One held-out value: `held` = the held-out unit (a session as `<sessionUid>/<weekendId>`, or a round's id);
 * `predicted` = the estimate from every other training session; `measured` = the held-out session's own value
 * (`observe`); `z` = (measured − predicted) / √(predicted.total² + the observation's variance); `role` = the profile's driver role.
 */
export type HeldOutRow = {
  held: string;
  profile: ProfileId;
  key: EntryKey;
  role: HeldOutRole;
  predicted: ProfileValue;
  measured: Known<number>;
  z: Known<number>;
  /**
   * The measured value's PIT under the row's predictive (D1, D2, R87; FIXRUN5 test-phase type): a normal row's the new
   * session's start convolved with the observation's variance; a count row's randomised; a stop row's its mixture's.
   * Inside the 80 % interval: in [0.1, 0.9].
   */
  pit?: Known<number>;
  /** A count row's exposure E (D2): `measured` its events N, `predicted` E · λ̂ (the fold's rate at the held setting). */
  exposure?: number;
};

/** A held-out row's driver role (handoff §7a): an AI driver's profile, a person's, or none (every other profile). */
export type HeldOutRole = 'ai' | 'human' | 'none';

/** The held-out numbers of a part of the rows. */
export type HeldOutSummary = {
  meanAbs: Known<number>;
  coverage80: Known<number>;
  n: number;
  /**
   * The per-session (cluster) coverage beside the row coverage (D13; FIXRUN5 test-phase type): `clusters` the held-out
   * units (`HeldOutRow.held`) with a scored row; `clusterCoverage80` the mean over them of each unit's share of its rows
   * inside; `clusterSe` the sample standard deviation of those shares / √clusters (unknown below two clusters).
   */
  clusters?: number;
  clusterCoverage80?: Known<number>;
  clusterSe?: Known<number>;
};

/**
 * The check's result: every held-out value; `n` the values with a known z; `meanAbs` their mean |measured − predicted|
 * (in the entry's unit); `coverage80` the share with |z| ≤ `Z80`; `fitted` the estimate over every training session
 * (what learning would save); `skipped` the held-out values of profiles whose only data is in the held-out unit (no
 * prediction from the rest, so no row and not counted in `n`). Without a known z (`n` = 0), `meanAbs` and `coverage80`
 * are `unknown('insufficientData')` (C3).
 */
export type HeldOutResult = Pick<HeldOutSummary, 'clusters' | 'clusterCoverage80' | 'clusterSe'> & {
  perHeldOut: HeldOutRow[];
  meanAbs: Known<number>;
  coverage80: Known<number>;
  n: number;
  fitted: ProfileValues;
  skipped: number;
  /** The rows split by role (handoff §7a). */
  byRole: Record<HeldOutRole, HeldOutSummary>;
  /** The rows split by their held-out session's race-length setting, pooled across tracks (R50, R56). */
  byRaceLength: Record<RaceLength | 'unknown', HeldOutSummary>;
  /** The pooled line of a count estimator's rows (D2; FIXRUN5 test-phase type): ΣN against ΣE·λ̂; absent without count rows. */
  pooledCounts?: { events: number; expected: number };
};

/** A held-out session's name in `HeldOutRow.held`: `<sessionUid>/<weekendId>`. */
export const heldName = (ref: SessionRef): string => sessionName(ref);

/** The observed value less the predicted one over √(predicted.total² + the observation's variance); unknown with an unknown prediction or no spread. */
function zOf(observed: number, variance: number, predicted: ProfileValue): Known<number> {
  if (!predicted.value.known || !Number.isFinite(observed)) return unknown('insufficientData');
  const spread = Math.sqrt(predicted.total ** 2 + variance);
  if (!(spread > 0)) return unknown('insufficientData');
  return known((observed - predicted.value.value) / spread, 0);
}

/** The held-out check of `estimator` over `sessions`, leaving out one session or one round at a time; `read` gives both its prior and the values it fixes. */
export function heldOut(
  estimator: Estimator<unknown>,
  sessions: readonly HeldOutSession[],
  leave: 'session' | 'round',
  read: ReadValue,
  ctx: EstimatorCtx,
): HeldOutResult {
  // One session, one count: the first listing of a session uid + weekend id is the one read.
  const seen = new Set<string>();
  const once = sessions.filter((s) => {
    const name = heldName(s.ref);
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const measured = once.map((s) => ({ session: s, stat: estimator.measure(s.slice, ctx) }));
  const combineAll = (xs: readonly { stat: unknown }[]): unknown => xs.reduce<unknown>((acc, x) => estimator.combine(acc, x.stat), estimator.empty);

  // The training sets: every session of a closed round (C62a: an open round is never learned from).
  const total = combineAll(measured.filter((m) => !m.session.open));
  const fitted = estimator.estimate(total, read, read, ctx);

  const units = new Map<string, typeof measured>();
  for (const m of measured) {
    const name = leave === 'session' ? heldName(m.session.ref) : m.session.round;
    units.set(name, [...(units.get(name) ?? []), m]);
  }

  const own = new Set<EntryKey>(estimator.entries);
  const perHeldOut: HeldOutRow[] = [];
  /** Each row's held-out session's race-length setting, by row (a round's rows come from several sessions). */
  const settingOfRow: (RaceLength | 'unknown')[] = [];
  let skipped = 0;
  for (const [held, members] of units) {
    const training = members.filter((m) => !m.session.open);
    // the other closed sessions combined from scratch: `subtract` removes only the last sessions combined (math §8, C86)
    const rest = training.length === 0 ? total : combineAll(measured.filter((m) => !m.session.open && !training.includes(m)));
    const predictedValues = training.length === 0 ? fitted : estimator.estimate(rest, read, read, ctx);
    for (const m of members) {
      for (const { profile, key, observation } of observedValues(estimator.observe(m.stat, read, ctx))) {
        if (!own.has(key)) continue;
        const predicted = predictedValues[profile]?.[key];
        // A profile with no data outside the held-out unit has no prediction; a count observation has its rate
        // estimator's own check (Q2 a): neither gives a row.
        if (predicted === undefined || observation.kind !== 'normal') {
          skipped += 1;
          continue;
        }
        perHeldOut.push({ held, profile, key, role: roleOf(profile), predicted, measured: known(observation.value, 0), z: zOf(observation.value, observation.variance, predicted) });
        settingOfRow.push(m.session.slice.settings.raceLength);
      }
    }
  }

  const all = summaryOf(perHeldOut);
  const byRole = Object.fromEntries(ROLES.map((role) => [role, summaryOf(perHeldOut.filter((r) => r.role === role))])) as Record<HeldOutRole, HeldOutSummary>;
  const byRaceLength = Object.fromEntries(
    [...RACE_LENGTHS, 'unknown' as const].map((setting) => [setting, summaryOf(perHeldOut.filter((_, i) => settingOfRow[i] === setting))]),
  ) as Record<RaceLength | 'unknown', HeldOutSummary>;
  return { perHeldOut, ...all, fitted, skipped, byRole, byRaceLength };
}

/**
 * The check of every estimator in chain order (race model Plan 2 Task M7a; design §13): one result per estimator, its
 * rows held out by `leave`; `folds` the held-out units (sessions or rounds).
 */
export type HeldOutChainResult = { byEstimator: Record<EstimatorId, HeldOutResult>; folds: number };

/**
 * The held-out check onto the chain (M7a): per fold `runChain` on the training sessions (every estimator in chain
 * order; statistics measured once, through `input.stats`, whatever the folds); each held-out session's `measured` its
 * `observe` of its statistic, per stage, with the fold's learned values as reads (else the declared defaults), each
 * `levelReads` entry at the session's own value (`foldRows`); a row
 * per value of the estimator's own entries the fold predicts (at the session's setting for a per-setting entry, R68).
 */
export function heldOutChain(input: ChainInput, leave: 'session' | 'round'): HeldOutChainResult {
  const plan = foldPlan(input.sessions, leave);
  const full = runChain({ ...input, sessions: plan.once });
  return assembleFolds(input, full, plan.units.map((unit) => foldRows(input, plan.once, unit)), plan.units.length);
}

/** One held-out unit: its name (`HeldOutRow.held`) and its sessions by `heldName`. */
export type FoldUnit = { held: string; members: string[] };

/**
 * The check's folds: every session once (the first listing of a session uid + weekend id), the held-out units in the
 * sessions' listing order (deterministic: `--max-folds n` runs the first n).
 */
export type FoldPlan = { once: ChainSession[]; units: FoldUnit[] };

export function foldPlan(sessions: readonly ChainSession[], leave: 'session' | 'round'): FoldPlan {
  const seen = new Set<string>();
  const once = sessions.filter((s) => {
    const name = heldName(s.ref);
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const units = new Map<string, string[]>();
  for (const s of once) {
    const name = leave === 'session' ? heldName(s.ref) : s.round;
    units.set(name, [...(units.get(name) ?? []), heldName(s.ref)]);
  }
  return { once, units: [...units].map(([held, members]) => ({ held, members })) };
}

/** One fold's rows per estimator: its rows, each row's session setting (R50, R56), its skipped values. */
export type FoldRows = Record<EstimatorId, { rows: HeldOutRow[]; settings: (RaceLength | 'unknown')[]; skipped: number }>;

/**
 * One fold: `runChain` on the training sessions (`once` less the unit's), combined from scratch; each
 * held-out session's `observe` per stage read as `runChain` reads a session it learns from: each `levelReads` entry at
 * that session's own value (`sessionValue` from the fold's learned value and its round's sessions, training or held,
 * that started before it, and its own, computed by the fold, `RunOptions.held`, ties by `once`'s order,
 * `RunOptions.listing`; R40, C62a "In a run", CHECKEARLY), every other read the fold's learned value (else the
 * declared default); a row
 * per value of an estimator's own entries the fold predicts (at the session's setting for a per-setting entry, R68).
 */
export function foldRows(input: ChainInput, once: readonly ChainSession[], unit: FoldUnit): FoldRows {
  const order = chainOrder(input.estimators);
  const inUnit = new Set(unit.members);
  const members = once.filter((s) => inUnit.has(heldName(s.ref)));
  const training = once.filter((s) => !inUnit.has(heldName(s.ref)));
  // the held-out sessions' own session values computed by the fold as its training sessions' (R40; CHECKLEVEL)
  const fold = training.some((s) => !s.open) ? runChain({ ...input, sessions: training }, { held: members, listing: once }) : undefined;
  const base: ReadValue = (profile, key) => fold?.values[profile]?.[key] ?? input.declared(profile, key);
  const entryOf = new Map(input.entries.map((d) => [d.key, d]));
  const out: FoldRows = Object.fromEntries(order.map((e) => [e.id, { rows: [], settings: [], skipped: 0 }]));
  for (const m of members) {
    const rl = m.slice.settings.raceLength;
    for (const e of order) {
      const acc = out[e.id] as FoldRows[string];
      const own = new Set<EntryKey>(e.entries);
      for (const stage of STAGES) {
        const stat = statOf(e, m, stage, input);
        if (stat === undefined) continue;
        // each levelReads entry at the held-out session's own value, every other read the fold's (else declared)
        const read = fold === undefined ? base : heldLevelRead(fold, e, stage, base);
        for (const { profile, key, observation } of observedValues(e.observe(stat, read, input.ctx))) {
          if (!own.has(key) || (stage === 'human') !== isHumanProfile(profile)) continue;
          const d = entryOf.get(key);
          const at = d !== undefined && isPerRaceLength(d) && rl !== 'unknown' ? `${key}#${rl}` : key;
          const learned = fold?.values[profile]?.[at];
          // a profile with no data outside the held-out unit has no prediction; a count observation has its rate check
          if (learned === undefined || observation.kind !== 'normal') {
            acc.skipped += 1;
            continue;
          }
          const predicted = undated(learned);
          acc.rows.push({ held: unit.held, profile, key, role: roleOf(profile), predicted, measured: known(observation.value, 0), z: zOf(observation.value, observation.variance, predicted) });
          acc.settings.push(rl);
        }
      }
    }
  }
  return out;
}

/** A learned value without its learning date: the check's report carries no time outside its `meta` (supervisor ruling, round 3 Q1 a). */
function undated(v: ProfileValue): ProfileValue {
  if (v.source.kind !== 'learned') return v;
  const { learnedAt: _date, ...source } = v.source;
  return { ...v, source: source as typeof v.source };
}

/** The check's result from the full run and its folds' rows (in fold order), `folds` the units they hold. */
export function assembleFolds(input: Pick<ChainInput, 'estimators' | 'entries'>, full: ChainResult, folds: readonly FoldRows[], count: number): HeldOutChainResult {
  const byEstimator: Record<EstimatorId, HeldOutResult> = {};
  for (const e of chainOrder(input.estimators)) {
    const rows = folds.flatMap((f) => f[e.id]?.rows ?? []);
    const settings = folds.flatMap((f) => f[e.id]?.settings ?? []);
    const skipped = folds.reduce((n, f) => n + (f[e.id]?.skipped ?? 0), 0);
    const own = new Set<EntryKey>(e.entries);
    const fitted: ProfileValues = {};
    for (const [profile, byKey] of Object.entries(full.values)) {
      for (const [key, v] of Object.entries(byKey)) if (own.has(rootKey(key))) (fitted[profile] ??= {})[key] = v;
    }
    byEstimator[e.id] = { perHeldOut: rows, ...summaryOf(rows), fitted, skipped, ...splits(rows, settings) };
  }
  return { byEstimator, folds: count };
}

/**
 * What a fold worker thread imports (`profiles check --threads`; CHECKSPEED): estimators are functions, never
 * structured-cloned, so a worker imports `moduleHref` and calls its `chainWork(args)` export, which gives the chain's
 * input without its sessions (handed over as data) and its statistics cache.
 */
export type FoldWork = { moduleHref: string; args: unknown };

/** `heldOutChainOnThreads`' input: the work a thread builds, the stored sessions, the held-out unit and the thread count (≥ 1). */
export type HeldOutThreadsOptions = { work: FoldWork; sessions: readonly ChainSession[]; leave: 'session' | 'round'; threads: number };

/**
 * `heldOutChain` with its folds on `threads` worker threads (CHECKSPEED; user 2026-11-28 Q3): the same result, row for
 * row and in the same order, at any thread count and completion order. The chain's input from `work`, here as in each thread.
 */
export async function heldOutChainOnThreads(o: HeldOutThreadsOptions): Promise<HeldOutChainResult> {
  const chain = await chainOfWork(o.work);
  return (await heldOutFolds({ chain, work: o.work, sessions: o.sessions, leave: o.leave, threads: o.threads })).result;
}

/** The chain's input a `FoldWork` module builds (`chainWork(args)`, sync or async). */
export async function chainOfWork(work: FoldWork): Promise<Omit<ChainInput, 'sessions' | 'stats'>> {
  const module = (await import(work.moduleHref)) as { chainWork: (args: unknown) => Omit<ChainInput, 'sessions' | 'stats'> | Promise<Omit<ChainInput, 'sessions' | 'stats'>> };
  return await module.chainWork(work.args);
}

/** A finished fold as `heldOutFolds` reports it: its index in fold order, its unit, its seconds, the process's RSS after it, its thread (1-based). */
export type FoldDone = { index: number; of: number; held: string; seconds: number; rssMb: number; thread: number };

export type HeldOutFoldsOptions = {
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  /** What each fold thread builds its chain from; needed with more than one thread. */
  work?: FoldWork;
  sessions: readonly ChainSession[];
  leave: 'session' | 'round';
  threads: number;
  /** Only the first n folds in fold order. */
  maxFolds?: number;
  onFull?: (seconds: number) => void;
  onFold?: (done: FoldDone) => void;
};

/**
 * The held-out check over the chain (`heldOutChain`) with the shell's options: the full run once, then the first
 * `maxFolds` folds (all without it), on `threads` worker threads (1: in this thread); statistics measured once, here,
 * and handed to every thread. `foldsTotal` the units of the whole check.
 */
export async function heldOutFolds(o: HeldOutFoldsOptions): Promise<{ result: HeldOutChainResult; foldsRun: number; foldsTotal: number }> {
  const stats = new Map<string, unknown>();
  const input: ChainInput = { ...o.chain, sessions: o.sessions, stats: { get: (k) => stats.get(k), set: (k, v) => void stats.set(k, v) } };
  const plan = foldPlan(o.sessions, o.leave);
  const units = plan.units.slice(0, Math.min(o.maxFolds ?? plan.units.length, plan.units.length));
  if (o.threads > 1 && o.work === undefined) throw new Error('heldOutFolds: more than one thread needs the work each thread builds its chain from');
  // the threads start (each loads its chain) while this one runs the full chain
  const pool = o.threads > 1 && units.length > 0 ? await startFoldThreads(o.work as FoldWork, Math.min(o.threads, units.length)) : undefined;
  try {
    const started = performance.now();
    const full = runChain({ ...input, sessions: plan.once });
    o.onFull?.((performance.now() - started) / 1000);
    let folds: FoldRows[];
    if (pool === undefined) {
      folds = units.map((unit, index) => {
        const t = performance.now();
        const rows = foldRows(input, plan.once, unit);
        o.onFold?.({ index, of: plan.units.length, held: unit.held, seconds: (performance.now() - t) / 1000, rssMb: rssMb(), thread: 1 });
        return rows;
      });
    } else {
      // every statistic a fold reads, measured here once (a thread never measures: it gets no projection)
      const order = chainOrder(input.estimators);
      for (const s of plan.once) for (const e of order) for (const stage of STAGES) statOf(e, s, stage, input);
      const onFold = o.onFold;
      folds = await pool.run<FoldRows>({ once: plan.once, stats: [...stats] }, units, { kind: 'rows' }, onFold === undefined ? undefined : (done) => onFold({ ...done, of: plan.units.length }));
    }
    return { result: assembleFolds(input, full, folds, units.length), foldsRun: units.length, foldsTotal: plan.units.length };
  } finally {
    await pool?.close();
  }
}

/** What a fold thread is started with (`fold-worker.ts`): the work it builds its chain from, at once. */
export type FoldWorkerData = { foldWorker: true; work: FoldWork };
/**
 * What a fold thread gets once the full run is done: the sessions without their projections (every statistic is in
 * `stats`, so none is measured there) and the statistics.
 */
export type FoldThreadInit = { once: ChainSession[]; stats: [string, unknown][] };
/**
 * What a fold thread computes of each fold: the check's rows (`foldRows`), or the closure's reads (`closureFoldReads`,
 * CLOSURETHREADS: the values the held round's rows read; the rows built in the main thread, which holds the projections).
 */
export type FoldJob = { kind: 'rows' } | { kind: 'closure'; levels: readonly string[] };
/** The messages to a fold thread: its init (first, once), then each fold to run by its index in fold order. */
export type ToFoldWorker = ({ kind: 'init' } & FoldThreadInit) | { kind: 'fold'; index: number; unit: FoldUnit; job: FoldJob };
/** A fold's result (the job's: `FoldRows` or the closure's reads), or the error that stopped it. */
export type FromFoldWorker = { index: number; result: unknown; seconds: number; rssMb: number } | { index: number; error: string };

/** Started fold threads: `run` gives them the folds (once), each computed as `job` says; `close` ends them. */
export type FoldThreads = {
  run: <R>(init: FoldThreadInit, units: readonly FoldUnit[], job: FoldJob, onFold?: (done: Omit<FoldDone, 'of'>) => void) => Promise<R[]>;
  close: () => Promise<void>;
};


/**
 * Idle fold threads by the work they built their chain from (`workKey`): a thread loads the chain's modules once (most of
 * its start), so a later check of the same work in this process reuses it. An idle thread is unreferenced (the process
 * exits without waiting for it) and holds no run's data beyond its last init, replaced by the next.
 */
const idleThreads = new Map<string, FoldThread[]>();
const workKey = (work: FoldWork): string => `${work.moduleHref}\u0000${JSON.stringify(work.args)}`;

/**
 * `count` fold threads, idle ones of the same work first, the rest started now (each imports its chain meanwhile);
 * `run` hands each the init, then each fold to the next free thread in fold order; the result in fold order whatever
 * order they finish in. A thread's failure, also one before `run`, rejects it; `close` ends every thread after a
 * failure, else leaves them idle.
 */
export async function startFoldThreads(work: FoldWork, count: number): Promise<FoldThreads> {
  const { Worker } = await import('node:worker_threads');
  const key = workKey(work);
  const data: FoldWorkerData = { foldWorker: true, work };
  const idle = idleThreads.get(key) ?? [];
  const workers: FoldThread[] = idle.splice(0, count);
  while (workers.length < count) {
    const w = new Worker(new URL('./fold-worker.ts', import.meta.url), { workerData: data });
    // an idle thread's error ends it (its exit below); a leased thread's also fails its run (`onError`)
    w.on('error', () => {});
    // a thread that ends is never idle again
    w.on('exit', () => {
      const list = idleThreads.get(key);
      if (list?.includes(w) === true) list.splice(list.indexOf(w), 1);
    });
    workers.push(w);
  }
  let failed: Error | undefined;
  let fail: (error: Error) => void = (error) => void (failed ??= error);
  const onError = (error: Error): void => fail(error);
  const onExit = (code: number): void => fail(new Error(`a fold thread exited with code ${code}`));
  for (const w of workers) {
    w.ref();
    w.on('error', onError);
    w.on('exit', onExit);
  }
  const run = <R>(init: FoldThreadInit, units: readonly FoldUnit[], job: FoldJob, onFold?: (done: Omit<FoldDone, 'of'>) => void): Promise<R[]> =>
    new Promise<R[]>((resolve, reject) => {
      if (failed !== undefined) return reject(failed);
      fail = (error) => {
        failed ??= error;
        reject(error);
      };
      const out: R[] = new Array(units.length);
      let left = units.length;
      let next = 0;
      if (left === 0) return resolve(out);
      const once = init.once.map((s) => ({ ...s, slice: { ...s.slice, projection: undefined } })) as unknown as ChainSession[];
      const give = (w: FoldThread): void => {
        if (next >= units.length) return;
        const index = next++;
        w.postMessage({ kind: 'fold', index, unit: units[index] as FoldUnit, job } satisfies ToFoldWorker);
      };
      workers.forEach((w, k) => {
        w.on('message', (m: FromFoldWorker) => {
          if ('error' in m) return fail(new Error(`fold ${m.index + 1} (${units[m.index]?.held}): ${m.error}`));
          out[m.index] = m.result as R;
          onFold?.({ index: m.index, held: (units[m.index] as FoldUnit).held, seconds: m.seconds, rssMb: m.rssMb, thread: k + 1 });
          left -= 1;
          if (left === 0) resolve(out);
          else give(w);
        });
        w.postMessage({ kind: 'init', once, stats: init.stats } satisfies ToFoldWorker);
        give(w);
      });
    });
  return {
    run,
    close: async () => {
      fail = () => {};
      for (const w of workers) {
        w.removeAllListeners('message');
        w.off('error', onError);
        w.off('exit', onExit);
      }
      if (failed !== undefined) {
        await Promise.all(workers.map((w) => w.terminate()));
        return;
      }
      for (const w of workers) w.unref();
      idleThreads.set(key, [...(idleThreads.get(key) ?? []), ...workers]);
    },
  };
}

/** The process's resident memory now, in MB (every thread's). */
export const rssMb = (): number => Math.round(process.memoryUsage().rss / 2 ** 20);

/** A held key's entry: without a generated spread's suffix and without `#<rl>`. */
const rootKey = (key: EntryKey): EntryKey => {
  let k = key;
  while (/\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/.test(k)) k = k.replace(/\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/, '');
  const hash = k.indexOf('#');
  return hash < 0 ? k : k.slice(0, hash);
};

/** The rows split by role and by their session's race-length setting (R50, R56). */
function splits(rows: readonly HeldOutRow[], settingOfRow: readonly (RaceLength | 'unknown')[]): Pick<HeldOutResult, 'byRole' | 'byRaceLength'> {
  const byRole = Object.fromEntries(ROLES.map((role) => [role, summaryOf(rows.filter((r) => r.role === role))])) as Record<HeldOutRole, HeldOutSummary>;
  const byRaceLength = Object.fromEntries(
    [...RACE_LENGTHS, 'unknown' as const].map((setting) => [setting, summaryOf(rows.filter((_, i) => settingOfRow[i] === setting))]),
  ) as Record<RaceLength | 'unknown', HeldOutSummary>;
  return { byRole, byRaceLength };
}

const ROLES: readonly HeldOutRole[] = ['ai', 'human', 'none'];

/** A profile's driver role: an AI driver's (`driver:ai:<id>`), a person's (`driver:person:<slug>`), else none. */
const roleOf = (profile: ProfileId): HeldOutRole => (profile.startsWith('driver:ai:') ? 'ai' : profile.startsWith('driver:person:') ? 'human' : 'none');

/** Every value an observation holds, by profile and entry: each single value, and each value of a block with its own variance (its covariance's diagonal). */
function observedValues(o: ReturnType<Estimator<unknown>['observe']>): { profile: ProfileId; key: EntryKey; observation: Observation }[] {
  const split = (ref: ValueRef): { profile: ProfileId; key: EntryKey } => {
    const at = ref.indexOf('|');
    return { profile: ref.slice(0, at), key: ref.slice(at + 1) };
  };
  const out = Object.entries(o.values).map(([ref, observation]) => ({ ...split(ref as ValueRef), observation }));
  for (const block of o.blocks) {
    block.refs.forEach((ref, i) => {
      out.push({ ...split(ref), observation: { kind: 'normal', value: block.values[i] as number, variance: block.covariance[i]?.[i] as number, df: block.df, sensitivities: block.sensitivities[ref] ?? {} } });
    });
  }
  return out;
}

/** The held-out numbers of `rows`: n with a known z, their mean |measured − predicted|, the share with |z| ≤ Z80; unknown with none (C3). */
function summaryOf(rows: readonly HeldOutRow[]): HeldOutSummary {
  const scored = rows.filter((r) => r.z.known && r.measured.known && r.predicted.value.known);
  const n = scored.length;
  if (n === 0) return { meanAbs: unknown('insufficientData'), coverage80: unknown('insufficientData'), n };
  const abs = scored.map((r) => Math.abs((r.measured as { value: number }).value - (r.predicted.value as { value: number }).value));
  const inside = scored.filter((r) => Math.abs((r.z as { value: number }).value) <= Z80).length;
  return { meanAbs: known(abs.reduce((a, b) => a + b, 0) / n, 0), coverage80: known(inside / n, 0), n };
}

/** A resolved value without what it came from. */
const plain = ({ resolvedFrom: _from, ...value }: ResolvedValue): ProfileValue => value;

/**
 * The values the check starts from, as the profile store resolved them; with `fromNeutral` (the rediscovery check,
 * the amended default rule 4) every value whose entry `neutralOf` gives a neutral start is replaced by it, learned and
 * overridden ones too, so neither a good default nor an earlier learning hides a broken estimator; a game-stated entry
 * (a rating) keeps the value the game states. The caller's `neutralOf` names the checked estimator's own entries only:
 * the values it reads from upstream estimators stay as resolved.
 * A file-stated entry (R85, run5 revision §3; FIXRUN5 test-phase type: `fileValueOf`, `rangeOf`): a profile whose
 * committed file states its value (`fileValueOf`, a filed track's declared default) keeps that file value; every other
 * profile (the population, a track without a file value) starts at the entry's range middle (`rangeOf`), its spread at
 * least a quarter of the range (`neutral.ts`).
 */
export function startValues(
  resolved: Readonly<Record<ProfileId, Readonly<Record<EntryKey, ResolvedValue>>>>,
  o: {
    fromNeutral: boolean;
    neutralOf: (key: EntryKey) => Neutral | undefined;
    /** The value a committed file states for this profile's entry; `undefined` where none states one. */
    fileValueOf?: (profile: ProfileId, key: EntryKey) => ProfileValue | undefined;
    /** An entry's range (its declaration's). */
    rangeOf?: (key: EntryKey) => readonly [number, number] | undefined;
  },
): ReadValue {
  return (profile, key) => {
    const value = resolved[profile]?.[key];
    if (value === undefined) return undefined;
    const neutral = o.fromNeutral ? o.neutralOf(key) : undefined;
    // FIXRUN5 stub: a file-stated entry stays as resolved until lane CHECK's implement phase (R85, run5 revision §3)
    if (neutral === undefined || !('value' in neutral)) return plain(value);
    return {
      value: known(neutral.value, 0),
      total: neutral.spread,
      own: neutral.spread,
      df: 0,
      spreadKind: 'parameter',
      sensitivities: {},
      source: { kind: 'declared', from: `neutral: ${neutral.note}` },
      stale: false,
    };
  };
}

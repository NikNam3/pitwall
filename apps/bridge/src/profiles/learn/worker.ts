// Where learning's work runs (race model Plan 2 Task M7; design §9; C58; review I14): every `measure`, `estimate` and
// `observe` of a learn, a preview and a staleness check runs off the thread that applies frames. The bridge's runner is
// a worker thread holding the registered estimators (`workerRunner`); a test hands its toy estimators to the same work
// run in its own process (`inProcessRunner`). Both read the stored sessions only through `readStoredSlices` (one feed per
// session, R29; a stale one handed to the service's wait, C61) and keep the per-session statistics in the data dir's
// cache (`diskStatsCache`, C32), so a learn after one more race measures only its sessions.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { LEARN_HYPER_DEFAULTS, type EntryDeclaration, type EntryKey, type LearnHyper, type ProfileId, type SessionRef, type ValueRef } from '@pitwall/domain';
import { chainOrder, type Estimator, type EstimatorCtx, type EstimatorId, type Observation, type ReadValue } from '@pitwall/engine/readers';
import type { CheckRepository } from '../check/stored-slices.ts';
import { readStoredSlices, type ReadStoredSlicesOptions, type StoredSlice } from '../slices.ts';
import { diskStatsCache, isHumanProfile, runChain, sessionName, statOf, type ChainResult, type Stage, type StatsCache } from './chain.ts';
import { fingerprint } from './spreads.ts';

/** What a statistic's fingerprint is compared for: the estimator of a saved value and its stage (math §9.3). */
export type StatWanted = { session: SessionRef; estimator: EstimatorId; stage: Stage };

/** The key of a statistic's fingerprint in `stats`: `<estimatorId>/<sessionUid>/<weekendId>/<stage>`. */
export const statsKey = (estimator: EstimatorId, session: SessionRef, stage: Stage): string => `${estimator}/${sessionName(session)}/${stage}`;

/** One learn's job (structured-cloneable): the chosen sessions, the hyperparameters, each profile's excluded sessions and the statistics staleness compares. */
export type LearnJob = {
  chosen: SessionRef[];
  hyper: LearnHyper;
  excluded: Record<ProfileId, SessionRef[]>;
  rulesVersion: string;
  dataDir: string;
  compare: StatWanted[];
  /** The profiles in the store (R85): each gets a value of every entry of its type; absent, only those the sessions name. */
  profiles?: ProfileId[];
};

/** A chosen session as the learn found it: read (current, complete), of an open round, equal cars, and the profiles its association names. */
export type ChosenSession = { ref: SessionRef; read: boolean; open: boolean; equalCars: boolean; named: ProfileId[] };

/** Progress of a learn's computing part (the rebuilds are the service's). */
export type RunnerProgress = { measured: number; toMeasure: number; estimated: number; toEstimate: number };

/** One learn's outcome. */
export type LearnOutcome = {
  /** The chain's result; null without a session to learn from. */
  result: ChainResult | null;
  sessions: ChosenSession[];
  /** Each read session's own value per profile and entry: `observe(measure(session))` against the run's values (R37). */
  own: Record<string, Record<ProfileId, Record<EntryKey, number>>>;
  /** The current fingerprint of each statistic `compare` asked for and the run could read (`statsKey`). */
  stats: Record<string, string>;
  versions: Record<EstimatorId, number>;
  /** The game version of the newest stored session read (R22); null without one. */
  newestGameVersion: string | null;
};

/** A staleness check after a session's rebuild (`onRebuilt`): its statistics measured again, never served from the cache. */
export type CheckJob = { session: SessionRef; compare: StatWanted[]; rulesVersion: string; dataDir: string };
export type CheckOutcome = { stats: Record<string, string>; versions: Record<EstimatorId, number>; newestGameVersion: string | null };

/** What a runner's work calls back: the bridge's one rebuild service for stale sessions (C61), and its progress. */
export type RunnerHost = { wait(refs: SessionRef[]): Promise<void>; progress(p: RunnerProgress): void };

/**
 * A learning runner: what `LearnService` hands a learn, a preview and a staleness check to. Its work takes only
 * structured-cloneable input, so the worker thread can run it; `close` stops it.
 */
export type LearnRunner = {
  learn(job: LearnJob, host: RunnerHost): Promise<LearnOutcome>;
  check(job: CheckJob): Promise<CheckOutcome>;
  close(): Promise<void>;
};

/** What a runner learns with: the estimators in chain order's input, their entries, declared defaults (C86) and config. */
export type LearnWork = {
  estimators: readonly Estimator<unknown>[];
  /** The entry declarations with their generated spreads (the bridge: `ALL_ENTRIES`). */
  entries: readonly EntryDeclaration[];
  /** Every value's declared default (the parents' roots, C86): the bridge's `declaredValue`. */
  declared: ReadValue;
  ctx: Omit<EstimatorCtx, 'hyper'>;
  /** The stored sessions (the weekend repository) and each row's track file. */
  repo: CheckRepository & { weekendIds(): string[] };
  track: ReadStoredSlicesOptions['track'];
};

const sameRef = (a: SessionRef, b: SessionRef): boolean => a.sessionUid === b.sessionUid && a.weekendId === b.weekendId;

/** Every profile the slice's association names for a role. */
const namedBy = (s: StoredSlice): ProfileId[] => {
  const a = s.slice.association;
  return [a.track, ...a.car, ...Object.values(a.tyre), ...a.aiDriver, ...a.humanDriver].filter((p): p is ProfileId => p !== null);
};

/** The game version of the newest session among `sessions` (by start), null without one. */
const newestGameVersion = (sessions: readonly StoredSlice[]): string | null => {
  let newest: StoredSlice | undefined;
  for (const s of sessions) if (newest === undefined || Date.parse(s.slice.startedAt) > Date.parse(newest.slice.startedAt)) newest = s;
  return newest?.gameVersion ?? null;
};

/**
 * Every normal or counts observation of `o` as a number per ref (a block's as its marginals, a count as its rate); a
 * categorical one (R87: a session's stops, each with its level posterior) has no one number of its own: the preview
 * shows its odds' learned values only, never a per-session own value.
 */
function observedNumbers(o: ReturnType<Estimator<unknown>['observe']>): [ValueRef, number][] {
  const out: [ValueRef, number][] = [];
  for (const [ref, x] of Object.entries(o.values) as [ValueRef, Observation][]) {
    if (x.kind === 'normal') out.push([ref, x.value]);
    else if (x.kind === 'counts' && x.exposure > 0) out.push([ref, x.events / x.exposure]);
  }
  for (const b of o.blocks) b.refs.forEach((ref, k) => out.push([ref, b.values[k] as number]));
  return out;
}

/** The work itself, in whichever thread runs it. */
export function learnWork(work: LearnWork): Omit<LearnRunner, 'close'> {
  const versions = (): Record<EstimatorId, number> => Object.fromEntries(work.estimators.map((e) => [e.id, e.version]));
  const byId = new Map(work.estimators.map((e) => [e.id, e]));
  const slices = (o: { rulesVersion: string; dataDir: string; stale: ReadStoredSlicesOptions['stale'] }) =>
    readStoredSlices({ repo: work.repo, weekendIds: work.repo.weekendIds(), track: work.track, rulesVersion: o.rulesVersion, dataDir: o.dataDir, stale: o.stale });
  const fingerprints = (wanted: readonly StatWanted[], sessions: readonly StoredSlice[], i: { stats: StatsCache; rulesVersion: string; ctx: EstimatorCtx }): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const w of wanted) {
      const s = sessions.find((x) => sameRef(x.ref, w.session));
      const e = byId.get(w.estimator);
      if (s === undefined || e === undefined) continue;
      const stat = statOf(e, s, w.stage, i);
      if (stat !== undefined) out[statsKey(e.id, s.ref, w.stage)] = fingerprint(JSON.stringify(stat));
    }
    return out;
  };

  return {
    async learn(job, host) {
      const ctx: EstimatorCtx = { ...work.ctx, hyper: job.hyper };
      const stats = diskStatsCache(job.dataDir);
      const set = await slices({ rulesVersion: job.rulesVersion, dataDir: job.dataDir, stale: { wait: (refs) => host.wait(refs) } });
      const chosenRefs = job.chosen.filter((r, i) => job.chosen.findIndex((x) => sameRef(x, r)) === i);
      const read = set.sessions.filter((s) => chosenRefs.some((r) => sameRef(r, s.ref)));
      const sessions: ChosenSession[] = chosenRefs.map((ref) => {
        const s = read.find((x) => sameRef(x.ref, ref));
        const equal = s?.slice.settings.equalCars;
        return { ref, read: s !== undefined, open: s?.open ?? false, equalCars: equal?.known === true && equal.value, named: s === undefined ? [] : namedBy(s) };
      });
      const learnable = read.filter((s) => !s.open);
      host.progress({ measured: 0, toMeasure: learnable.length, estimated: 0, toEstimate: work.estimators.length });
      const i = { stats, rulesVersion: job.rulesVersion, ctx };
      const excluded = (profile: ProfileId, ref: SessionRef): boolean => (job.excluded[profile] ?? []).some((x) => sameRef(x, ref));
      const result = read.length === 0
        ? null
        : runChain({ estimators: work.estimators, sessions: read, hyper: job.hyper, excluded, declared: work.declared, ctx, stats, entries: work.entries, rulesVersion: job.rulesVersion, ...(job.profiles !== undefined && { profiles: job.profiles }) });
      // each session's own value (R37): observe(measure(session)) against the run's values
      const own: LearnOutcome['own'] = {};
      if (result !== null) {
        const runRead: ReadValue = (p, k) => result.values[p]?.[k] ?? work.declared(p, k);
        for (const s of learnable) {
          const into: Record<ProfileId, Record<EntryKey, number>> = {};
          for (const e of chainOrder(work.estimators)) {
            for (const stage of ['ai', 'human'] as const) {
              const stat = statOf(e, s, stage, i);
              if (stat === undefined) continue;
              for (const [ref, value] of observedNumbers(e.observe(stat, runRead, ctx))) {
                const at = ref.indexOf('|');
                const profile = ref.slice(0, at);
                if ((stage === 'human') !== isHumanProfile(profile)) continue;
                (into[profile] ??= {})[ref.slice(at + 1)] = value;
              }
            }
          }
          own[sessionName(s.ref)] = into;
        }
      }
      host.progress({ measured: learnable.length, toMeasure: learnable.length, estimated: work.estimators.length, toEstimate: work.estimators.length });
      return { result, sessions, own, stats: fingerprints(job.compare, learnable, i), versions: versions(), newestGameVersion: newestGameVersion(set.sessions) };
    },

    async check(job) {
      // a statistic depends on no hyperparameter (the cache key holds none)
      const ctx: EstimatorCtx = { ...work.ctx, hyper: LEARN_HYPER_DEFAULTS };
      const disk = diskStatsCache(job.dataDir);
      // measured again (its log was just replaced under the same rules version), the cache refilled
      const fresh: StatsCache = { get: () => undefined, set: (key, stat) => disk.set(key, stat) };
      const set = await slices({ rulesVersion: job.rulesVersion, dataDir: job.dataDir, stale: 'skip' });
      const session = set.sessions.filter((s) => sameRef(s.ref, job.session) && !s.open);
      return { stats: fingerprints(job.compare, session, { stats: fresh, rulesVersion: job.rulesVersion, ctx }), versions: versions(), newestGameVersion: newestGameVersion(set.sessions) };
    },
  };
}

/** The same work in this process (tests: toy estimators cannot cross a thread). */
export function inProcessRunner(work: LearnWork): LearnRunner {
  const w = learnWork(work);
  return { learn: (job, host) => w.learn(job, host), check: (job) => w.check(job), close: async () => {} };
}

// ---------------------------------------------------------------------------------------------------------------------
// The worker thread

type ToWorker =
  | { type: 'learn'; id: number; job: LearnJob }
  | { type: 'check'; id: number; job: CheckJob }
  | { type: 'waited'; waitId: number; error?: string };
type FromWorker =
  | { type: 'wait'; id: number; waitId: number; refs: SessionRef[] }
  | { type: 'progress'; id: number; progress: RunnerProgress }
  | { type: 'done'; id: number; value: unknown }
  | { type: 'failed'; id: number; error: string };

type WorkerInit = { learnWorker: true; dbPath: string; dataDir: string; rulesVersion: string };

/** The bridge's runner: a worker thread over the database at `dbPath` with the registered estimators (C58). */
export function workerRunner(o: { dbPath: string; dataDir: string; rulesVersion: string }): LearnRunner {
  let worker: Worker | undefined;
  let jobs = 0;
  const pending = new Map<number, { host: RunnerHost | undefined; resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const workerOf = (): Worker => {
    if (worker !== undefined) return worker;
    const made = new Worker(new URL(import.meta.url), { workerData: { learnWorker: true, ...o } satisfies WorkerInit });
    made.on('message', (m: FromWorker) => {
      const job = pending.get(m.id);
      if (job === undefined) return;
      if (m.type === 'wait') {
        const answer = (error?: string): void => made.postMessage({ type: 'waited', waitId: m.waitId, ...(error !== undefined && { error }) } satisfies ToWorker);
        (job.host?.wait(m.refs) ?? Promise.resolve()).then(() => answer(), (e: unknown) => answer(e instanceof Error ? e.message : String(e)));
      } else if (m.type === 'progress') job.host?.progress(m.progress);
      else {
        pending.delete(m.id);
        if (m.type === 'done') job.resolve(m.value);
        else job.reject(new Error(m.error));
      }
    });
    const failAll = (error: Error): void => {
      if (worker === made) worker = undefined;
      for (const [id, job] of pending) {
        pending.delete(id);
        job.reject(error);
      }
    };
    made.on('error', (error) => failAll(error instanceof Error ? error : new Error(String(error))));
    made.on('exit', () => failAll(new Error('learning worker exited')));
    worker = made;
    return made;
  };
  const send = <T>(message: Extract<ToWorker, { id: number }>, host: RunnerHost | undefined): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      pending.set(message.id, { host, resolve: resolve as (v: unknown) => void, reject });
      workerOf().postMessage(message);
    });
  return {
    learn: (job, host) => send<LearnOutcome>({ type: 'learn', id: ++jobs, job }, host),
    check: (job) => send<CheckOutcome>({ type: 'check', id: ++jobs, job }, undefined),
    async close() {
      const stopping = worker;
      worker = undefined;
      await stopping?.terminate();
    },
  };
}

/** The worker thread's side: the registered estimators over the database, every job answered in turn. */
async function startWorker(init: WorkerInit): Promise<void> {
  const port = parentPort;
  if (port === null) return;
  const [
    { ALL_ENTRIES },
    { FEATURES },
    { loadFeatureConfig },
    { openDatabase },
    { WeekendRepository },
    tracks,
    { committedTrackFiles, declaredValue, holds },
    { ratingsFor },
  ] = await Promise.all([
    import('@pitwall/analysis'),
    import('../../features/index.generated.ts'),
    import('../../feature-config.ts'),
    import('../../storage/db.ts'),
    import('../../storage/weekend-repository.ts'),
    import('../../track-files/load.ts'),
    import('../defaults.ts'),
    import('../../ratings-files/load.ts'),
  ]);
  const db = openDatabase(init.dbPath);
  const sources = { tracks: committedTrackFiles(tracks.TRACKS_DIR, (trackId, dir) => tracks.loadTrackFile(trackId, dir)), ratings: ratingsFor(null).file };
  const byKey = new Map(ALL_ENTRIES.map((e) => [e.key, e]));
  const work = learnWork({
    estimators: FEATURES.flatMap((f) => f.estimators ?? []),
    entries: ALL_ENTRIES,
    declared: (profile, key) => {
      const e = byKey.get(key);
      return e === undefined || !holds(e, profile) ? undefined : declaredValue(e, profile, sources);
    },
    ctx: { config: loadFeatureConfig(init.dataDir, FEATURES) },
    repo: new WeekendRepository(db, { rulesVersion: init.rulesVersion }),
    track: (row) => (row.pwrecPath === null ? tracks.loadTrackFile(row.trackId, tracks.TRACKS_DIR) : tracks.recordingTrack(row.pwrecPath, row.trackId, tracks.TRACKS_DIR)),
  });
  let waits = 0;
  const waiting = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
  let turn: Promise<void> = Promise.resolve();
  port.on('message', (m: ToWorker) => {
    if (m.type === 'waited') {
      const w = waiting.get(m.waitId);
      waiting.delete(m.waitId);
      if (m.error === undefined) w?.resolve();
      else w?.reject(new Error(m.error));
      return;
    }
    const post = (message: FromWorker): void => port.postMessage(message);
    const host: RunnerHost = {
      wait: (refs) =>
        new Promise<void>((resolve, reject) => {
          const waitId = ++waits;
          waiting.set(waitId, { resolve, reject });
          post({ type: 'wait', id: m.id, waitId, refs });
        }),
      progress: (progress) => post({ type: 'progress', id: m.id, progress }),
    };
    // one job at a time, in the order sent
    turn = turn.then(async () => {
      try {
        const value = m.type === 'learn' ? await work.learn(m.job, host) : await work.check(m.job);
        post({ type: 'done', id: m.id, value });
      } catch (error) {
        post({ type: 'failed', id: m.id, error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
      }
    });
  });
}

if (!isMainThread && (workerData as Partial<WorkerInit> | null)?.learnWorker === true) void startWorker(workerData as WorkerInit);

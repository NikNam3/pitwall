// Learning in the bridge (race model Plan 2 Task M7; design §9; math §9.3; R22, R25a, R29, R33, R37; C32, C58, C61, C62a):
// one manual run over the sessions the user chose fits every profile, in the learning runner off the thread that
// applies frames, and becomes the preview (`profiles.preview`) the user saves whole or not at all.
//
// - A learn: the chosen sessions read through `readStoredSlices` (one feed per session); a stale one handed to the
//   bridge's one rebuild service first and read once current (C61; review B4); a session of an open round skipped
//   (`openRound`); `runChain` over the rest; the preview: each session's own value per profile
//   (`observe(measure(session))` against the run's values), and per profile the entries that move, the largest move in
//   units of its old total spread (Δσ), `fresh` and `stale` (R37). Progress is published while it runs.
// - Staleness (math §9.3, R22, R25a), computed only at a learn or preview and when a session's rebuild completes
//   (`onRebuilt`), for current sessions only, measured in the runner: a value is flagged (never recomputed, never
//   dropped) when a session statistic it rests on changed, a value it used changed, its estimator's version changed, a
//   session it rests on was excluded from its profile, its game version is not the newest stored session's, or its
//   hyperparameters are not the newest saved run's. A rebuild that changes no statistic flags nothing.
import type { ProfilesPreview, ProfilesPreviewRun, TopicName } from '@pitwall/contracts';
import type { EntryKey, LearnHyper, ProfileId, ProfileValue, SessionRef } from '@pitwall/domain';
import type { ValueFor } from '../../hub/topic-hub.ts';
import type { Logger } from '../../log.ts';
import type { CheckRepository } from '../check/stored-slices.ts';
import type { SessionKey } from '../../storage/db.ts';
import type { RebuildEvents, RebuildService } from '../../storage/rebuild-service-types.ts';
import type { ProfileStore } from '../store.ts';
import { buildPreview, staleRefs, statsWanted } from './preview.ts';
import { fingerprint } from './spreads.ts';
import type { CheckOutcome, LearnRunner, RunnerHost, RunnerProgress } from './worker.ts';

export type LearnRequest = { sessions: SessionRef[]; hyper: LearnHyper };

export type LearnServiceDeps = {
  /** The data dir: its profiles, correction files and per-session statistics cache. */
  dataDir: string;
  store: ProfileStore;
  /** The stored sessions: a chosen session's rows (each feed's key), what the rebuild service is handed. */
  repo: Pick<CheckRepository, 'sessionsOf'>;
  /** The bridge's one rebuild service (C61): stale chosen sessions are handed to it; its completions trigger staleness. */
  rebuild: Pick<RebuildService, 'ensureCurrent'> & RebuildEvents;
  /** The rules version this bridge computes (C61). */
  rulesVersion: string;
  runner: LearnRunner;
  log?: Logger;
};

const TOPIC: TopicName = 'profiles.preview';

/**
 * Publishes `profiles.preview` (C54, C55: the bridge's state, by the module owning it) now and on every value the
 * service publishes (`onPreview`); returns the unsubscribe. `serve.ts` calls it once the service is made.
 */
export function publishPreview(service: Pick<LearnService, 'current' | 'onPreview'>, hub: { publishGlobal(topic: TopicName, valueFor: ValueFor): void }): () => void {
  const now = service.current();
  hub.publishGlobal(TOPIC, () => now);
  return service.onPreview((value) => hub.publishGlobal(TOPIC, () => value));
}

const sameRef = (a: SessionRef, b: SessionRef): boolean => a.sessionUid === b.sessionUid && a.weekendId === b.weekendId;
const plainRef = (r: SessionRef): SessionRef => ({ sessionUid: r.sessionUid, weekendId: r.weekendId });

/**
 * The bridge's learning (M7). Made, it routes the store's `profiles.learn.preview` to `learn` (`routeLearning`) and
 * listens to the rebuild service's completions (`onRebuilt`).
 */
export class LearnService {
  readonly #deps: LearnServiceDeps;
  readonly #listeners = new Set<(value: ProfilesPreview) => void>();
  readonly #unsubscribe: () => void;
  #current: ProfilesPreview = { preview: null };
  /** Every learn and staleness check, one at a time in the order asked. */
  #turn: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(deps: LearnServiceDeps) {
    this.#deps = deps;
    deps.store.routeLearning((action) => {
      if (this.#closed) return { ok: false, reason: 'closed' };
      this.learn({ sessions: action.sessions, hyper: action.hyper }).catch((error: unknown) => deps.log?.error({ err: error }, 'learning failed'));
      return { ok: true };
    });
    this.#unsubscribe = deps.rebuild.onRebuilt((key) => this.#rebuilt(key));
  }

  /**
   * One fit-everything run over `req.sessions` under `req.hyper` (R33): published as `profiles.preview` (with `progress`
   * while it runs, without once done), held by the store for a save (`holdPreview`), and returned.
   */
  learn(req: LearnRequest): Promise<ProfilesPreviewRun> {
    return this.#queue(() => this.#learn(req));
  }

  /** The value `profiles.preview` publishes now: the newest preview, `{ preview: null }` before any. */
  current(): ProfilesPreview {
    return this.#current;
  }

  /** Calls `listener` with every value `profiles.preview` publishes (each progress step and the finished run); returns the unsubscribe. */
  onPreview(listener: (value: ProfilesPreview) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Resolves once every staleness check a rebuild completion started has finished. */
  async settled(): Promise<void> {
    let seen: Promise<void> | undefined;
    while (seen !== this.#turn) {
      seen = this.#turn;
      await seen;
    }
  }

  /** Stops listening and closes the runner. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#unsubscribe();
    this.#listeners.clear();
    await this.settled();
    await this.#deps.runner.close();
  }

  /** Runs `work` after everything queued before it. */
  #queue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#turn.then(work);
    this.#turn = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  #publish(value: ProfilesPreview): void {
    this.#current = value;
    for (const listener of [...this.#listeners]) listener(value);
  }

  /** Each value of a profile as the store resolves it now, without what it came from (undefined: none). */
  #currentValues(): (profile: ProfileId, key: EntryKey) => ProfileValue | undefined {
    const { store } = this.#deps;
    const byProfile = new Map<ProfileId, Record<EntryKey, ProfileValue> | null>();
    return (profile, key) => {
      let values = byProfile.get(profile);
      if (values === undefined) {
        try {
          values = Object.fromEntries(Object.entries(store.resolved(profile)).map(([k, { resolvedFrom: _from, ...v }]) => [k, v]));
        } catch {
          values = null;
        }
        byProfile.set(profile, values);
      }
      return values?.[key];
    };
  }

  /** Flags what staleness finds against the runner's fresh numbers (math §9.3). */
  #flagStale(outcome: Pick<CheckOutcome, 'stats' | 'versions' | 'newestGameVersion'>): void {
    const { store } = this.#deps;
    const refs = staleRefs({ profiles: store.list(), entries: store.entries(), current: this.#currentValues(), declared: (p, k) => store.declared(p, k), outcome, hyper: store.lastRun()?.hyper ?? null });
    store.markStaleValues(refs);
  }

  async #learn(req: LearnRequest): Promise<ProfilesPreviewRun> {
    const { store, repo, rebuild, runner, rulesVersion, dataDir } = this.#deps;
    const started = performance.now();
    const ranAt = new Date().toISOString();
    const chosen = req.sessions.map(plainRef).filter((r, i, all) => all.findIndex((x) => sameRef(x, r)) === i);
    const progress: NonNullable<ProfilesPreviewRun['progress']> = { rebuilt: 0, toRebuild: 0, measured: 0, toMeasure: chosen.length, estimated: 0, toEstimate: 0 };
    const showProgress = (): void =>
      this.#publish({
        preview: { fingerprint: '', hyper: req.hyper, ranAt, durationMs: performance.now() - started, sessions: { used: [], chosen: chosen.length, fresh: [] }, progress: { ...progress }, summary: [], profiles: {} },
      });
    showProgress();

    const profiles = store.list();
    const host: RunnerHost = {
      // a chosen stale session through the one rebuild service, then read once current (C61; review B4); any other
      // stale session stays as it is (it counts for the rounds only)
      wait: async (refs) => {
        const mine = refs.filter((r) => chosen.some((c) => sameRef(c, r)));
        progress.toRebuild += mine.length;
        showProgress();
        for (const ref of mine) {
          const keys: SessionKey[] = repo
            .sessionsOf(ref.weekendId)
            .filter((row) => row.sessionUid === ref.sessionUid)
            .map((row) => ({ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar }));
          await rebuild.ensureCurrent(keys);
          progress.rebuilt++;
          showProgress();
        }
      },
      progress: (p: RunnerProgress) => {
        Object.assign(progress, p);
        showProgress();
      },
    };
    const outcome = await runner.learn(
      {
        chosen,
        hyper: req.hyper,
        excluded: Object.fromEntries(profiles.filter((p) => p.excluded.length > 0).map((p) => [p.id, p.excluded.map(plainRef)])),
        rulesVersion,
        dataDir,
        compare: statsWanted(profiles, store.entries(), chosen),
        // every profile in the store gets a value of each entry of its type (R85)
        profiles: profiles.map((p) => p.id),
      },
      host,
    );
    // staleness first: the held preview rests on the store as it is once flagged
    this.#flagStale(outcome);

    const previous = this.#currentValues();
    const values = outcome.result?.values ?? {};
    const used = outcome.sessions.filter((s) => s.read && !s.open).map((s) => s.ref);
    const lastRun = store.lastRun();
    const stored = new Map(store.list().map((p) => [p.id, p]));
    const run = buildPreview({
      outcome,
      hyper: req.hyper,
      fingerprint: fingerprint(JSON.stringify({ ranAt, hyper: req.hyper, used, values })),
      ranAt,
      durationMs: performance.now() - started,
      chosen: chosen.length,
      lastRunSessions: lastRun?.sessions ?? null,
      previous,
      profile: (id) => {
        const p = stored.get(id);
        return p === undefined ? undefined : { excluded: p.excluded, stale: store.staleCount(id) > 0 };
      },
    });
    store.holdPreview(run);
    this.#publish({ preview: run });
    return run;
  }

  /** A session's rebuild completed (review H4): the values resting on it checked against its statistics measured again. */
  #rebuilt(key: SessionKey): void {
    if (this.#closed) return;
    const ref = plainRef(key);
    void this.#queue(async () => {
      const { store, runner, rulesVersion, dataDir } = this.#deps;
      const compare = statsWanted(store.list(), store.entries(), [ref]);
      if (compare.length === 0) return;
      this.#flagStale(await runner.check({ session: ref, compare, rulesVersion, dataDir }));
    }).catch((error: unknown) => this.#deps.log?.error({ err: error, sessionUid: key.sessionUid, weekendId: key.weekendId }, 'staleness after a rebuild not checked'));
  }
}

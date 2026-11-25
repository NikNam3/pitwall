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
// Test phase: types and signatures only; the bodies are the implement phase's.
import type { ProfilesPreview, ProfilesPreviewRun, TopicName } from '@pitwall/contracts';
import type { LearnHyper, SessionRef } from '@pitwall/domain';
import type { ValueFor } from '../../hub/topic-hub.ts';
import type { Logger } from '../../log.ts';
import type { CheckRepository } from '../check/stored-slices.ts';
import type { RebuildEvents, RebuildService } from '../../storage/rebuild-service-types.ts';
import type { ProfileStore } from '../store.ts';
import type { LearnRunner } from './worker.ts';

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

const NOT_YET = 'M7: learning in the bridge is the implement phase\'s';

/**
 * Publishes `profiles.preview` (C54, C55: the bridge's state, by the module owning it) now and on every value the
 * service publishes (`onPreview`); returns the unsubscribe. `serve.ts` calls it once the service is made.
 */
export function publishPreview(service: Pick<LearnService, 'current' | 'onPreview'>, hub: { publishGlobal(topic: TopicName, valueFor: ValueFor): void }): () => void {
  void service;
  void hub;
  throw new Error(NOT_YET);
}

/**
 * The bridge's learning (M7). Made, it routes the store's `profiles.learn.preview` to `learn` (`routeLearning`) and
 * listens to the rebuild service's completions (`onRebuilt`).
 */
export class LearnService {
  constructor(deps: LearnServiceDeps) {
    void deps;
    throw new Error(NOT_YET);
  }

  /**
   * One fit-everything run over `req.sessions` under `req.hyper` (R33): published as `profiles.preview` (with `progress`
   * while it runs, without once done), held by the store for a save (`holdPreview`), and returned.
   */
  learn(req: LearnRequest): Promise<ProfilesPreviewRun> {
    void req;
    throw new Error(NOT_YET);
  }

  /** The value `profiles.preview` publishes now: the newest preview, `{ preview: null }` before any. */
  current(): ProfilesPreview {
    throw new Error(NOT_YET);
  }

  /** Calls `listener` with every value `profiles.preview` publishes (each progress step and the finished run); returns the unsubscribe. */
  onPreview(listener: (value: ProfilesPreview) => void): () => void {
    void listener;
    throw new Error(NOT_YET);
  }

  /** Resolves once every staleness check a rebuild completion started has finished. */
  settled(): Promise<void> {
    throw new Error(NOT_YET);
  }

  /** Stops listening and closes the runner. */
  close(): Promise<void> {
    throw new Error(NOT_YET);
  }
}

// The rebuild service's interface (C61, SP4.3e spec §4.3 item 3a; Task 0c, built in a later task): it brings stored
// sessions to the current rules version before they are used, one session at a time, off the thread that applies
// frames, by priority; the planning round's replay (C62d) runs in the same worker and queue.
import type { Association, ProfileSnapshot, RaceConditions, RaceLength, RunSnapshot, SessionRef } from '@pitwall/domain';
import type { SessionKey } from './db.ts';

/** Who waits, highest first: a confirmed basis of a running session, a planning replay, any other first read. */
export type RebuildPriority = 'runningBasis' | 'planning' | 'firstRead';

/**
 * A planning round's replay (C62d): the qualifying's recording replayed to its end with `basisOverride` as its basis in
 * place of the recording's basis sidecar and its `basisChosen` decisions, the race assumptions (`laps`, `raceLength`
 * (contract change 10), `sets`, `conditions`: the race's forecast in place of the qualifying's) and `profiles`, the round's profile snapshot (the
 * current one of the qualifying's linked drivers, C62c) in place of the recording's profiles sidecar. `laps` `null`
 * (not known yet, C3): the replay reads the qualifying's race samples only and builds no job input.
 */
export type ReplayJob = {
  pwrecPath: string;
  basisOverride: SessionKey[];
  laps: number | null;
  raceLength: RaceLength | 'unknown';
  sets: 'carried' | 'fresh';
  conditions: RaceConditions;
  profiles: ProfileSnapshot | null;
  /**
   * C62d, contract change 9 (review I2): the current resolved run snapshot with the qualifying's final association as its
   * start, in place of the qualifying's `.snapshot.json` (none: declared defaults); and each practice session's final
   * association as of when the round opened, which `basisOf` only applies (the worker has no data dir).
   */
  snapshot?: RunSnapshot | null;
  associations?: { session: SessionRef; association: Association }[];
};

export type RebuildService = {
  /**
   * Resolves once every session of `refs` is current (C61): a stale one is rebuilt from its recording, a current one
   * waits for nothing. `onProgress` is told the sessions done of the total; `priority` defaults to `firstRead`.
   */
  ensureCurrent(refs: readonly SessionKey[], opts?: { priority?: RebuildPriority; onProgress?: (done: number, total: number) => void }): Promise<void>;
  /** The planning replay, in the same worker and queue as the rebuilds. */
  replayToEnd<T>(job: ReplayJob, priority: RebuildPriority): Promise<T>;
  /** Finishes the session being rebuilt, drops the queue and stops the worker. */
  close(): Promise<void>;
};

/** The rebuild service's completion event (race model Plan 2 Task M7; review H4): what the learning's staleness listens to. */
export type RebuildEvents = {
  /**
   * Calls `listener` with each session (one feed's key) once its rebuild completed: its new log swapped in, current
   * (math §9.3: staleness when a session's rebuild completes). A session that was current already, or whose rebuild
   * failed, is not announced. Returns the unsubscribe.
   */
  onRebuilt(listener: (session: SessionKey) => void): () => void;
};

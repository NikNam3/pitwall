import type { DriverProfile, Insight, Known, PriorsSnapshot, ProfilesView, SessionTime, TrackData } from '@pitwall/domain';
import type { FrameMetrics } from '../frame/metrics.ts';
import type { HistoryDelta, Projection } from '../log/types.ts';
import type { Situation } from '../situations/situation.ts';
import type { LiveState } from '../state/live-state.ts';
import type { BasisContext } from '../state/basis-context.ts';
import type { ChangeTag } from '../step/types.ts';
import type { DeepReadonly } from '../util/deep-readonly.ts';

export type CalculatorId = string;

/** When a calculator is due, measured in session time (spec 7.3). */
/**
 * `ourCrossing`: a mini-sector crossing of one of our cars was appended (SP4.2 spec 3.1). `leaderLap`: a lap record with
 * `positionAtEnd` 1 was appended, or a rewind (SP4.3a spec 5). `onChange`: only when one of the listed changes happened
 * since the last run, or a rewind (SP4.3b spec §5.2).
 */
/** An `onChange` cadence with `hz` also runs once `1000 / hz` ms passed since its last run (SP4.3c Task 12s). */
export type Cadence = 'frame' | { hz: number } | 'lapCompleted' | 'pitStop' | 'sessionChange' | 'ourCrossing' | 'leaderLap' | { onChange: readonly ChangeTrigger[]; hz?: number };

/**
 * A change an `onChange` cadence runs on: a change tag (C40); `leaderLap`, a lap record with `positionAtEnd` 1 appended;
 * `ourLap`, a lap record (any status) of one of our cars (the player's or the teammate's) appended (SP4.3b spec §8.1);
 * `sessionSettings`, the session's game settings differ from those at the unit's last run (the `session` tag alone
 * also marks every other Session packet value); `basis`, the basis in `view.basis` differs from the one at the unit's
 * last run (a `basisChosen` decision, or the session-start basis entering); `profiles`, `view.profiles`' snapshot
 * fingerprint or association differs from the one at the unit's last run (the start snapshot entering at `startAt`, a
 * `snapshotChosen`, an `association` decision; race model M8, review B1). Both are scheduler-derived, not change tags
 * (C40), and count as affecting the unit whatever it reads.
 */
export type ChangeTrigger = ChangeTag | 'leaderLap' | 'ourLap' | 'sessionSettings' | 'basis' | 'profiles';

/**
 * What a calculator reads: a part of the engine state, the feed health, the run's driver profiles (`view.drivers`,
 * C62c), or another calculator's output.
 */
export type Dependency = ChangeTag | 'feed' | 'drivers' | { calculator: CalculatorId };

/** Feed health: the frame counters plus what the bridge's feed monitor measures. */
export type FeedMetricsView = FrameMetrics & {
  packetsPerSecond: number;
  latencyMs?: number;
  connected: boolean;
  msSinceLastPacket: number;
  /** Incomplete over closed frames in the last 10 s of receive time, 0..100. */
  lossPercent: number;
  /** Closed frames that `lossPercent` is measured over; a small sample says little. Absent when the feed does not count them. */
  lossWindowFrames?: number;
  /** The `packetFormat` of a wrong-format packet seen in the last 10 s. */
  wrongFormat?: number;
};

/**
 * Everything a calculator or analysis may see (C39), read-only: the live state, the situation (the machine's open spans
 * and the weekend phase, C20), the history (the projection, C28; with `situation` it answers membership, so the view is
 * a `MembershipSource`, C26), the delta and change tags, the basis's sessions, the config, the priors, the
 * track, the driver profiles, the run snapshot (`profiles`), the feed health and the outputs of the units it reads.
 */
export type EngineView = {
  /** The live state (C8): values only; no open trackers, log, signals (C13), projection or frame number. */
  live: DeepReadonly<LiveState>;
  /** The machine's open spans by sub-machine and the weekend phase (C20); closed spans are in `history.spans`. */
  situation: Situation;
  /** The projection (C28): the log as readers see it, closed spans by sub-machine included. */
  history: Projection;
  delta: HistoryDelta;
  changed: ReadonlySet<ChangeTag>;
  /**
   * The projections of the basis's sessions (C62): of the newest `basisChosen` decision in the projection, else of the
   * session-start basis; absent until the player's seat is known.
   */
  basis: DeepReadonly<BasisContext> | undefined;
  /** The effective config of the run, by section key (see `defineConfig`); fixed for the run (C47). */
  config: DeepReadonly<Record<string, Record<string, number | string | boolean>>>;
  /**
   * The run's priors snapshot (C62a), built by the scheduler with `priorsOf`: the snapshot of the newest
   * `calibrationChosen` decision in the projection, else the session-start one; `notApplicable` without one. A unit
   * that reads it declares `decisions` in its `reads`.
   */
  priors: Known<DeepReadonly<PriorsSnapshot>>;
  /** The session's track file without its provenance (C39, C62b); fixed for the run; `notApplicable` without a file. */
  track: Known<DeepReadonly<TrackData>>;
  /**
   * Per car slot, its linked driver's profile from the run's profile snapshot (C39, C62c), built by the scheduler with
   * `driversOf`; `notApplicable` for an unlinked slot and without a snapshot. Fixed for the run; which frames of the car
   * it applies to is the car-driver sub-machine's (C17). A unit that reads it declares `drivers` in its `reads`.
   */
  drivers: readonly Known<DeepReadonly<DriverProfile>>[];
  /**
   * The profiles a unit may see (C39, C62a, C62c): from the run snapshot in force (the one the projection's newest
   * `snapshotChosen` decision names, else the session-start one), the association at the frame and the values of every
   * profile it names for a role plus every population profile's; `notApplicable` without a snapshot. A unit that reads
   * it declares `decisions` in its `reads`.
   */
  profiles: Known<DeepReadonly<ProfilesView>>;
  feed: FeedMetricsView;
  /** Outputs of the calculators run before this one in the same pass. */
  outputs: ReadonlyMap<CalculatorId, unknown>;
};

type CalculatorBase = {
  id: CalculatorId;
  reads: Dependency[];
  cadence: Cadence;
};

/** Pure, no state. */
export type QuickCalculator<Out> = CalculatorBase & {
  kind: 'quick';
  compute(view: EngineView): Out;
  insights?(out: Out, prev: Out | undefined, view: EngineView): Insight[];
};

/**
 * State allowed only as an accumulator (C31): a pure fold over projection entries and config, so `init` over the
 * projection equals `update` step by step. `output` combines the fold with the frame's view (live state, open spans).
 */
export type IncrementalCalculator<Acc, Out> = CalculatorBase & {
  kind: 'incremental';
  /** From scratch over the existing projection. */
  init(view: EngineView): Acc;
  update(acc: Acc, delta: HistoryDelta, view: EngineView): Acc;
  output(acc: Acc, view: EngineView): Out;
  insights?(out: Out, prev: Out | undefined, view: EngineView): Insight[];
};

/** Method syntax above keeps `QuickCalculator<X>` assignable to the `unknown` form. */
export type Calculator = QuickCalculator<unknown> | IncrementalCalculator<unknown, unknown>;

/**
 * An expensive, asynchronous computation (later Monte Carlo). The bridge turns it into the quick calculator
 * `job:<id>` (these `reads`, `cadence: trigger`, `compute: prepare`), so the scheduler decides when it is due and
 * demand whether it is needed. `prepare` extracts a structured-cloneable input from the view; the module at `module`
 * exports `run(input, rng)` and runs in a worker thread. `Out` is what `run` resolves to.
 */
/** A job's trigger calculator id: `job:<id>` (C51); the one place it is spelled. */
export const jobCalculatorId = (jobId: string): CalculatorId => `job:${jobId}`;

/** Whether `id` is a job's trigger calculator (C30: every job is re-triggered on a rewind). */
export const isJobTrigger = (id: CalculatorId): boolean => id.startsWith('job:');

export type Job<In, Out> = {
  kind: 'job';
  id: CalculatorId;
  reads: Dependency[];
  trigger: Cadence;
  prepare(view: EngineView): In;
  module: URL;
  /**
   * A job run in parts (SP4.3b Q4 D): `split` cuts the prepared input into at least one part, the runner runs every
   * part's `run` at once, one worker each, and `merge` joins their outputs, in the parts' order, into the job's result.
   * Both pure and cheap; they run on the runner's thread. Without it the input runs whole in one worker.
   */
  parts?: { split(input: In): In[]; merge(outs: Out[]): Out };
  /** Phantom marker that ties `Out` to the job; never set. */
  readonly out?: Out;
};

/** A raised insight, or the key of one that no longer holds. */
export type InsightChange = { type: 'raised'; insight: Insight } | { type: 'resolved'; key: string; at: SessionTime };

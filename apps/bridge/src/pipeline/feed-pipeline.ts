// One feed end to end (spec 4): PacketSource → decode → SessionTracker → SessionProcessor → TopicHub,
// with the feed's health, its session files and its storage alongside.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ConfigEffectiveValue, ProfilesActive, ProfilesAssociation } from '@pitwall/contracts';
import { CAR_STATUS, carsInSessionOf, copyPlain, driverRoleNow, type BasisContext, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import { carId, carKeyOf, sessionUidString, toSessionTime, type Association, type RunSnapshots, type CalibrationActiveValue, type CarId, type CarKey, type DecisionRecord, type FeedId, type Known, type LiveSeat, type PriorsSnapshot, type ProfileSnapshot, type RunPriors, type SavedPlan, type SessionBasis, type SessionUid, type StoredSessionRef, type SessionTime, type TeamId, type TrackFile, type TrackId, type WeekendPhase } from '@pitwall/domain';
import type { CalibrationStore } from '../calibration/store.ts';
import type { ProfileStore, SlotIdentity } from '../drivers/store.ts';
import { profilesSidecarPath, recordingProfiles } from './profile-sidecar.ts';
import { BasisRun, type BasisInputs, type BasisProgress } from './basis-run.ts';
import { recordingBasis, shownPlanOf, type PlanEntry, type RecordedBasis, type ShownPlan } from './basis-sidecar.ts';
import { CalculatorRegistry, SessionTracker, type Frame, type FrameMetrics, type InsightChange, type TrackerEvent } from '@pitwall/engine';
import { decode, PacketId, peekHeader, type Packet } from '@pitwall/protocol';
import { effectiveConfig, overriddenFields, recordingConfig, sessionConfigPath, sessionConfigSidecar, type FeatureConfig } from '../feature-config.ts';
import type { Feature } from '../features/feature.ts';
import { feedStatusOf } from '../features/feed-status/feed-status.ts';
import type { TopicHub } from '../hub/topic-hub.ts';
import type { PacketSource, RawPacket } from '../input/packet-source.ts';
import { FeedJobs } from '../jobs/feed-jobs.ts';
import type { JobResult } from '../jobs/job-runner.ts';
import type { WorkerLimit } from '../jobs/worker-limit.ts';
import type { Logger } from '../log.ts';
import { readPwrec, readPwrecMeta } from '../pwrec/reader.ts';
import { PwrecWriter } from '../pwrec/writer.ts';
import type { Db, SessionKey, SessionRow, StoredSessionRow } from '../storage/db.ts';
import { SessionFile, sessionRecordingName } from '../storage/session-files.ts';
import type { ReplacedLog } from '../storage/storage-writer.ts';
import { isStale, WeekendRepository } from '../storage/weekend-repository.ts';
import { loadTrackFile, recordingTrack, TRACKS_DIR, trackSidecarPath } from '../track-files/load.ts';
import { decisionsSidecarPath, noRunPriors, priorsSidecarPath, readSidecar, recordingDecisions, writeSidecar, type GivenDecision, type RecordedDecision, type RecordedRun } from './decision-sidecars.ts';
import { RecordedPlacement } from './decision-placement.ts';
import { FeedAlerts, type WriteFailure } from './feed-alerts.ts';
import { demandOf } from './demand.ts';
import type { CalcStats } from '../dev/calc-stats.ts';
import { FeedMonitor } from './feed-monitor.ts';
import { sessionClock, type SessionClock } from './session-clock.ts';
import { playerCarOf, SessionProcessor } from './session-processor.ts';
import { SessionStorage, type SessionStorageOptions, type StorageMode } from './session-storage.ts';
import { StaleSweep } from './stale-sweep.ts';
import type { PlanDecision, TeamFeeds } from './team-feeds.ts';
import { TopicPublisher } from './topic-publisher.ts';
import { finalAssociation, namingsBefore, startAssociation, type SeatNaming, type StartSlots } from '../profiles/association/association.ts';
import type { SessionDecision, SessionFeeds } from '../profiles/association/session-feeds.ts';
import { compoundCode } from '../profiles/basis/slots-association.ts';
import { decodedSnapshots, gameVersionOf, readSnapshotSidecar, type LiveSnapshot, type RecordedSnapshot } from '../profiles/snapshot/index.ts';
import { SnapshotRun, type SlotsKnown } from '../profiles/snapshot/run.ts';

/** The game's driver id of a human driver's slot (Participants): it names no AI driver (C62c). */
const HUMAN_DRIVER_ID = 255;

/** `profiles.active`'s last sent value of a run that publishes none (a replay of a recording without a snapshot sidecar). */
const NOT_PUBLISHED = '\0not published';

/**
 * Each actual compound of the session as known now (C62c; supervisor ruling Q3): every compound a car in the session runs
 * and the compounds of the player car's tyre sets (the weekend's allocation, once known), as game codes in code order.
 */
function compoundsOf(view: EngineView, inSession: readonly boolean[], player: CarId): number[] {
  const codes = new Set<number>();
  const add = (compound: Parameters<typeof compoundCode>[0]): void => {
    const code = compoundCode(compound);
    if (code !== undefined) codes.add(code);
  };
  view.live.cars.forEach((car, slot) => {
    if (inSession[slot] === true) add(car.tyres.actualCompound);
  });
  const sets = view.live.cars[player]?.tyres.sets;
  if (sets?.known === true) for (const set of sets.value.sets) add(set.actualCompound);
  return [...codes].sort((a, b) => a - b);
}

/** `compoundsOf` over the slots the start association takes: car-status has them in the session and Participants named them (C43). */
function sessionCompounds(view: EngineView, player: CarId): number[] {
  const inSession = new Set<number>(carsInSessionOf(view.situation.byMachine[CAR_STATUS]));
  return compoundsOf(view, view.live.cars.map((car, slot) => inSession.has(slot) && car.updatedAt.participants !== undefined), player);
}

export type FeedPipelineOptions = {
  feedId: FeedId;
  source: PacketSource;
  hub: TopicHub;
  /**
   * The calculators, jobs and topic bindings. Feed and write-failure insights reach clients only through an
   * `insights` binding. Every job needs a `bindJob` binding and every bound job a feature that lists it, else the
   * constructor throws `JobDeclarationError`.
   */
  features: readonly Feature[];
  log: Logger;
  /**
   * The job-worker limit this feed's jobs share with every other feed given the same instance (Task 18b); unset gives
   * the feed's jobs a limit of their own (`MAX_JOB_WORKERS`).
   */
  workerLimit?: WorkerLimit;
  /**
   * The pipeline serves the UI (C49: `pitwall live`, `replay`, `dev --replay`): every job and the units it reads run on
   * their trigger throughout the session, subscribed or not. Unset (a run that serves no UI: reprocess, a rebuild, a
   * score run), a job runs on demand like every other unit.
   */
  servesUi?: boolean;
  /**
   * The effective calculator config (see `loadFeatureConfig`), fixed for the pipeline's run; unset means the defaults
   * of the declared keys. Each session file gets a copy as `<file>.config.json`.
   */
  config?: FeatureConfig;
  /**
   * The database; with `recordingsDir` also one `.pwrec.gz` per session. `sourcePath` is the recording being
   * processed: its start dates the sessions, so a replay stores the same times on every run, and its absolute path
   * is stored as the sessions' recording (`reprocess` reads them from there). `rulesVersion`: the rules version the logs
   * are stored with (C61). `mode`: `append` (default, live) appends each session's log as it grows; `replace` (a
   * rebuild of a recording) writes it once, at the session's end, replacing the stored one (C24). `rebuild`: live, when
   * a session starts that continues no stored recording, rebuilds every other stored session not complete (C59). Live, with
   * `recordingsDir`, a session whose key is stored with a recording continues that recording after a restart (C59); live,
   * a key stored complete is never replaced or reopened: its packets are ignored (C24).
   */
  storage?: {
    db: Db;
    rulesVersion: string;
    mode?: StorageMode;
    recordingsDir?: string;
    sourcePath?: string;
    rebuild?: (row: StoredSessionRow) => Promise<void>;
    /**
     * A rebuild (`replace`) that keeps an unended session open (C59, C61): when the recording ends without its last
     * session's end, that session is written as the stopped live run left it (no closing span, the frame still being
     * assembled not applied), its row incomplete, so the live run that continues the recording appends to it.
     */
    keepUnendedOpen?: boolean;
    /** Live: called once a session's log is stored complete (`serve` recomputes the calibration store, ruling R14). */
    onStored?: () => void;
    /** A rebuild (`replace`): called with each log it replaced, as written (the offline rebuild's worker threads, C61). */
    onReplaced?: (replaced: ReplacedLog) => void;
    /** The database the sessions' reads go to, when not `db`, and the hook on each read (`SessionStorageOptions`). */
    readDb?: Db;
    onRead?: SessionStorageOptions['onRead'];
  };
  /**
   * Live: the calibration store's slice a run uses (C62a, spec 3.3). A session starts on the track's preselection
   * (marked used), and `commitDecision` takes a picked set's snapshot from it. Without it (and without `recorded`) a run
   * has no priors (`notApplicable`) and takes no picks. `trackOf` finds a picked set's track before any session on the
   * feed; without it such a pick is rejected.
   */
  calibration?: Pick<CalibrationStore, 'preselect' | 'snapshotOf' | 'markUsed'> & Partial<Pick<CalibrationStore, 'trackOf'>>;
  /**
   * A replay: the recording's priors and decisions sidecars (`recordingDecisions`, C38, C76). Every session starts on
   * their priors, and each decision is handed to the running session before the record it was committed at.
   */
  recorded?: RecordedRun;
  /**
   * Live: the profile store's slice a run uses (C62c, SP4.3a spec 4). Each session asks it once, at its start, for the
   * profile snapshot of its slots; the snapshot is fixed for the run, goes to `<file>.profiles.json` and to the scheduler
   * as `SchedulerInput.drivers`. Without it (and without `recordedProfiles`) a run's `drivers` is `null`. The pipeline
   * also tells it the feed's human seats as they change (`feedSeats`, SP4.3b2 Task 10), and none once a session ends
   * or the feed stops.
   */
  profiles?: Pick<ProfileStore, 'snapshotFor' | 'feedSeats'>;
  /** A replay: the recording's profiles sidecar (`recordingProfiles`, C38); `null` for a recording without one. */
  recordedProfiles?: ProfileSnapshot | null;
  /**
   * Live: the session basis's inputs (C61, C62; SP4.3e spec §4.2): at a session's first Participants it is preselected
   * (the seat's earlier sessions of the weekend and `lastChoice.read(team, track)`), starts on the preselection's current
   * sessions, writes `<file>.basis.json` `{ start, preselected }`, and the stale ones are made current with
   * `rebuild.ensureCurrent` (priority `runningBasis`; no frame waits) and enter by a `basisChosen` naming the whole
   * preselection, unless a basis was chosen since. A feed joining its team is handed the team's newest choice once its
   * sessions are current. Without it (and without `recordedBasis`) a session's basis is the seat's earlier sessions of
   * the weekend, stale ones left out. With `recordedBasis` (a replay or reprocess) only its `rebuild` is used: the
   * sessions the sidecar's `start` and the recorded `basisChosen` decisions name are made current before the first frame
   * (priority `firstRead`), and the run waits for them (C61).
   */
  basis?: BasisInputs;
  /**
   * A replay or reprocess: the recording's basis sidecar (`recordingBasis`, C38); every session starts on its `start`,
   * never preselects and never commits; `null`: a recording without one (the seat's earlier sessions of the weekend, C62).
   * Its recorded plan choices (`plans`, R20) are shown in `basis.active` before the record they reached the live feed at.
   */
  recordedBasis?: RecordedBasis | null;
  /** Where debug dumps go; without it none are written. */
  dumpsDir?: string;
  /** Names the session files and dates live sessions. Default `Date.now`. */
  wallClock?: () => number;
  /**
   * Live only: re-evaluates the feed's health every `everyMs`, at `clock()` (the source's receive clock), so a
   * silent feed turns stale without a packet arriving. Replays leave it out and stay clock-free.
   */
  staleCheck?: { clock: () => number; everyMs: number };
  /** Dev mode: times every calculator run. */
  calcStats?: CalcStats;
  /** Test aid (`PITWALL_E2E_INSIGHT`): the key of one critical insight raised when the pipeline starts; see `FeedAlerts.raiseTestInsight`. */
  testInsight?: string;
  /** Live only: whether realism mode is on for the next session; read when a session starts and fixed for it. Replays use the config's value. */
  realismNextSession?: () => boolean;
  /**
   * The track file of a session's track id, resolved once when the session starts (C62b). Default: the committed file
   * (`loadTrackFile(id, TRACKS_DIR)`); a pipeline built from a recording passes `recordingTrack(file, id, TRACKS_DIR)`.
   */
  tracks?: (trackId: number) => Known<TrackFile>;
  /**
   * The bridge's team bookkeeping (C1a): the pipeline reports its session uid when a session starts and its player car's
   * team once the session's Participants name it.
   */
  teams?: TeamFeeds;
  /**
   * Live: the session's association (C62c, C76; race model Plan 2 Task M6). At the session's first frame with its slots
   * known the pipeline builds the start association from the `namings()` made before the session started (its first
   * run's start for a continued recording; `namingsBefore`, `startAssociation`), publishes it as
   * `profiles.association`, and joins `feeds` with its session uid: every `association` decision of the session reaches
   * its engine with the next frame and its decisions sidecar with its record index, a human role's entry with the role's
   * seat (team + race number) and the time it was committed (`RecordedDecision.seat`, `.committedAt`; R27); the newest
   * per role committed before it joined is handed to it then. `profiles.association` follows each decision. It leaves
   * at the session's end.
   */
  association?: { feeds: SessionFeeds; namings: () => readonly SeatNaming[] };
  /**
   * Live: the run snapshot (C62a as changed by contract changes 5 and 7, C76; race model Plan 2 Task M5). Once the
   * session's slots are known: `store.ensureFor` (track, teams, AI driver ids only, compounds), `ratingsFor(gameVersion)`,
   * the start association and the start snapshot of `store.resolvedAll()`, reading no stored session (a later feed of
   * the session starts on the session's start snapshot); the sidecar `<file>.snapshot.json` with `startAt` the record
   * index of the next record; `SchedulerInput.profiles` from that frame on, `profiles.active` published. On a store
   * change whose resolved values' fingerprint differs from the newest snapshot of the session: a snapshot appended to the
   * sidecar and `snapshotChosen` committed on every feed of the session through `feeds`, once. A continued recording
   * keeps its sidecar's `start` and `startAt`. Ignored by a replay (`recorded` or `recordedSnapshot`).
   */
  runSnapshot?: LiveSnapshot;
  /**
   * A replay, reprocess or rebuild: the recording's snapshot sidecar and its decoding (C38). The start snapshot enters at
   * its `startAt` (a sidecar without one: at the frame its slots are known); a recording without one runs on declared
   * defaults from the frame its slots are known, built in memory. Nothing is written beside the recording and the store
   * is never touched (C59). `profiles.active` and `profiles.association` are published as the live run published them.
   */
  recordedSnapshot?: RecordedSnapshot;
  /**
   * Live: the run's sweep of stale stored sessions (C59, C1a), shared by every feed of the run: the pipeline tells it its
   * first Session packet and asks it to sweep when a session starts that continues nothing. Unset, a pipeline that
   * continues recordings and has `storage.rebuild` sweeps on its own, as the run's one feed.
   */
  staleSweep?: Pick<StaleSweep, 'request' | 'sessionSeen'>;
  /**
   * Live: the feed's UDP port, written as the meta `listenPort` of each session's recording (the startup restore finds a
   * feed's sessions by it); unset writes `0`. Not part of the log (C61).
   */
  listenPort?: number;
  /**
   * The bridge's planning module (C62d, SP4.3e spec §4.3): told when a session of the feed starts (after the feed's
   * topics start over) and when one ended (`finish` applied, as a live end or `session.end` ends it; not when the
   * pipeline is stopped), and asked at a live race's start for the plan decisions to commit.
   */
  planning?: PlanningHooks;
  /**
   * The planning replay (C62d): each session's basis is `basisOverride`'s for the player's seat (its team and race
   * number), in place of the one storage gives (the recording's own basis). Unset: storage's.
   */
  basisOverride?: (player: CarKey) => BasisContext | undefined;
  /**
   * The planning replay (C62d): each session that ends (`finish` applied; not when the pipeline is stopped) is handed
   * over once, its run as of its end, before the next one starts. Nothing keeps it for planning.
   */
  onEnded?: (ended: EndedSession & { view: EngineView; finalPass: FinalPass }) => void;
};

/**
 * R78's final pass of an ended session (`SessionProcessor.finalPass`), handed only to `onEnded` (the planning replay's
 * hook), never to a live feed's ended session.
 */
export type FinalPass = SessionProcessor['finalPass'];

/**
 * A session of the feed that ended, as the planning module is told it: its key, its track, its weekend phase, the basis
 * its run used last (`undefined` without one), the player's seat (`undefined` before Participants), and `closed`, which
 * settles once its recording and storage are closed (a replay of the recording reads it whole then).
 */
export type EndedSession = {
  key: SessionKey;
  trackId: number;
  phase: WeekendPhase;
  basis: SessionBasis | undefined;
  seat: CarKey | undefined;
  closed: Promise<void>;
};

/** A feed's running race as a plan choice reads it: its team, track, its team's car slots by race number, its decisions. */
export type PlanTarget = { team: TeamId; trackId: TrackId; cars: ReadonlyMap<number, CarId>; decisions: readonly DeepReadonly<DecisionRecord>[] };

/** What a feed's pipeline tells the planning module (`FeedPipelineOptions.planning`). */
export type PlanningHooks = {
  /** `trackId`: the starting session's track (`undefined` for a pipeline made anew, before any session). */
  sessionStarted(feedId: FeedId, trackId?: TrackId): void;
  sessionEnded(feedId: FeedId, ended: EndedSession): void;
  /** A live session's team became known: the player car's seat (team, race number) on the session's track, for this run only. */
  seatKnown?(feedId: FeedId, seat: CarKey, trackId: TrackId): void;
  /**
   * A live race's first frame with its team known, on the team's first feed (C62d, C76): the team's last chosen or
   * saved plan on the track (`undefined` for "none") and its plan decisions, which the team's feeds commit.
   */
  raceStarted?(race: PlanTarget): RaceStartPlan;
};

/** The race-start commit (C62d): the team's last chosen or saved plan (`undefined`: none) and its plan decisions. */
export type RaceStartPlan = { plan: SavedPlan | undefined; decisions: PlanDecision[] };

/**
 * The race's slots of `team` by race number (C62): the live state's identity (values) of the slots car-status has in
 * the session (C43) whose team is `team`; a slot Participants has not filled yet is left out.
 */
const teamCarsOf = (view: EngineView, team: TeamId): Map<number, CarId> => {
  const inSession = new Set<number>(carsInSessionOf(view.situation.byMachine[CAR_STATUS]));
  const cars = new Map<number, CarId>();
  view.live.cars.forEach((car, slot) => {
    if (!inSession.has(slot) || car.updatedAt.participants === undefined) return;
    const key = carKeyOf(car.identity);
    if (key.teamId === team && !cars.has(key.raceNumber)) cars.set(key.raceNumber, carId(slot));
  });
  return cars;
};

/** A feed's session uid and its player car's team (`null` before Participants), as reported to `teams`. */
type Seat = { sessionUid: string; team: TeamId | null };

/**
 * Where the feed is: the newest frame's session time and the player's lap. The time is the game's own, not the race
 * clock: `--at-time` and the dev supervisor's restart (`jumpToTime`) name a moment of the recording by it.
 */
export type FeedPosition = { sessionTimeMs: number; playerLap: number };

type SessionStarted = Extract<TrackerEvent, { type: 'sessionStarted' }>;

/**
 * How frame assembly ended a session (C5): at its end (`SEND`), by the next session (`replaced`) or at the end of the
 * input (`streamEnd`).
 */
export type SessionEndReason = Extract<TrackerEvent, { type: 'sessionEnded' }>['reason'];

/** A starting session's storage key, as its first Session packet gives it. */
const keyOfStart = (event: SessionStarted): SessionKey => ({
  sessionUid: sessionUidString(event.sessionUid),
  weekendId: String(event.session.weekendLinkIdentifier),
  playerCar: playerCarOf(event.session),
});
const sameKey = (a: SessionKey, b: SessionKey): boolean => a.sessionUid === b.sessionUid && a.weekendId === b.weekendId && a.playerCar === b.playerCar;

/** The answer to a pick (`commitDecision`), as the WebSocket server sends it back (C73). */
export type DecisionResult = { ok: true } | { ok: false; reason: 'invalid' | 'notSupported'; message: string };

/** A session's decisions as its decisions sidecar holds them, and where that sidecar goes (none without a session file). */
type SessionDecisions = { trackId: number; file: string | undefined; decisions: RecordedDecision[] };

/** The track sidecar of a session without a valid track file (C62b). */
const NOT_APPLICABLE_SIDECAR = { known: false, reason: 'notApplicable' } as const;

/**
 * A session continued after a bridge restart (C59), as its first run left it: its recording (resumed; none for an ended
 * session's restore, which records nothing), its start and its sidecars, which the continued run keeps as they are (C38,
 * C47: fixed for the session). The session that the replay of the recording starts takes them.
 */
type Continuation = {
  file: SessionFile | undefined;
  /** The recording, stored as the session's (`pwrec_path`). */
  pwrecPath: string;
  startedAt: string;
  config: FeatureConfig;
  /** Per config key, the fields the first run's `config.json` set, as its sidecar recorded them (`config.effective`). */
  overridden: Record<string, string[]>;
  track: (trackId: number) => Known<TrackFile>;
  priors: RunPriors;
  decisions: RecordedDecision[];
  profiles: ProfileSnapshot | null;
  /** The first run's basis sidecar (C62); `null` for a recording without one. */
  basis: RecordedBasis | null;
  /** The first run's snapshot sidecar (C59, C62a): its `start` and `startAt` are kept; `null` for a recording without one. */
  snapshots: RunSnapshots | null;
};

/**
 * The continued run's config (C47, C59): the recorded one with `realism.enabled` as the first run's sidecar holds it.
 * Live, realism is the setting's at session start, not a declared key, so `recordingConfig` alone does not keep it.
 */
function withRecordedRealism(config: FeatureConfig, recordingPath: string, log: Logger): FeatureConfig {
  const enabled = readSidecar(sessionConfigPath(recordingPath), (json) => {
    const realism = typeof json === 'object' && json !== null ? (json as Record<string, unknown>)['realism'] : undefined;
    const value = typeof realism === 'object' && realism !== null ? (realism as Record<string, unknown>)['enabled'] : undefined;
    return typeof value === 'boolean' ? value : null;
  }, log);
  return typeof enabled === 'boolean' ? { ...config, realism: { ...config.realism, enabled } } : config;
}

/** A projected decision as the plan decision it was given as (without its frame); `undefined` for any other decision. */
const planDecisionOf = (record: DecisionRecord): PlanDecision | undefined => {
  switch (record.kind) {
    case 'calibrationChosen':
      return undefined;
    case 'planCommitted':
      return record.slot === undefined ? { kind: record.kind, carId: record.carId, policy: record.policy } : { kind: record.kind, carId: record.carId, policy: record.policy, slot: record.slot };
    case 'planSaved':
      return { kind: record.kind, carId: record.carId, slot: record.slot, policy: record.policy };
    case 'planRemoved':
      return { kind: record.kind, carId: record.carId, slot: record.slot };
    case 'planCleared':
      return { kind: record.kind, carId: record.carId };
    case 'basisChosen':
    case 'snapshotChosen':
    case 'association':
      return undefined;
  }
};

/** A decision or calibration edit that arrived during a restart's restore, as the pipeline was asked it. */
type QueuedDecision =
  | { kind: 'pick'; setId: string | null }
  | { kind: 'edit'; setId: string }
  | { kind: 'plan'; decision: PlanDecision }
  | { kind: 'basis'; basis: SessionBasis }
  | { kind: 'shown'; plan: ShownPlan }
  | { kind: 'end' };

/** A recorded plan choice: the plan as committed and the frame its decisions describe (R22). */
type RecordedPlan = Pick<PlanEntry, 'frame' | 'plan'>;

/** Recorded plan choices as the placement module hands them out, before the record each reached the live feed at (R20). */
const placedPlans = (basis: RecordedBasis | null | undefined): Array<{ recordIndex: number; decision: RecordedPlan }> =>
  (basis?.plans ?? []).map(({ at, frame, plan }: PlanEntry) => ({ recordIndex: at, decision: { frame, plan } }));

/**
 * A restart's restore under way: the packets that arrive meanwhile wait in `buffer`, the decisions and calibration
 * edits in `decisions`, each in arrival order. `trackId` is the stored session's track: a pick is judged against it on
 * arrival (C73).
 */
type Restore = { key: SessionKey; trackId: number; buffer: RawPacket[]; decisions: QueuedDecision[]; done: Promise<void> };

/** A basis as plain data of its own (an ended session's, handed to the planning module). */
const basisCopy = (basis: DeepReadonly<SessionBasis>): SessionBasis => ({
  practice: basis.practice.map((ref) => ({ ...ref })),
  qualifying: basis.qualifying === null ? null : { ...basis.qualifying },
});

/**
 * A session's storage whose basis is the planning replay's (`basisOverride`, C62d) in place of the one storage gives.
 */
class OverriddenBasisStorage extends SessionStorage {
  readonly #basis: (player: CarKey) => BasisContext | undefined;

  constructor(db: Db, opts: ConstructorParameters<typeof SessionStorage>[1], basis: (player: CarKey) => BasisContext | undefined) {
    super(db, opts);
    this.#basis = basis;
  }

  override weekendContext(_row: SessionRow, player: CarKey): BasisContext | undefined {
    return this.#basis(player);
  }

  override basisContext(_basis: SessionBasis, player: CarKey): BasisContext | undefined {
    return this.#basis(player);
  }
}

/**
 * Runs one feed: every datagram updates the feed's health, the tracker splits the stream into sessions and frames,
 * and each session runs in its own `SessionProcessor`. Nothing a datagram does throws out of the pipeline:
 * decode errors are counted, write failures become insights, bugs are logged.
 */
export class FeedPipeline {
  /** Settles once the source is done, the last session has ended and its file is closed; rejects with a source failure. */
  readonly done: Promise<void>;
  readonly #o: FeedPipelineOptions;
  readonly #feedId: FeedId;
  readonly #log: Logger;
  readonly #config: FeatureConfig;
  /** Per config key, the fields `config.json` set (`config.effective`). */
  readonly #overridden: Record<string, string[]>;
  readonly #registry: CalculatorRegistry;
  readonly #demand: ReturnType<typeof demandOf>;
  readonly #publisher: TopicPublisher;
  readonly #jobs: FeedJobs;
  readonly #tracker: SessionTracker;
  readonly #monitor = new FeedMonitor();
  readonly #alerts: FeedAlerts;
  readonly #wallClock: () => number;
  readonly #sessionClock: SessionClock;
  readonly #tracks: (trackId: number) => Known<TrackFile>;
  readonly #done: PromiseWithResolvers<void> = Promise.withResolvers();
  /** Session files still closing; each leaves the set once closed. */
  readonly #closing = new Set<Promise<void>>();
  #session: SessionProcessor | undefined;
  /** The running session's basis (C62); `undefined` without a running session. */
  #basisRun: BasisRun | undefined;
  /** The last session that ended, file closed; it stays evaluable for late subscribers until the next session starts. */
  #ended: SessionProcessor | undefined;
  #lastReceivedAtMs = 0;
  #position: FeedPosition | undefined;
  #staleTimer: NodeJS.Timeout | undefined;
  #started = false;
  /** `stop()` was called: the sessions still open end before their input did. */
  #stopped = false;
  /** A replay's recorded decisions by the record index they go before. */
  readonly #recorded: RecordedPlacement<GivenDecision>;
  /** A replay's recorded plan choices (the basis sidecar's `plans`, R20) by the record index they go before. */
  readonly #recordedPlans: RecordedPlacement<RecordedPlan>;
  /** The newest session's decisions (kept once it ended: a pick then only marks its set used). */
  #decisions: SessionDecisions | undefined;
  /** The newest session's seat as last reported to `teams`. */
  #seat: Seat | undefined;
  /** The running session's player seat as last told to the planning module (R19); reset at each session start. */
  #noticedSeat: CarKey | undefined;
  /** The newest session reached its race's first frame with its team known (the race-start commit's moment, C62d). */
  #raceStarted = false;
  /** Live: a stored session's recording being restored (C59); set from its first Session packet until it is live. */
  #restore: Restore | undefined;
  /** The continued session's first run, while its recording replays: the session the replay starts takes it. */
  #continuation: Continuation | undefined;
  /** The datagrams being processed are the replay of a continued recording (C59). */
  #replaying = false;
  /**
   * The session whose packets are ignored (C59): ended by the user (`endSession`), or live a key stored complete, which is
   * never replaced or reopened (C24). Nothing of it is recorded, stored or published, the feed's health aside, until a
   * session of another key starts.
   */
  #closedKey: SessionKey | undefined;
  /**
   * From a session's end (grace expiry, `session.end`, the source's end) until the next session's first packet: the feed
   * has no session, so its silence is not stale (C52).
   */
  #betweenSessions = false;
  /** Live, continuing recordings: the run's stale sweep (`staleSweep`, or the feed's own). */
  readonly #sweep: Pick<StaleSweep, 'request' | 'sessionSeen'> | undefined;
  /** The feed has received its first Session packet (told to the sweep). */
  #sawSession = false;
  /** How the newest session that ended ended, as frame assembly split it (`sessionEnded`'s reason). */
  #newestEnd: SessionEndReason | undefined;
  /**
   * The running session's association (C62c; `association`): `joined` once its slots are known (the leave of
   * `SessionFeeds`), `start` its start association once built, `published` the `profiles.association` value last sent.
   */
  #association: { session: SessionProcessor; startedAt: string; start: { association: Association; human: readonly boolean[] } | undefined; published: string | undefined } | undefined;
  /** The running session's membership of `SessionFeeds` (C76): the leave once its slots are known, live only. */
  #scope: { session: SessionProcessor; leave: (() => void) | undefined } | undefined;
  /**
   * The running session's run snapshot (`runSnapshot`, `recordedSnapshot`; a replay's wins) and the `profiles.active`
   * value last sent; `undefined` without either.
   */
  #snapshotRun: { session: SessionProcessor; run: SnapshotRun; published: string | undefined } | undefined;
  /** The game version (`<major>.<minor>`) of the newest decoded packet's header; `null` before any. */
  #gameVersion: string | null = null;
  /** The records the source delivered so far, and the index of the one being delivered (a replay's record index, C76). */
  #delivered = 0;
  #delivering = 0;
  /** A replay's snapshot sidecar decoded against today's entries (C62a); `null` without one (declared defaults). */
  readonly #recordedSnapshots: RunSnapshots | null;
  /** A replay's start snapshot by the record index it entered the live run at (`startAt`, C38). */
  readonly #recordedStart: RecordedPlacement<RunSnapshots>;

  constructor(opts: FeedPipelineOptions) {
    this.#o = opts;
    this.#feedId = opts.feedId;
    this.#log = opts.log;
    // Fixed for the run; changing the config from the UI at runtime comes later (it needs a new sidecar per change).
    this.#config = effectiveConfig(opts.features, opts.config);
    this.#overridden = overriddenFields(opts.config);
    this.#jobs = new FeedJobs(opts.features, (result) =>
      this.#guarded('job result', () => this.#onJobResult(result)),
      opts.workerLimit,
    );
    this.#registry = CalculatorRegistry.build([...opts.features.flatMap((feature) => feature.calculators), ...this.#jobs.calculators]);
    this.#demand = demandOf(opts.features, this.#registry, { jobsAlways: opts.servesUi === true });
    this.#publisher = new TopicPublisher({ feedId: opts.feedId, hub: opts.hub, features: opts.features, log: opts.log });
    this.#tracker = new SessionTracker({ feedId: opts.feedId });
    this.#alerts = new FeedAlerts(opts.feedId);
    this.#wallClock = opts.wallClock ?? Date.now;
    this.#tracks = opts.tracks ?? ((trackId) => loadTrackFile(trackId, TRACKS_DIR, opts.log));
    this.#sessionClock = sessionClock({ sourcePath: opts.storage?.sourcePath, wallClock: this.#wallClock, log: opts.log });
    this.#recorded = new RecordedPlacement(opts.recorded?.decisions ?? []);
    this.#recordedPlans = new RecordedPlacement(placedPlans(opts.recordedBasis));
    this.#recordedSnapshots = this.#decodeRecordedSnapshots();
    const startAt = this.#recordedSnapshots?.startAt ?? null;
    this.#recordedStart = new RecordedPlacement(startAt === null || this.#recordedSnapshots === null ? [] : [{ recordIndex: startAt, decision: this.#recordedSnapshots }]);
    this.#sweep = this.#ownSweep();
    this.done = this.#done.promise;
    this.done.catch(() => {});
    opts.teams?.connect(opts.feedId, this);
  }

  /**
   * The user picked a calibration set, or `defaults` (`null`), for the running session (`calibration.choose`, C62a,
   * C76; spec 3.3): the set's current snapshot joins the run's priors and the priors sidecar, the decision
   * `calibrationChosen { setId, snapshot }` goes to the runner with the next frame and, with its record index, to the
   * decisions sidecar; the set is marked used. Without a running session a pick only marks the set used (the newest
   * session's track; before any session, the set's own track). An unknown set (of the newest session's track, or before
   * any session of any track) is rejected, with or without a running session (C73); `defaults` before any session
   * changes nothing. A pipeline without a calibration store takes no picks. During a restart's restore (C59) a pick is
   * judged at once against the stored session's track, as outside a restore: an unknown set is rejected, any other pick
   * is answered ok and queued, and committed once the run is live (`#applyQueued`).
   */
  commitDecision(setId: string | null): DecisionResult {
    const calibration = this.#o.calibration;
    if (calibration === undefined) return { ok: false, reason: 'notSupported', message: 'this feed takes no calibration picks' };
    const restore = this.#restore;
    if (restore !== undefined) {
      if (setId !== null && calibration.snapshotOf(restore.trackId, setId) === undefined) {
        return { ok: false, reason: 'invalid', message: `no calibration set ${setId} on track ${restore.trackId}` };
      }
      return this.#queue({ kind: 'pick', setId });
    }
    const run = this.#decisions;
    const session = this.#session;
    if (run === undefined) {
      if (setId === null) return { ok: true };
      const trackId = calibration.trackOf?.(setId);
      if (trackId === undefined) return { ok: false, reason: 'invalid', message: `no calibration set ${setId}` };
      calibration.markUsed(trackId, setId, this.#now());
      return { ok: true };
    }
    const snapshot: PriorsSnapshot | undefined = setId === null ? undefined : calibration.snapshotOf(run.trackId, setId);
    if (setId !== null && snapshot === undefined) {
      return { ok: false, reason: 'invalid', message: `no calibration set ${setId} on track ${run.trackId}` };
    }
    if (session === undefined) {
      if (setId !== null) calibration.markUsed(run.trackId, setId, this.#now());
      return { ok: true };
    }
    this.#choose(session, run, setId, snapshot);
    if (setId !== null) calibration.markUsed(run.trackId, setId, this.#now());
    return { ok: true };
  }

  /**
   * A calibration edit of the set `setId` was applied (C62a, C76): a running session on that set commits
   * `calibrationChosen` with the set's new snapshot, exactly as a pick does. Nothing is committed without a running
   * session, for a run on another set or on `defaults`, when the snapshot's fingerprint is the run's active one, or when
   * the set is gone (a delete: the run keeps the snapshot it has, ruling R29). During a restart's restore (C59) the edit
   * is queued and judged once the run is live (`#applyQueued`). Never throws.
   */
  calibrationEdited(setId: string): void {
    this.#guarded('calibration edit', () => {
      const calibration = this.#o.calibration;
      if (calibration === undefined) return;
      if (this.#restore !== undefined) {
        this.#queue({ kind: 'edit', setId });
        return;
      }
      const run = this.#decisions;
      const session = this.#session;
      if (run === undefined || session === undefined) return;
      const active = session.activeChoice;
      if (active.setId !== setId) return;
      const snapshot = calibration.snapshotOf(run.trackId, setId);
      if (snapshot === undefined || snapshot.fingerprint === active.snapshot) return;
      this.#choose(session, run, setId, snapshot);
    });
  }

  /**
   * Commits `calibrationChosen { setId, snapshot }` to the running session: the snapshot joins the run's priors, the
   * decision goes to the runner with the next frame and, placed at the session's record index, to the decisions sidecar.
   */
  #choose(session: SessionProcessor, run: SessionDecisions, setId: string | null, snapshot: PriorsSnapshot | undefined): void {
    const decision: GivenDecision = { kind: 'calibrationChosen', setId, snapshot: snapshot?.fingerprint ?? null };
    session.decide(decision, snapshot);
    run.decisions.push(session.place(decision));
    if (run.file !== undefined) {
      this.#writeSidecar(priorsSidecarPath(run.file), session.priors);
      this.#writeSidecar(decisionsSidecarPath(run.file), run.decisions);
    }
  }

  /** The running session's race laps; `undefined` without a running session. */
  totalLaps(): number | undefined {
    return this.#session?.totalLaps;
  }

  /** The running session's projected decisions (C28); `undefined` without a running session. */
  planDecisions(): readonly DeepReadonly<DecisionRecord>[] | undefined {
    return this.#session?.decisions;
  }

  /**
   * A plan decision for the running session (`plan.commit`, `plan.clear`, `plan.save`, `plan.remove`, `plan.activate`;
   * C76, SP4.3b spec §8.2, SP4.3d spec §6.1), as `PlanRouting` hands
   * it to each of the team's feeds: it goes to the runner with the next frame and, placed at the session's record index,
   * to the decisions sidecar. Without a running session it is not taken. During a restart's restore (C59) it is answered
   * ok and queued: it is committed once the run is live (`#applyQueued`).
   */
  commitPlan(decision: PlanDecision): DecisionResult {
    if (this.#restore !== undefined) return this.#queue({ kind: 'plan', decision });
    const run = this.#decisions;
    const session = this.#session;
    if (run === undefined || session === undefined) return { ok: false, reason: 'notSupported', message: 'this feed runs no session' };
    session.decide(decision);
    run.decisions.push(session.place(decision));
    if (run.file !== undefined) this.#writeSidecar(decisionsSidecarPath(run.file), run.decisions);
    return { ok: true };
  }

  /**
   * A plan choice reached the feed (C62d; ruling R20), as `TeamFeeds.showToTeam` hands it with the choice's plan
   * decisions: `basis.active` shows it, and the basis sidecar records it at the session's record index, where its
   * decisions were placed. Without a running session nothing changes; during a restart's restore it waits for the run.
   */
  showPlan(plan: ShownPlan): void {
    if (this.#restore !== undefined) {
      this.#queue({ kind: 'shown', plan });
      return;
    }
    const session = this.#session;
    if (session === undefined) return;
    this.#guarded('plan shown', () => this.#basisRun?.choosePlan(session.place(plan).recordIndex, plan));
  }

  /**
   * A basis for the running session (`basisChosen`, C62, C76), as `BasisRouting` hands it to each of the team's feeds
   * once its sessions are current, or as the session's own preselection enters: it goes to the runner with the next
   * frame, which loads the named sessions of the feed's own seat (`BasisRun.registered`), and, placed at the session's
   * record index, to the decisions sidecar. Without a running session it is not taken; during a restart's restore it is
   * answered ok and queued (`#applyQueued`).
   */
  commitBasis(basis: SessionBasis): DecisionResult {
    if (this.#restore !== undefined) return this.#queue({ kind: 'basis', basis });
    const run = this.#decisions;
    const session = this.#session;
    if (run === undefined || session === undefined) return { ok: false, reason: 'notSupported', message: 'this feed runs no session' };
    const decision: GivenDecision = { kind: 'basisChosen', basis };
    session.decide(decision);
    run.decisions.push(session.place(decision));
    if (run.file !== undefined) this.#writeSidecar(decisionsSidecarPath(run.file), run.decisions);
    return { ok: true };
  }

  /**
   * The stored sessions of `basis` of the running session's seat (C62): what to make current before it enters (C61);
   * none without a running session or before its first Participants named the seat.
   */
  basisKeys(basis: SessionBasis): SessionKey[] {
    return this.#session === undefined ? [] : (this.#basisRun?.keysOf(basis) ?? []);
  }

  /** The rebuild of a chosen basis's sessions, for `basis.active`: its progress, `null` once done. */
  basisRebuilding(progress: BasisProgress): void {
    this.#guarded('basis progress', () => this.#basisRun?.rebuilding(progress));
  }

  /** The running session's track id; `undefined` without a running session. */
  runningTrackId(): number | undefined {
    return this.#session?.trackId;
  }

  /**
   * The user ends the running session's recording now (`session.end`, C59, C73): the session finishes exactly as at its
   * input's end (the frame being assembled applied, `runner.finish`, the closing spans stored, the row complete, the
   * recording closed with its end record), and the rest of that session's packets is ignored until a Session packet of
   * another key arrives; `feed.status` shows the session ended. Without a running session it is `invalid`. During a
   * restart's restore it is answered ok and queued: the restored session ends once the run is live (`#applyQueued`).
   */
  endSession(): DecisionResult {
    if (this.#restore !== undefined) return this.#queue({ kind: 'end' });
    const session = this.#session;
    if (session === undefined) return { ok: false, reason: 'invalid', message: 'this feed runs no session' };
    this.#guarded('session end', () => {
      for (const event of this.#tracker.end()) this.#handle(event, this.#lastReceivedAtMs);
    });
    this.#closedKey = session.key;
    this.#guarded('session end', () => this.#checkFeed(this.#lastReceivedAtMs));
    return { ok: true };
  }

  /** The session the feed runs now, or restores (C59); `undefined` without one. A stale sweep never rebuilds it. */
  runningSession(): SessionKey | undefined {
    return this.#restore?.key ?? this.#session?.key;
  }

  start(): void {
    if (this.#started) throw new Error('FeedPipeline: already started');
    this.#started = true;
    const { source, staleCheck, testInsight } = this.#o;
    if (testInsight !== undefined) this.#publishInsights(this.#alerts.raiseTestInsight(testInsight, this.#sessionTime()));
    const ready = this.#recordedBasisCurrent();
    const begin = (): void => source.start((packet) => this.#onPacket(packet));
    if (ready === undefined) begin();
    else void ready.then(() => this.#guarded('replay start', () => !this.#stopped && begin()));
    if (staleCheck !== undefined) {
      // While a restart's restore replays a recording, the packets wait in its buffer: the feed is not silent.
      this.#staleTimer = setInterval(() => this.#guarded('stale check', () => {
        if (this.#restore === undefined) this.#tick(staleCheck.clock());
      }), staleCheck.everyMs);
    }
    this.#finish().then(this.#done.resolve, this.#done.reject);
  }

  /**
   * A replay or reprocess with the bridge's rebuild service (`recordedBasis` with `basis`; C38, C61, C62): the stored
   * sessions its basis sidecar's `start` names, and those of every recorded `basisChosen`, are made current before its
   * first frame (`ensureCurrent`, priority `firstRead`), so it runs on the sessions the live run had. Its seat is not known
   * before its first frame: every stored seat of a named session is made current. `undefined`: nothing to wait for (a live
   * run, none stale, no rebuild service); a failed rebuild is logged and the replay runs without the stale sessions.
   */
  #recordedBasisCurrent(): Promise<void> | undefined {
    const { recordedBasis, recorded, basis, storage } = this.#o;
    if (basis === undefined || storage === undefined || (recordedBasis === undefined && recorded === undefined)) return undefined;
    const bases: SessionBasis[] = [
      ...(recordedBasis ? [recordedBasis.start] : []),
      ...(recorded?.decisions ?? []).flatMap(({ decision }) => (decision.kind === 'basisChosen' ? [decision.basis] : [])),
    ];
    const refs = bases.flatMap((b) => [...b.practice, ...(b.qualifying === null ? [] : [b.qualifying])]);
    if (refs.length === 0) return undefined;
    let keys: SessionKey[];
    try {
      const stale = new Map<string, SessionKey>();
      for (const row of new WeekendRepository(storage.db, { log: this.#log, rulesVersion: storage.rulesVersion }).rowsOf(refs)) {
        if (isStale(row, storage.rulesVersion)) stale.set(`${row.sessionUid}@${row.weekendId}/${row.playerCar}`, { sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar });
      }
      keys = [...stale.values()];
    } catch (error) {
      this.#log.error({ feedId: this.#feedId, err: error }, "the recorded basis's sessions not read: the replay runs without the stale ones");
      return undefined;
    }
    if (keys.length === 0) return undefined;
    return basis.rebuild.ensureCurrent(keys, { priority: 'firstRead' }).catch((error: unknown) => {
      this.#log.error({ feedId: this.#feedId, err: error }, "the recorded basis not made current: the replay runs without the stale sessions");
    });
  }

  /**
   * The hub's subscriptions changed (wire `TopicHub`'s `onDemandChange` to it): the running session takes the new set
   * of needed calculators and evaluates the newly needed ones at once (ruling R9); a later session reads the set when
   * it starts. Once a session has ended, it still answers until the next one starts, so a subscriber that arrives
   * after a replay has finished gets the final values. Harmless before any session.
   */
  demandChanged(): void {
    this.#guarded('demand change', () => (this.#session ?? this.#ended)?.demandChanged());
  }

  /** The newest frame's position; undefined before any frame, and still readable after the source ended. */
  position(): FeedPosition | undefined {
    return this.#position;
  }

  /** Stops the source and resolves once `done` has settled; the feed's job runner is closed by then. */
  async stop(): Promise<void> {
    this.#stopped = true;
    if (!this.#started) {
      this.#started = true;
      this.#done.resolve();
    }
    await this.#o.source.stop();
    await this.done.catch(() => {});
  }

  async #finish(): Promise<void> {
    let failure: { error: unknown } | undefined;
    try {
      await this.#o.source.done;
    } catch (error) {
      failure = { error };
      this.#log.error({ feedId: this.#feedId, err: error }, 'packet source failed');
    }
    // A restore under way finishes first: its buffered packets are written and applied before the session ends.
    while (this.#restore !== undefined) await this.#restore.done;
    clearInterval(this.#staleTimer);
    this.#guarded('stream end', () => {
      const events = this.#tracker.end();
      // A rebuild that keeps an unended session open (C59): the recording ended before its session did, so the session
      // ends as the stopped live run's did.
      const unended = !this.#stopped && this.#o.storage?.keepUnendedOpen === true
        && events.some((event) => event.type === 'sessionEnded' && event.reason === 'streamEnd');
      for (const event of events) {
        // A stop ends the session before its input did (C59): a frame still being assembled never closed, so it is not
        // applied; the run that continues the recording applies it once its packets are all there.
        if (event.type === 'frame' && (this.#stopped || unended)) continue;
        if (event.type === 'sessionEnded' && unended) {
          this.#newestEnd = event.reason;
          this.#endSession(this.#lastReceivedAtMs, { unended: true });
        } else {
          this.#handle(event, this.#lastReceivedAtMs);
        }
      }
    });
    // A feed that stopped runs no seat (C62c).
    this.#reportHumanSeats([]);
    await this.#jobs.close();
    await Promise.all(this.#closing);
    if (failure !== undefined) throw failure.error;
  }

  #onPacket(packet: RawPacket): void {
    // A restore under way (C59): the packet waits for the replay of the recording.
    if (this.#restore !== undefined) {
      this.#restore.buffer.push(packet);
      return;
    }
    if (this.#ignores(packet)) {
      this.#guarded('ignored datagram', () => {
        this.#lastReceivedAtMs = packet.receivedAtMs;
        this.#monitor.onPacket(packet.receivedAtMs);
        this.#checkFeed(packet.receivedAtMs);
      });
      return;
    }
    const stored = this.#storedRecordingOf(packet);
    if (stored !== undefined) this.#startRestore(stored, packet);
    else this.#deliver(packet);
    // Told after the packet started (or began restoring) its session: the sweep then sees it running.
    this.#tellFirstSession(packet);
  }

  /** The feed's first Session packet (of a session uid other than 0) goes to the run's stale sweep (C59, C1a). */
  #tellFirstSession(packet: RawPacket): void {
    if (this.#sawSession || this.#sweep === undefined) return;
    const header = peekHeader(packet.bytes);
    if (header === undefined || header.packetId !== PacketId.session || header.sessionUid === 0n) return;
    this.#sawSession = true;
    this.#guarded('stale sweep', () => this.#sweep?.sessionSeen(this.#feedId));
  }

  /**
   * The feed's own sweep when the run gives none (`staleSweep`): live, continuing recordings, with a rebuild, it is the
   * run's one feed.
   */
  #ownSweep(): Pick<StaleSweep, 'request' | 'sessionSeen'> | undefined {
    if (this.#o.staleSweep !== undefined) return this.#o.staleSweep;
    const storage = this.#o.storage;
    if (!this.#continuesRecordings || storage?.rebuild === undefined) return undefined;
    return new StaleSweep({ feeds: [this.#feedId], db: storage.db, rebuild: storage.rebuild, running: () => [this.runningSession()], log: this.#log });
  }

  #deliver(packet: RawPacket): void {
    // The index of the record being delivered: a replay's record index, as the live run placed it in the session file.
    this.#delivering = this.#delivered++;
    // A replay's decisions go to the running session before the record they were committed at (C76): the frame they
    // land on is the one their live pick landed on. The placement module owns that order.
    // The recorded plan choices likewise go before the record they reached the live feed at (R20), and the recorded
    // start snapshot before the record it entered the live run at (`startAt`, C38).
    this.#recordedStart.deliver(packet, {
      decide: (snapshots) => this.#guarded('recorded snapshot', () => this.#session?.setSnapshots(snapshots)),
      process: (rec) => this.#recordedPlans.deliver(rec, {
        decide: (plan) => this.#guarded('recorded plan', () => this.#basisRun?.showRecorded(plan)),
        process: (record) => this.#recorded.deliver(record, {
          decide: (decision) => this.#guarded('recorded decision', () => this.#session?.decide(decision)),
          process: (r) => this.#process(r),
        }),
      }),
    });
  }

  /** A replay: the recording's snapshot sidecar decoded against today's entries (C62a); a malformed one is none (logged). */
  #decodeRecordedSnapshots(): RunSnapshots | null {
    const recorded = this.#o.recordedSnapshot;
    if (recorded?.sidecar == null) return null;
    try {
      return decodedSnapshots(recorded.sidecar, recorded.entries, recorded.declared);
    } catch (error) {
      this.#log.warn({ feedId: this.#feedId, err: error }, 'snapshot sidecar not decoded: the replay runs on declared defaults');
      return null;
    }
  }

  /** A replay (`recorded` or `recordedSnapshot`): it reads its sidecars, never the store, and writes nothing (C38, C59). */
  get #replays(): boolean {
    return this.#o.recorded !== undefined || this.#o.recordedSnapshot !== undefined;
  }

  /**
   * A datagram of the closed session (C59): its session uid, or uid 0 (which belongs to no running session). A Session
   * packet of another uid starts that session as any datagram does; nothing else reopens the closed one.
   */
  #ignores(packet: RawPacket): boolean {
    const closed = this.#closedKey;
    if (closed === undefined) return false;
    const header = peekHeader(packet.bytes);
    return header !== undefined && (header.sessionUid === 0n || sessionUidString(header.sessionUid) === closed.sessionUid);
  }

  /**
   * Live and storing: whether the session `key` must not run, being the closed one or stored complete (C24, C59: a
   * complete stored session is never replaced or reopened, also after a restart).
   */
  #isClosed(key: SessionKey): boolean {
    const closed = this.#closedKey;
    if (closed !== undefined && sameKey(closed, key)) return true;
    const storage = this.#o.storage;
    if (!this.#storesLive || storage === undefined) return false;
    let complete = false;
    this.#guarded('stored session lookup', () => {
      complete = new WeekendRepository(storage.db, { log: this.#log }).sessionOf(key)?.complete === true;
    });
    return complete;
  }

  /** A live run that stores: it appends each session's log as it grows and replays no recording. */
  get #storesLive(): boolean {
    const storage = this.#o.storage;
    return storage !== undefined && storage.sourcePath === undefined && (storage.mode ?? 'append') === 'append' && this.#o.recorded === undefined;
  }

  /** A live run continues a session's recording (C59): it stores, records sessions itself and replays no recording. */
  get #continuesRecordings(): boolean {
    return this.#storesLive && this.#o.storage?.recordingsDir !== undefined;
  }

  /**
   * Live: the stored session `packet` starts, when it is the Session packet of a session other than the running one
   * whose key (session uid, weekend id, player car) is stored not complete with a recording that is still there (C59);
   * else none. A complete stored session is never continued nor replaced (C24): its key starts no run (`#isClosed`).
   */
  #storedRecordingOf(packet: RawPacket): { row: StoredSessionRow; path: string } | undefined {
    if (!this.#continuesRecordings) return undefined;
    const header = peekHeader(packet.bytes);
    if (header === undefined || header.packetId !== PacketId.session || header.sessionUid === 0n || header.sessionUid === this.#session?.sessionUid) return undefined;
    let found: { row: StoredSessionRow; path: string } | undefined;
    this.#guarded('stored session lookup', () => {
      const decoded = decode(packet.bytes);
      const db = this.#o.storage?.db;
      if (!decoded.ok || decoded.packet.packetId !== PacketId.session || db === undefined) return;
      const key: SessionKey = {
        sessionUid: sessionUidString(header.sessionUid),
        weekendId: String(decoded.packet.weekendLinkIdentifier),
        playerCar: carId(header.playerCarIndex),
      };
      const row = new WeekendRepository(db, { log: this.#log }).sessionOf(key);
      if (row !== undefined && !row.complete && row.pwrecPath !== null && existsSync(row.pwrecPath)) found = { row, path: row.pwrecPath };
    });
    return found;
  }

  /**
   * A restart's restore (C59, spec §5.5): `first` and every packet after it wait in a buffer while the stored recording
   * is resumed and replayed into a new run; then the buffer is written after the resume record and applied, in arrival
   * order, and the run is live. A recording that cannot be resumed is left as it is: the buffered packets then start a
   * session of their own, in a file of its own.
   */
  #startRestore(stored: { row: StoredSessionRow; path: string }, first: RawPacket): void {
    const { sessionUid, weekendId, playerCar } = stored.row;
    const restore: Restore = { key: { sessionUid, weekendId, playerCar }, trackId: stored.row.trackId, buffer: [first], decisions: [], done: Promise.resolve() };
    this.#restore = restore;
    this.#betweenSessions = false;
    restore.done = this.#replayStored(stored, first.receivedAtMs)
      .catch((error: unknown) => {
        this.#log.error({ feedId: this.#feedId, sessionUid: stored.row.sessionUid, pwrecPath: stored.path, err: error }, 'stored recording not continued');
      })
      .finally(() => {
        this.#restore = undefined;
        this.#guarded('restored plans', () => this.#noteRestoredPlans(restore.decisions));
        this.#applyQueued(restore.decisions);
        for (const packet of restore.buffer) this.#deliver(packet);
      });
  }

  /**
   * At a restart's restore end (C59, C76): the plan decisions of the restored session's projection, in order, then the
   * plan decisions queued during the restore (already kept once on arrival, kept again after the older ones), are kept by
   * `teams` for a feed that joins the team later. The projection, not the sidecar: a flashback's void leaves out the ones
   * it undid (C27a, C28). Without a running session or a known team nothing is kept.
   */
  #noteRestoredPlans(queued: readonly QueuedDecision[]): void {
    const teams = this.#o.teams;
    const session = this.#session;
    if (teams === undefined || session === undefined) return;
    for (const record of session.decisions) {
      const decision = planDecisionOf(copyPlain(record) as DecisionRecord);
      if (decision !== undefined) teams.notePlan(this.#feedId, decision);
    }
    for (const entry of queued) if (entry.kind === 'plan') teams.notePlan(this.#feedId, entry.decision);
  }

  /** A decision or calibration edit that arrives during a restart's restore waits for the run to be live; none is rejected for the wait. */
  #queue(decision: QueuedDecision): DecisionResult {
    this.#restore?.decisions.push(decision);
    return { ok: true };
  }

  /**
   * The decisions and calibration edits queued during a restart's restore, in arrival order, once the run is live (C76,
   * like a feed that joins the team later): each goes to the runner with the first live frame and, placed at the
   * session's record index (the first after the resume record), to the decisions sidecar. One the live run does not take
   * (a set deleted meanwhile, no running session) is logged.
   */
  #applyQueued(queued: readonly QueuedDecision[]): void {
    for (const entry of queued) {
      this.#guarded('queued decision', () => {
        if (entry.kind === 'edit') {
          this.calibrationEdited(entry.setId);
          return;
        }
        if (entry.kind === 'shown') {
          this.showPlan(entry.plan);
          return;
        }
        const result = entry.kind === 'pick' ? this.commitDecision(entry.setId)
          : entry.kind === 'plan' ? this.commitPlan(entry.decision)
          : entry.kind === 'basis' ? this.commitBasis(entry.basis)
          : this.endSession();
        if (!result.ok) this.#log.warn({ feedId: this.#feedId, decision: entry, reason: result.reason, message: result.message }, 'a decision sent during the restore was not taken');
      });
    }
  }

  /**
   * Resumes the stored recording at `path` and replays its datagrams into the run, on the receive clock of this process:
   * `firstReceivedAtMs`, the first buffered packet's, lands on the resume record's time, so the run sees the gap the
   * recording holds; the recorded decisions as `#replayRecording` places them, before the buffered packets.
   */
  async #replayStored({ path }: { row: StoredSessionRow; path: string }, firstReceivedAtMs: number): Promise<void> {
    const { writer, resumeT } = await PwrecWriter.resume(path, { wallClockMs: this.#wallClock(), onError: (error) => this.#writeFailed('pwrec', error) });
    const originMs = firstReceivedAtMs - resumeT;
    try {
      await this.#replayRecording(path, new SessionFile({ path, writer, originMs }), originMs);
    } finally {
      // A recording whose replay started no session (no Session packet in it) is closed again as it was resumed.
      const untaken = this.#continuation;
      this.#continuation = undefined;
      await untaken?.file?.close(firstReceivedAtMs);
    }
  }

  /**
   * Replays the recording at `path` into the run as its first run's continuation (`#continuation`: its start and
   * sidecars, `file` the session file the run takes), each record at `t + originMs` on the receive clock. Decisions go
   * before the record they were committed at, as in a reprocess (C76); one committed after the last record goes to the
   * run after it. The continuation stays set when no session took it.
   */
  async #replayRecording(path: string, file: SessionFile | undefined, originMs: number): Promise<void> {
    const log = this.#log;
    const recorded = recordingDecisions(path, log);
    const config = recordingConfig(path, this.#o.features, this.#config, log);
    this.#continuation = {
      file,
      pwrecPath: path,
      startedAt: readPwrecMeta(path).startedAt,
      config: withRecordedRealism(config, path, log),
      overridden: overriddenFields(config),
      // The track file the first run wrote; a recording without that sidecar resolves it as a live session does.
      track: (trackId) => (existsSync(trackSidecarPath(path)) ? recordingTrack(path, trackId, TRACKS_DIR, log) : this.#tracks(trackId)),
      priors: recorded.priors,
      decisions: recorded.decisions,
      profiles: recordingProfiles(path, log),
      basis: recordingBasis(path, log),
      snapshots: readSnapshotSidecar(path, log),
    };
    const placement = new RecordedPlacement(recorded.decisions);
    const recordedPlans = placedPlans(this.#continuation.basis);
    const plans = new RecordedPlacement(recordedPlans);
    let records = 0;
    this.#replaying = true;
    try {
      for await (const record of readPwrec(path)) {
        plans.deliver(record, {
          decide: (plan) => this.#guarded('recorded plan', () => this.#basisRun?.showRecorded(plan)),
          process: (rec) => placement.deliver(rec, {
            decide: (decision) => this.#guarded('recorded decision', () => this.#session?.decide(decision)),
            process: (r) => this.#process({ feedId: this.#feedId, receivedAtMs: r.t + originMs, bytes: r.payload }),
          }),
        });
        records++;
      }
    } finally {
      this.#replaying = false;
    }
    for (const { recordIndex, decision } of recorded.decisions) {
      if (recordIndex >= records) this.#guarded('recorded decision', () => this.#session?.decide(decision));
    }
    for (const { recordIndex, decision } of recordedPlans) {
      if (recordIndex >= records) this.#guarded('recorded plan', () => this.#basisRun?.showRecorded(decision));
    }
  }

  /**
   * The running race (or sprint) as a plan choice reads it (C62d, C76): its team, its track, the team's car slots by race
   * number and its projected decisions; `undefined` without a running race, or before its team is known.
   */
  planTarget(): PlanTarget | undefined {
    const session = this.#session;
    const team = this.#seat?.team ?? null;
    if (session === undefined || team === null || session.weekendPhase.kind !== 'race') return undefined;
    return { team, trackId: session.trackId, cars: teamCarsOf(session.view, team), decisions: session.decisions };
  }

  /** The running session's weekend phase as the machine decided it (C14); `undefined` without a running session. */
  weekendPhase(): WeekendPhase | undefined {
    return this.#session?.weekendPhase;
  }

  /**
   * How the newest session that ended ended, as the engine's frame assembly split the stream (C5, C13: the bridge reads
   * no signal); `undefined` before any session ended. Still readable after the source ended.
   */
  newestSessionEnd(): SessionEndReason | undefined {
    return this.#newestEnd;
  }

  /**
   * The live stale timer at `nowMs` (the receive clock): a session whose SEND grace window has passed ends now, whether or
   * not another packet arrives (C59), exactly as the next packet would end it; then the feed's health is checked.
   */
  #tick(nowMs: number): void {
    for (const event of this.#tracker.expire(nowMs)) this.#handle(event, nowMs);
    this.#checkFeed(nowMs);
  }

  /** One datagram: decoded, pushed through the tracker, recorded in the session file, and the feed's health checked. */
  #process({ receivedAtMs, bytes }: RawPacket): void {
    this.#lastReceivedAtMs = receivedAtMs;
    this.#monitor.onPacket(receivedAtMs);
    this.#guarded('datagram', () => {
      const decoded = decode(bytes);
      if (decoded.ok) {
        this.#gameVersion = gameVersionOf(decoded.packet.header);
        for (const event of this.#tracker.push(decoded.packet, receivedAtMs)) this.#handle(event, receivedAtMs);
        this.#noticeSeat(decoded.packet);
      } else {
        this.#monitor.onDecodeError(decoded.error, receivedAtMs);
        this.#log.debug({ feedId: this.#feedId, error: decoded.error }, 'datagram not decoded');
      }
      this.#session?.record(receivedAtMs, bytes, { replayed: this.#replaying });
      const metrics = this.#tracker.metrics;
      this.#monitor.sample(metrics, receivedAtMs);
      this.#checkFeed(receivedAtMs, metrics);
    });
  }

  #handle(event: TrackerEvent, receivedAtMs: number): void {
    switch (event.type) {
      case 'sessionStarted': {
        const key = keyOfStart(event);
        if (!this.#isClosed(key)) {
          this.#startSession(event);
          return;
        }
        // The closed session's key again (C24, C59): it starts no run, and the tracker lets go of it, so the frames of
        // this datagram are dropped and the following datagrams of its uid are ignored before the tracker.
        this.#closedKey = key;
        this.#tracker.end();
        return;
      }
      case 'frame':
        // A frame of a session that runs no processor (a closed one) changes nothing.
        if (this.#session === undefined) return;
        this.#updatePosition(event.frame);
        this.#updateTeam(event.frame);
        // Before the frame, like the late join's: the frame carries the commit, and a replay places it on the same frame (C76).
        this.#raceStart();
        // The session's slots are known with its Participants: the newest association per role joins this frame (C76).
        if (event.frame.participants !== undefined) this.#joinSessionFeeds(event.frame.participants);
        // A compound the last frame showed first, with no tyre role: named with this frame (C62c, C76); before the store
        // check, so a snapshot its profile needs comes with the same frame.
        this.#guarded('late compounds', () => this.#nameLateCompounds());
        // A store change since the last frame: a new snapshot is committed on every feed of the session (C62a, C76).
        if (!this.#replaying) this.#guarded('run snapshot', () => this.#snapshotRun?.run.beforeFrame());
        this.#session?.push(event.frame);
        this.#publishAssociation();
        this.#publishActive();
        return;
      case 'sessionEnded':
        this.#newestEnd = event.reason;
        this.#endSession(receivedAtMs);
        return;
    }
  }

  /** The position follows the newest frame; without lap data it keeps the last lap, and stays unknown until one is seen. */
  #updatePosition(frame: Frame): void {
    const playerLap = frame.lapData?.lapData[frame.playerCarIndex]?.currentLapNum ?? this.#position?.playerLap;
    if (playerLap !== undefined) this.#position = { sessionTimeMs: frame.sessionTime, playerLap };
  }

  /**
   * The player car's team from the frame's Participants, reported to `teams` when it changes. Live, once the team is
   * first known, the session is handed each car's newest plan decision of the team (C76): this frame carries them, and
   * a replay, which has them in its decisions sidecar at the record index they were placed at, gives them to it too.
   */
  #updateTeam(frame: Frame): void {
    const seat = this.#seat;
    const packet = frame.participants;
    const team = packet?.participants[frame.playerCarIndex]?.teamId;
    if (seat === undefined || team === undefined || team === seat.team) return;
    this.#reportSeat({ sessionUid: seat.sessionUid, team });
    // A continued recording's replay (C59) has them in its decisions sidecar, like a replay.
    const teams = this.#o.teams;
    if (seat.team !== null || this.#o.recorded !== undefined || this.#replaying || teams === undefined) return;
    // The team's newest basis choice (C1a, C62), for the feed's own seat, once its sessions are current.
    const basis = teams.basisOf(this.#feedId);
    const raceNumber = packet?.participants[frame.playerCarIndex]?.raceNumber;
    if (basis !== undefined && raceNumber !== undefined) {
      this.#basisRun?.enter(basis, { teamId: team, raceNumber }, () => teams.basisOf(this.#feedId) === basis);
    }
    for (const decision of teams.plansOf(this.#feedId)) this.commitPlan(decision);
    // The team's newest plan choice goes with them (C62d, R20).
    const shown = teams.shownOf(this.#feedId);
    if (shown !== undefined) this.showPlan(shown);
  }

  /**
   * A Participants packet of the running session names the player car's seat (team, race number): the planning module
   * is told when it changes, at once, not a reorder window later as frames are (the closed planning state lists its
   * team's saved plans, C62d). A replay run tells it nothing: the running seat is the live feed's.
   */
  #noticeSeat(packet: Packet): void {
    const session = this.#session;
    if (packet.packetId !== PacketId.participants || session === undefined || packet.header.sessionUid !== session.sessionUid) return;
    if (this.#o.recorded !== undefined || this.#o.planning?.seatKnown === undefined) return;
    const player = packet.participants[packet.header.playerCarIndex];
    if (player === undefined) return;
    const seat: CarKey = { teamId: player.teamId, raceNumber: player.raceNumber };
    const noticed = this.#noticedSeat;
    if (noticed?.teamId === seat.teamId && noticed.raceNumber === seat.raceNumber) return;
    this.#noticedSeat = seat;
    const { trackId } = session;
    this.#guarded('planning', () => this.#o.planning?.seatKnown?.(this.#feedId, seat, trackId));
  }

  /**
   * The running session's slots are known (C62c, C76): live, the feed joins `SessionFeeds` with its session uid, so every
   * association decision of the session reaches it, the newest per role committed before at once (with this frame). A
   * replay, also a continued recording's (C59), has them in its decisions sidecar and joins nothing.
   */
  #joinSessionFeeds(participants: NonNullable<Frame['participants']>): void {
    const scope = this.#scope;
    // the session scope of C76: the association's, else the run snapshot's (one `SessionFeeds` per bridge)
    const feeds = this.#o.association?.feeds ?? this.#o.runSnapshot?.feeds;
    const session = this.#session;
    if (scope === undefined || feeds === undefined || session === undefined || scope.session !== session || scope.leave !== undefined) return;
    if (this.#replays || this.#replaying) return;
    // the seats of this frame's Participants: the live state has them only once this frame is applied
    const seatOf = (car: CarId): CarKey | undefined => {
      const live = session.view.live.cars[car];
      if (live !== undefined && live.updatedAt.participants !== undefined) return carKeyOf(live.identity);
      const p = participants.participants[car];
      return p === undefined ? undefined : carKeyOf(p);
    };
    scope.leave = feeds.join(this.#feedId, session.key.sessionUid, (decision) => this.#guarded('session decision', () => this.#commitSessionDecision(session, decision, seatOf)));
  }

  /**
   * A session-scoped decision (C76) for the running session: it goes to the runner with the next frame and, placed at the
   * session's record index, to the decisions sidecar; a human role's association entry with its seat (team + race
   * number, the slot's live identity) and the time it was committed (C62c, R27). A session that ended takes none.
   */
  #commitSessionDecision(session: SessionProcessor, decision: SessionDecision, seatOf: (car: CarId) => CarKey | undefined): void {
    const run = this.#decisions;
    if (this.#session !== session || run === undefined) return;
    // the snapshot a `snapshotChosen` names joins the run's snapshots and the sidecar first (C59, C62a)
    if (decision.kind === 'snapshotChosen' && this.#snapshotRun?.session === session) {
      const snapshots = this.#snapshotRun.run.chosen(decision.snapshot);
      if (snapshots !== null) session.setSnapshots(snapshots);
    }
    session.decide(decision);
    const placed: RecordedDecision = session.place(decision);
    if (decision.kind === 'association' && decision.role.kind === 'humanDriver') {
      const seat = seatOf(decision.role.car);
      if (seat !== undefined) placed.seat = seat;
      placed.committedAt = this.#now();
    }
    run.decisions.push(placed);
    if (run.file !== undefined) this.#writeSidecar(decisionsSidecarPath(run.file), run.decisions);
  }

  /**
   * C62c (2026-12-12): each actual compound the session shows now (`sessionCompounds`, the start association's rule) that
   * no tyre role of the association in force names (its start, the projection's and the pending association decisions; a
   * role a decision named none still is one) is named by one association decision `{ tyre: <code> } → tyre:<code>` on
   * every feed of the session (C76), the store's profile created first where none exists; the next frame carries it. When
   * the snapshot in force holds no values of that profile, the store's current snapshot is committed with it (C62a). Live
   * only: a replay, also a continued recording's (C59), has the decisions in its sidecar. A flashback that voided one
   * (C27a) leaves its compound unnamed, so it is named again when it shows again.
   */
  #nameLateCompounds(): void {
    if (this.#replays || this.#replaying) return;
    const session = this.#session;
    const association = this.#association;
    const scope = this.#scope;
    const feeds = this.#o.association?.feeds ?? this.#o.runSnapshot?.feeds;
    if (session === undefined || feeds === undefined || association?.session !== session || association.start === undefined) return;
    if (scope?.session !== session || scope.leave === undefined) return;
    const decided = [...session.decisions, ...session.pending];
    const roles = new Set(Object.keys(association.start.association.tyre).map(Number));
    for (const d of decided) if (d.kind === 'association' && d.role.kind === 'tyre') roles.add(d.role.compound);
    const late = sessionCompounds(session.view, session.key.playerCar).filter((code) => !roles.has(code));
    if (late.length === 0) return;
    this.#o.runSnapshot?.store.ensureFor({ trackId: session.trackId, teamIds: [], aiDriverIds: [], compounds: late });
    for (const compound of late) feeds.commit(session.key.sessionUid, { kind: 'association', role: { kind: 'tyre', compound }, profile: `tyre:${compound}` });
    const snapshots = this.#snapshotRun;
    if (snapshots?.session !== session) return;
    let inForce: string | null = null;
    for (const d of decided) if (d.kind === 'snapshotChosen') inForce = d.snapshot;
    snapshots.run.namedLate(late.map((code) => `tyre:${code}`), inForce);
  }

  /**
   * `profiles.association` (C54, C62c): `null` until the running session's slots are known; then its start association
   * (the run snapshot's start, else `startAssociation` over the slots and the namings by seat) with the projection's
   * association decisions over it (`finalAssociation`), and how many human roles name no person. Sent when it changes. A
   * replay publishes it as its live run did (C38): the snapshot sidecar's start, else the slots with every human none.
   */
  #publishAssociation(): void {
    const run = this.#association;
    const session = this.#session;
    if (run === undefined || session === undefined || run.session !== session) return;
    if (run.start === undefined) {
      if (this.#snapshotRun?.session === session) return;
      const view = session.view;
      if (!view.live.cars.some((car) => car.updatedAt.participants !== undefined)) return;
      const { association, human } = this.#slotsKnown(view, session, run.startedAt);
      run.start = { association, human };
    }
    const association = finalAssociation(run.start.association, session.decisions, null);
    const human = run.start.human;
    const value: ProfilesAssociation = { association, unassigned: association.humanDriver.filter((p, slot) => human[slot] === true && p === null).length };
    const json = JSON.stringify(value);
    if (json === run.published) return;
    run.published = json;
    this.#o.hub.publishState(this.#feedId, 'profiles.association', () => value);
  }

  /** `profiles.active` (C54, C62a): the run snapshot in force and the frame of the decision that named it. Sent when it changes. */
  #publishActive(): void {
    const run = this.#snapshotRun;
    if (run === undefined || run.session !== this.#session || run.published === NOT_PUBLISHED) return;
    const value: ProfilesActive = run.session.profilesActive;
    const json = JSON.stringify(value);
    if (json === run.published) return;
    run.published = json;
    this.#o.hub.publishState(this.#feedId, 'profiles.active', () => value);
  }

  /**
   * The running session at its first frame with slots known (C62c): its start association, its slots from the live
   * identity (a human slot's driver id, the game's 255, is none), each slot's frames human while its open car-driver span
   * is (`driverRoleNow`, C39), each actual compound of the session (every compound a car runs and the player's tyre sets'), and
   * the namings made before `startedAt`, the session's start (C62c): never one of the session's own. With what
   * `ensureFor` makes sure exists (AI driver ids only), the record index and the game version for the run snapshot.
   */
  #slotsKnown(view: EngineView, session: SessionProcessor, startedAt: string): SlotsKnown & { human: boolean[] } {
    // the slots up to the last one car-status has in the session (C43); a slot between that is not, or that Participants
    // has not filled, holds no car
    const inSession = new Set<number>(carsInSessionOf(view.situation.byMachine[CAR_STATUS]));
    const cars = view.live.cars.slice(0, Math.max(-1, ...inSession) + 1);
    const known = cars.map((car, slot) => inSession.has(slot) && car.updatedAt.participants !== undefined);
    const human = cars.map((car) => driverRoleNow(view, car.id) === 'human');
    const slotCars = cars.map((car, slot) => (known[slot] ? { teamId: car.identity.teamId, driverId: car.identity.driverId === HUMAN_DRIVER_ID ? null : car.identity.driverId } : null));
    const slots: StartSlots = {
      trackId: session.trackId,
      cars: slotCars,
      compounds: compoundsOf(view, known, session.key.playerCar),
      aiSlots: human.map((h) => !h),
      carKeys: cars.map((car) => carKeyOf(car.identity)),
    };
    let namings: readonly SeatNaming[] = [];
    try {
      namings = namingsBefore(this.#o.association?.namings() ?? [], startedAt);
    } catch (error) {
      this.#log.error({ feedId: this.#feedId, err: error }, 'namings not read: every human role starts unassigned');
    }
    const present = slotCars.flatMap((car, slot) => (car === null ? [] : [{ ...car, ai: human[slot] !== true }]));
    return {
      association: startAssociation(slots, namings),
      human,
      profiles: {
        trackId: session.trackId,
        teamIds: [...new Set(present.map((car) => car.teamId))],
        // an AI driver's profile only (M4 review note 2): a human slot names none
        aiDriverIds: [...new Set(present.flatMap((car) => (car.ai && car.driverId !== null ? [car.driverId] : [])))],
        compounds: slots.compounds,
      },
      recordIndex: this.#recordIndex(),
      gameVersion: this.#gameVersion,
    };
  }

  #reportSeat(seat: Seat): void {
    this.#seat = seat;
    this.#o.teams?.report(this.#feedId, seat.sessionUid, seat.team);
  }

  /**
   * The race-start commit (C62d, C76; SP4.3d spec §7.0 rules 7–8): at the session's first frame with its weekend phase
   * `race` (as the machine decided it up to the frame before) and its team known, the team's first feed in the session
   * commits the team's last chosen or saved plan on the track (`PlanningHooks.raceStarted`) to every team feed then
   * running (`TeamFeeds.commitToTeam`), once; a feed that joins later is handed them by `#updateTeam`. A replay, also a
   * continued recording's (C59), never reads the plan: its decisions sidecar holds them; it still claims the commit, so
   * no teammate commits it a second time.
   */
  #raceStart(): void {
    const session = this.#session;
    const seat = this.#seat;
    const { teams, planning } = this.#o;
    if (this.#raceStarted || session === undefined || seat === undefined || seat.team === null) return;
    const phase = session.weekendPhase;
    if (phase.kind !== 'race') return;
    this.#raceStarted = true;
    if (teams === undefined || !teams.claimRaceStart(this.#feedId)) return;
    if (this.#o.recorded !== undefined || this.#replaying || planning === undefined) return;
    const race: PlanTarget = { team: seat.team, trackId: session.trackId, cars: teamCarsOf(session.view, seat.team), decisions: session.decisions };
    this.#guarded('race-start commit', () => {
      const start = planning.raceStarted?.(race);
      if (start === undefined) return;
      teams.commitToTeam(this.#feedId, start.decisions);
      // The plan the race chose, shown on each team feed where its decisions reached it (C62d, R20); none shows nothing new.
      if (start.plan !== undefined) teams.showToTeam(this.#feedId, shownPlanOf(start.plan));
    });
  }

  /** A new session: every topic of the feed starts over, apart from the feed's own insights that still hold. */
  #startSession(event: SessionStarted): void {
    const { feedId, hub, log, dumpsDir } = this.#o;
    this.#ended = undefined;
    this.#closedKey = undefined;
    this.#betweenSessions = false;
    this.#raceStarted = false;
    this.#noticedSeat = undefined;
    this.#reportSeat({ sessionUid: String(event.sessionUid), team: null });
    this.#alerts.clearWriteFailures(this.#sessionTime());
    hub.resetFeed(feedId);
    this.#publisher.sessionStarted();
    this.#publishInsights(this.#alerts.active.map((insight) => ({ type: 'raised', insight })));
    // The planning round of the session that ended closes (C62d): the feed runs a session again.
    this.#guarded('planning', () => this.#o.planning?.sessionStarted(feedId, event.session.trackId));
    // A session continued after a restart (C59) runs on its first run's start, recording and sidecars, unchanged.
    const continued = this.#continuation;
    this.#continuation = undefined;
    const startedAt = continued?.startedAt ?? this.#sessionClock(event.receivedAtMs);
    const storage = this.#sessionStorage();
    const config = continued?.config ?? this.#sessionConfig();
    this.#publishEffectiveConfig(config, continued?.overridden ?? this.#overridden);
    const track = continued?.track(event.session.trackId) ?? this.#tracks(event.session.trackId);
    const priors = continued?.priors ?? this.#startPriors(event.session.trackId);
    const file = continued !== undefined ? continued.file : this.#openSessionFile(event, startedAt, config, track, priors);
    this.#decisions = { trackId: event.session.trackId, file: file?.path, decisions: [...(continued?.decisions ?? [])] };
    // A session processed from a recording points at that recording (so `reprocess` finds it), a live one at its own file.
    const sourcePath = this.#o.storage?.sourcePath;
    const pwrecPath = sourcePath !== undefined ? resolve(sourcePath) : (continued?.pwrecPath ?? file?.path ?? null);
    const basis = this.#basisRunOf(storage, continued, file?.path);
    this.#basisRun = basis;
    const snapshotRun = this.#snapshotRunOf(String(event.sessionUid), continued, file?.path);
    const session: SessionProcessor = new SessionProcessor({
      feedId,
      sessionUid: event.sessionUid,
      session: event.session,
      startedAt,
      pwrecPath,
      registry: this.#registry,
      needed: () => this.#demand(hub.subscribedTopics(feedId)),
      publisher: this.#publisher,
      jobs: this.#jobs,
      log,
      config,
      track,
      priors,
      onActive: (value: CalibrationActiveValue) => hub.publishState(feedId, 'calibration.active', () => value),
      profilesFor: continued === undefined ? (slots, session) => this.#profilesFor(slots, session, file?.path) : () => continued.profiles,
      ...(continued && { continued: true }),
      ...(this.#o.profiles && { onSeats: (seats: Omit<LiveSeat, 'feedId'>[]) => this.#reportHumanSeats(seats) }),
      feedView: () => this.#monitor.view(this.#tracker.metrics, this.#lastReceivedAtMs),
      ...(storage && { storage }),
      basis,
      ...(file && { file }),
      ...(dumpsDir !== undefined && { dumpsDir }),
      ...(this.#o.calcStats && { calcStats: this.#o.calcStats }),
      ...(snapshotRun && { snapshots: { atSlots: (view: EngineView, placed: RunSnapshots | null) => this.#snapshotsAtSlots(session, snapshotRun, view, placed, startedAt) } }),
    });
    this.#session = session;
    // The session's membership of `SessionFeeds` (C76): none until its slots are known.
    this.#scope?.leave?.();
    this.#scope = { session, leave: undefined };
    // The session's run snapshot (C62a): none until its slots are known; a sidecar without `startAt` waits for them.
    this.#snapshotRun?.run.close();
    this.#snapshotRun = undefined;
    // The run inputs `profiles.active` and `profiles.association` are published as the live run published them (C38):
    // live with the store; a replay only when its recording has a snapshot sidecar (a live run with the store wrote it).
    const publishes = snapshotRun !== undefined && (this.#o.recordedSnapshot === undefined || this.#recordedSnapshots !== null);
    if (snapshotRun !== undefined) {
      this.#snapshotRun = { session, run: snapshotRun, published: publishes ? undefined : NOT_PUBLISHED };
      const early = snapshotRun.recordedWithoutStartAt;
      if (early !== null) session.setSnapshots(early);
      this.#publishActive();
    }
    // The session's association (C62c): none until its slots are known.
    this.#association = undefined;
    if (this.#o.association !== undefined || publishes) {
      this.#association = { session, startedAt, start: undefined, published: undefined };
      const none: ProfilesAssociation = { association: null, unassigned: 0 };
      hub.publishState(feedId, 'profiles.association', () => none);
    }
    // A live session that continues nothing (C59): every other stored session nobody continues is finished from its
    // recording, in the background, once every feed of the run has received its first Session packet (C1a).
    if (continued === undefined && this.#continuesRecordings) this.#sweep?.request();
  }

  /**
   * A new session's run snapshot (C38, C59, C62a): a replay's from its sidecar (`recordedSnapshot`, which wins over
   * `runSnapshot`: the store is never touched); live from the store, a continued recording on its first run's sidecar;
   * `undefined` without either.
   */
  #snapshotRunOf(sessionUid: SessionUid, continued: Continuation | undefined, file: string | undefined): SnapshotRun | undefined {
    const { recordedSnapshot, runSnapshot } = this.#o;
    const common = { feedId: this.#feedId, sessionUid, log: this.#log, writeSidecar: (path: string, value: unknown) => this.#writeSidecar(path, value) };
    if (recordedSnapshot !== undefined) return new SnapshotRun({ ...common, recorded: { snapshots: this.#recordedSnapshots, decode: recordedSnapshot } });
    if (runSnapshot === undefined || this.#o.recorded !== undefined) return undefined;
    const recorded = continued?.snapshots ?? null;
    return new SnapshotRun({ ...common, live: runSnapshot, ...(recorded !== null && { continued: recorded }), ...(file !== undefined && { file }) });
  }

  /**
   * The running session's first frame with slots known (C62a, C62c): the run's snapshots enter, and the association's
   * start is the start snapshot's (a replay's from its sidecar, C38).
   */
  #snapshotsAtSlots(session: SessionProcessor, run: SnapshotRun, view: EngineView, placed: RunSnapshots | null, startedAt: string): RunSnapshots | null {
    const known = this.#slotsKnown(view, session, startedAt);
    const snapshots = run.atSlots(known, placed);
    const association = this.#association;
    if (association?.session === session) {
      const start = snapshots === null ? undefined : snapshots.snapshots[snapshots.start]?.start;
      association.start = { association: start === undefined ? known.association : structuredClone(start), human: known.human };
    }
    return snapshots;
  }

  /**
   * A new session's basis (C38, C62): a continued recording's or a replay's sidecar, else, live, the preselection; the
   * preselection's commit and the joining feed's hand-off go to this session only while it runs.
   */
  #basisRunOf(storage: SessionStorage | undefined, continued: Continuation | undefined, file: string | undefined): BasisRun {
    const live = this.#o.recorded === undefined ? this.#o.basis : undefined;
    const recorded = continued !== undefined ? continued.basis : this.#o.recordedBasis;
    const run: BasisRun = new BasisRun({
      feedId: this.#feedId,
      hub: this.#o.hub,
      log: this.#log,
      storage,
      ...(live && { live }),
      ...(recorded !== undefined && { recorded }),
      // A continued recording's run writes no new start, but adds its plan choices to the first run's sidecar (R20).
      ...(file !== undefined && { file }),
      writeSidecar: (path, value) => this.#writeSidecar(path, value),
      commit: (basis) => {
        if (this.#basisRun !== run) return;
        const result = this.commitBasis(basis);
        if (!result.ok) this.#log.warn({ feedId: this.#feedId, reason: result.reason, message: result.message }, 'a basis was not committed');
      },
      chosen: () => this.#basisRun === run && this.#session?.hasBasisChoice === true,
      recordIndex: () => this.#recordIndex(),
      ...(continued !== undefined && { recordedChoice: continued.decisions.some(({ decision }) => decision.kind === 'basisChosen') }),
    });
    return run;
  }

  /**
   * The record index of the record being processed (C76): live, the next record the session file keeps; a replay, the
   * index of the record its source is delivering (its session file's, as the live run placed it).
   */
  #recordIndex(): number {
    return this.#replays ? this.#delivering : (this.#session?.place(null).recordIndex ?? 0);
  }

  /** A new session's storage, if the pipeline stores. */
  #sessionStorage(): SessionStorage | undefined {
    const storage = this.#o.storage;
    if (storage === undefined) return undefined;
    const opts = {
      log: this.#log,
      onError: (error: unknown) => this.#writeFailed('storage', error),
      rulesVersion: storage.rulesVersion,
      mode: storage.mode ?? 'append',
      ...(storage.onStored && { onStored: storage.onStored }),
      ...(storage.onReplaced && { onReplaced: storage.onReplaced }),
      ...(storage.readDb && { readDb: storage.readDb }),
      ...(storage.onRead && { onRead: storage.onRead }),
    };
    const { basisOverride } = this.#o;
    return basisOverride === undefined ? new SessionStorage(storage.db, opts) : new OverriddenBasisStorage(storage.db, opts, basisOverride);
  }

  /**
   * The run's priors at session start (C62a, spec 3.3): a replay's recorded ones; live, the calibration store's
   * preselection for the track, marked used; else none (`notApplicable`).
   */
  #startPriors(trackId: number): RunPriors {
    const { recorded, calibration } = this.#o;
    if (recorded !== undefined) return recorded.priors;
    if (calibration === undefined) return noRunPriors();
    try {
      const start = calibration.preselect(trackId);
      if (start === null) return noRunPriors();
      calibration.markUsed(trackId, start.setId, this.#now());
      return { start: start.fingerprint, snapshots: { [start.fingerprint]: start } };
    } catch (error) {
      this.#log.error({ feedId: this.#feedId, trackId, err: error }, 'calibration preselection failed: the run has no priors');
      return noRunPriors();
    }
  }

  /**
   * The run's profile snapshot (C62c), asked once per session, on its first frame with Participants: a replay's recorded
   * one (C38); live, the profile store's for the session's slots, written to the profiles sidecar; else none (`null`).
   */
  #profilesFor(slots: readonly SlotIdentity[], session: StoredSessionRef, file: string | undefined): ProfileSnapshot | null {
    const { recordedProfiles, profiles } = this.#o;
    if (recordedProfiles !== undefined) return recordedProfiles;
    if (profiles === undefined) return null;
    const snapshot = profiles.snapshotFor(slots, session);
    if (file !== undefined) this.#writeSidecar(profilesSidecarPath(file), snapshot);
    return snapshot;
  }

  /** The feed's human seats to the profile store (`drivers.links.unlinkedSeats`, C62c); a failure is logged, never thrown. */
  #reportHumanSeats(seats: readonly Omit<LiveSeat, 'feedId'>[]): void {
    const { profiles } = this.#o;
    if (profiles === undefined) return;
    this.#guarded('human seats', () => profiles.feedSeats(this.#feedId, seats));
  }

  /** Now as an ISO date: when a set was used (spec 3.1 `lastUsedAt`). */
  #now(): string {
    return new Date(this.#wallClock()).toISOString();
  }

  /**
   * `config.effective` (C47, C54, C55): the session's config, every declared key with its value, and per key the fields
   * `config.json` set; published by the pipeline itself, typed by its topic file, once per session start.
   */
  #publishEffectiveConfig(config: FeatureConfig, overridden: Record<string, string[]>): void {
    const value: ConfigEffectiveValue = {
      values: config,
      overridden: Object.fromEntries(Object.keys(config).map((key) => [key, overridden[key] ?? []])),
    };
    this.#o.hub.publishState(this.#feedId, 'config.effective', () => value);
  }

  /** The run's config with `realism.enabled` taken from the live hook, if any; fixed for the whole session. */
  #sessionConfig(): FeatureConfig {
    const { realismNextSession } = this.#o;
    if (realismNextSession === undefined) return this.#config;
    return { ...this.#config, realism: { ...this.#config.realism, enabled: realismNextSession() } };
  }

  #openSessionFile(event: SessionStarted, startedAt: string, config: FeatureConfig, track: Known<TrackFile>, priors: RunPriors): SessionFile | undefined {
    const dir = this.#o.storage?.recordingsDir;
    if (dir === undefined) return undefined;
    const file = new SessionFile({
      dir,
      name: sessionRecordingName(this.#wallClock(), event.sessionUid, playerCarOf(event.session)),
      meta: { recorderVersion: 'pitwall-bridge', startedAt, listenPort: this.#o.listenPort ?? 0 },
      originMs: event.receivedAtMs,
      onError: (error) => this.#writeFailed('pwrec', error),
    });
    this.#writeSidecar(sessionConfigPath(file.path), sessionConfigSidecar(config, this.#overridden));
    // The track file the session runs with (C59, C62b); a session without a valid one writes a not-applicable sidecar,
    // so its replay stays notApplicable even after a committed file appears (C38).
    this.#writeSidecar(trackSidecarPath(file.path), track.known ? track.value : NOT_APPLICABLE_SIDECAR);
    // The priors the run starts on (C59, C62a): rewritten with each pick's snapshot; none gives `{ start: null }`.
    this.#writeSidecar(priorsSidecarPath(file.path), priors);
    // The run's driver profiles (C59, C62c): none until its slots are known; the snapshot replaces it then.
    this.#writeSidecar(profilesSidecarPath(file.path), this.#o.recordedProfiles ?? null);
    return file;
  }

  /**
   * A sidecar of the session file: the config, the track file or the priors the session runs with, or its decisions,
   * so a replay reproduces its stream (C38). A failure is a write failure of the session file.
   */
  #writeSidecar(path: string, value: unknown): void {
    try {
      writeSidecar(path, value);
    } catch (error) {
      this.#writeFailed('pwrec', error);
    }
  }

  /** `unended`: a rebuild's recording ended before the session did (`keepUnendedOpen`, C59). */
  #endSession(receivedAtMs: number, opts: { unended?: boolean } = {}): void {
    const session = this.#session;
    if (session === undefined) return;
    this.#session = undefined;
    this.#basisRun?.close();
    this.#basisRun = undefined;
    // A session that ended takes no session-scoped decision any more (C76).
    this.#scope?.leave?.();
    this.#scope = undefined;
    // nor a store change (C62a)
    this.#snapshotRun?.run.close();
    this.#ended = session;
    this.#betweenSessions = true;
    // A session that ended runs no seat any more (C62c).
    this.#reportHumanSeats([]);
    this.#jobs.sessionEnded();
    const closing = session.end(receivedAtMs, { interrupted: this.#stopped, unended: opts.unended === true }).finally(() => this.#closing.delete(closing));
    this.#closing.add(closing);
    // `end` applied `finish` before its file closes: the ended run's view is complete now (C62d).
    if (this.#stopped || opts.unended === true) return;
    const { onEnded, planning } = this.#o;
    if (planning === undefined && onEnded === undefined) return;
    const view = session.view;
    const player = view.live.cars[session.key.playerCar];
    const ended: EndedSession = {
      key: session.key,
      trackId: session.trackId,
      phase: session.weekendPhase,
      basis: view.basis && basisCopy(view.basis.basis),
      seat: player !== undefined && player.updatedAt.participants !== undefined ? carKeyOf(player.identity) : undefined,
      closed: closing.catch(() => {}),
    };
    if (onEnded !== undefined) this.#guarded('ended session', () => onEnded({ ...ended, view, finalPass: (o) => session.finalPass(o) }));
    this.#guarded('planning', () => planning?.sessionEnded(this.#feedId, ended));
  }

  /** Publishes `feed.status` and the feed-health insights as they stand at `nowMs`. */
  #checkFeed(nowMs: number, metrics: FrameMetrics = this.#tracker.metrics): void {
    const view = this.#monitor.view(metrics, nowMs);
    const between = this.#betweenSessions;
    const status = feedStatusOf(this.#feedId, view, { sessionEnded: this.#closedKey !== undefined, betweenSessions: between });
    // The pre-session producer: the feed is watched before any session exists, so the pipeline publishes it per
    // datagram. Inside a session the `feed-status` feature also publishes the same value per frame. Two producers
    // by decision, until a feed-level binding kind replaces this one (sub-project 2).
    this.#o.hub.publishState(this.#feedId, 'feed.status', () => status);
    this.#publishInsights(this.#alerts.feedChanged(view, this.#sessionTime(), between));
  }

  /** A result only ever arrives for the running session: `#endSession` drops the runs of an ended one. */
  #onJobResult(result: JobResult): void {
    const { jobId, computedFor } = result;
    if ('error' in result) this.#log.error({ feedId: this.#feedId, jobId, computedFor, error: result.error }, 'job failed, topic marked errored');
    for (const { topic, error } of this.#publisher.publishJobResult(result)) {
      this.#log.error({ feedId: this.#feedId, jobId, topic, err: error }, 'job result not published, marked errored');
    }
  }

  #writeFailed(failure: WriteFailure, error: unknown): void {
    this.#log.error({ feedId: this.#feedId, failure, err: error }, 'write failed, off for the rest of the session');
    this.#publishInsights(this.#alerts.writeFailed(failure, error, this.#sessionTime()));
  }

  /** The feed's own insights; outside a frame, a topic that fails to take them is only logged. */
  #publishInsights(changes: readonly InsightChange[]): void {
    for (const { topic, error } of this.#publisher.publishInsights(changes)) {
      this.#log.error({ feedId: this.#feedId, topic, err: error }, 'topic not published, marked errored');
    }
  }

  /**
   * Feed-level insights are stamped on the engine's race clock (spec 3.3), like every entry the engine records: the
   * time of the newest frame the session's engine applied. Before the engine runs, no fall has moved the race clock
   * off the game's, so the newest session time seen stands in; 0 before any.
   */
  #sessionTime(): SessionTime {
    return (this.#session ?? this.#ended)?.sessionTime ?? this.#tracker.metrics.lastSessionTime ?? toSessionTime(0);
  }

  /** Bugs are logged, never thrown into the source's callback or a timer. */
  #guarded(what: string, work: () => void): void {
    try {
      work();
    } catch (err) {
      this.#log.error({ feedId: this.#feedId, err }, `${what} processing failed`);
    }
  }
}

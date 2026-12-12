// One session of a feed: frames → SessionRunner → Scheduler → topics, plus its session file and its storage.
import {
  carDriverSpans,
  carId,
  carKeyOf,
  known,
  ourCars,
  sessionUidString,
  trackDataOf,
  unknown,
  type CalibrationActiveValue,
  type CarId,
  type DecisionRecord,
  type GivenDecision,
  type FeedId,
  type Known,
  type LiveSeat,
  type MachineId,
  type ParticipantsValues,
  type PriorsSnapshot,
  type ProfileSnapshot,
  type StoredSessionRef,
  type RunPriors,
  type RunSnapshots,
  type SessionTime,
  type SessionUid,
  type TrackData,
  type TrackFile,
  type WeekendPhase,
} from '@pitwall/domain';
import {
  projectionLengths,
  Scheduler,
  SessionRunner,
  situationOf,
  type CalculatorId,
  type CalculatorRegistry,
  type FeedMetricsView,
  type Frame,
  type SchedulerInput,
  type StepResult,
  type BasisContext,
} from '@pitwall/engine';
import { driversOf, priorsOf, profilesOf, situationAtEnd, type ChangeTag, type DeepReadonly, type EngineState, type EngineView, type LogLengths } from '@pitwall/engine/readers';
import type { ProfilesActive, TopicName } from '@pitwall/contracts';
import { peekHeader, type SessionPacket } from '@pitwall/protocol';
import type { CalcStats } from '../dev/calc-stats.ts';
import type { SlotIdentity } from '../drivers/store.ts';
import type { FeatureConfig } from '../feature-config.ts';
import type { FeedJobs } from '../jobs/feed-jobs.ts';
import type { Logger } from '../log.ts';
import type { SessionKey, StoredSessionKind, SessionRow } from '../storage/db.ts';
import type { SessionFile } from '../storage/session-files.ts';
import type { BasisRun } from './basis-run.ts';
import { MAX_DUMPS_PER_SESSION, writeDebugDump } from './debug-dump.ts';
import { PendingDecisions, SessionRecords, type Placed } from './decision-placement.ts';
import { carsOf, sessionKindOf, sessionRowOf, type SessionStorage } from './session-storage.ts';
import type { PublishError, SpansOf, TopicPublisher } from './topic-publisher.ts';

/** The feed's player car in a session (C60's key): the player car index of its first frame, whose Session packet starts it. */
export const playerCarOf = (session: SessionPacket): CarId => carId(session.header.playerCarIndex);

export type SessionProcessorOptions = {
  feedId: FeedId;
  sessionUid: bigint;
  session: SessionPacket;
  /** ISO 8601, stored with the session. */
  startedAt: string;
  /** The recording that holds the session's datagrams, stored with it; `null` when there is none. */
  pwrecPath: string | null;
  registry: CalculatorRegistry;
  /** The calculators to run now; asked when the runner starts and on every `demandChanged()`. */
  needed: () => Iterable<CalculatorId>;
  publisher: TopicPublisher;
  /** The feed's jobs: those whose trigger calculator ran in a frame are started on its output. */
  jobs?: FeedJobs;
  log: Logger;
  /** The feed's health right now, for the calculators that read `feed`. */
  feedView: () => FeedMetricsView;
  /** The effective calculator config, the same for every frame of the session; `realism.enabled` switches realism mode on. */
  config: FeatureConfig;
  /** The session's track file, resolved once when it starts (C62b); the same for every frame. */
  track: Known<TrackFile>;
  storage?: SessionStorage;
  /** The session's basis (C62): its start, the context of a chosen one, `basis.active`. Without it the session has none. */
  basis?: Pick<BasisRun, 'start' | 'registered' | 'applied'>;
  file?: SessionFile;
  /**
   * The run continues the session's stored recording after a bridge restart (C59): `file` is that recording, resumed,
   * and its datagrams are replayed into the run first (`record` with `replayed`). Storage keeps the stored log.
   */
  continued?: boolean;
  dumpsDir?: string;
  /** Dev mode: times every calculator run (see `createCalcStats`). */
  calcStats?: CalcStats;
  /** The run's priors at session start (C62a): the start snapshot (none: `notApplicable`); picks add theirs (`choose`). */
  priors: RunPriors;
  /**
   * The run's profile snapshot (C62c) for the session's slots, asked once, on the first frame that carries Participants
   * (before the runner applies it, so every frame the scheduler sees has it, live and replayed alike, C38). Without it,
   * or before that frame, `drivers` is `null`.
   */
  profilesFor?: (slots: readonly SlotIdentity[], session: StoredSessionRef) => ProfileSnapshot | null;
  /**
   * The feed's human seats (C17, C62c; SP4.3b2 Task 10): its player car and teammate while their open `car-driver` span
   * is `human`, with their team and race number from Participants. Handed on after a frame when they changed.
   */
  onSeats?: (seats: Omit<LiveSeat, 'feedId'>[]) => void;
  /** `calibration.active` changed: at the start, and whenever the projection's newest pick does (a pick, its void). */
  onActive?: (value: CalibrationActiveValue) => void;
  /**
   * The run's snapshots (C62a as changed by contract changes 5 and 7, C38; race model Plan 2 Task M5): `atSlots` is
   * asked once, on the first frame whose slots are known (its Participants applied), before the scheduler runs on it,
   * with the snapshots handed over so far (`setSnapshots`, a replay's at its `startAt`); what it returns is
   * `SchedulerInput.profiles` from that frame on (`setSnapshots` replaces it later). Before that frame, and without it,
   * `view.profiles` is `notApplicable`.
   */
  snapshots?: { atSlots: (view: EngineView, placed: RunSnapshots | null) => RunSnapshots | null };
};

/** The race assumptions' live state of R78's final pass: a copy of the ended one, never the runner's (C8, C62d). */
export type FinalPassLive = (ended: DeepReadonly<EngineState>) => DeepReadonly<EngineState>;

/** The time `calibration.active` is known from: fixed, so its value stays equal from frame to frame and after a rewind (C33). */
const ACTIVE_AT = 0;

/**
 * Runs one session (spec 5.4, 7.3). The runner holds the frames until the first Participants packet, which names the
 * player's car (its team and race number) and so the weekend context (C61, C62); this processor supplies that context
 * from storage (`basis.start`). The scheduler is attached to the runner, so a flashback rewinds its bookkeeping with the state
 * (C27). An exception on a frame skips that frame, also among the held frames the runner releases after its identity
 * wait (the rest stay queued for the next call); a topic that fails to publish is marked errored while the other topics
 * go out. Either way the failure is logged and, up to `MAX_DUMPS_PER_SESSION` times, the frame is dumped with its place
 * in the session file (spec 10.1).
 */
export class SessionProcessor {
  readonly sessionUid: bigint;
  readonly #uid: SessionUid;
  /**
   * The session's storage key (C1a, C60): the game reuses session uids across weekends, and each feed's player car has
   * its own log. The player car is the player car index of the session's first frame (its Session packet's).
   */
  readonly #key: SessionKey;
  readonly #o: SessionProcessorOptions;
  readonly #runner: SessionRunner;
  readonly #scheduler: Scheduler;
  /** `view.track`: the track file's data without its provenance (C35), fixed for the session. */
  readonly #track: Known<TrackData>;
  /** The runner applied a frame: its identity wait is over. */
  #started = false;
  #dumps = 0;
  #lastReceivedAtMs = 0;
  /** The run's priors (C62a): only grow, a flashback leaves them (the projection decides which snapshot counts). */
  #priors: RunPriors;
  /** Decisions committed since the last frame: the next frame carries them (C10, C76). */
  readonly #pending = new PendingDecisions<GivenDecision>();
  /** The records written to the session file: a decision committed now is placed at their count (C76). */
  readonly #records: SessionRecords;
  /** The last `calibration.active` handed to `onActive`, as JSON: it is handed on only when it changes. */
  #active: string | undefined;
  /** The teammate of the row last built (`#row`): a row is written again when the engine's teammate is another. */
  #storedTeammate: CarId | null = null;
  /** The kind of the row last built (`#row`): a row is written again once the weekend phase is decided (R9, C62). */
  #storedKind: StoredSessionKind = 'none';
  /** The run's profile snapshot (C62c): `undefined` until the first frame with Participants asks for it, fixed after. */
  #drivers: ProfileSnapshot | null | undefined;
  /** The human seats last handed to `onSeats`, as JSON: handed on only when they change. */
  #seats = '[]';
  /** The weekend phase at the session's end (`end`), before `finish` closed its span; `undefined` while it runs. */
  #endedPhase: WeekendPhase | undefined;
  /** The run's snapshots (C62a): those handed over, `SchedulerInput.profiles` once `#snapshotsIn` (the slots known). */
  #snapshots: RunSnapshots | null = null;
  #snapshotsIn = false;
  /** The projection's list lengths at the scheduler's last pass: where R78's final pass's delta starts (C31.3). */
  #lastPass: LogLengths | undefined;
  /** The change tags of `finish` (the closing spans), once the session ended. */
  #finished: ReadonlySet<ChangeTag> | undefined;

  constructor(opts: SessionProcessorOptions) {
    this.#o = opts;
    this.#priors = opts.priors;
    this.sessionUid = opts.sessionUid;
    this.#records = new SessionRecords(opts.sessionUid);
    this.#track = opts.track.known ? known(trackDataOf(opts.track.value), 0) : opts.track;
    this.#uid = sessionUidString(opts.sessionUid);
    this.#key = { sessionUid: this.#uid, weekendId: String(opts.session.weekendLinkIdentifier), playerCar: playerCarOf(opts.session) };
    const { feedId, sessionUid, session, registry } = opts;
    // `PITWALL_FREEZE_OUTPUTS=1` (the test runs set it) freezes every output, so a unit that changes one after returning it fails.
    const freezeOutputs = process.env.PITWALL_FREEZE_OUTPUTS === '1';
    this.#scheduler = new Scheduler(registry, { freezeOutputs, ...(opts.calcStats && { onCalculatorRun: opts.calcStats.hook }) });
    this.#runner = new SessionRunner(
      { feedId, sessionUid, session, realism: opts.config.realism?.enabled === true },
      {
        attach: this.#scheduler,
        // The session's basis (C62): its start at the first Participants, the context of each chosen one.
        basis: { start: (participants) => this.#contextFor(participants), registered: (basis) => opts.basis?.registered(basis) },
      },
    );
    const { storage } = opts;
    if (storage !== undefined) this.#storeRow((row) => storage.start(row, { continued: opts.continued === true }));
    this.#publishActive(this.#runner.state.history.decisions);
  }

  /** The session's storage key (session uid, weekend id, player car), from its first Session packet. */
  get key(): SessionKey {
    return this.#key;
  }

  /** The session's track id, from its first Session packet. */
  get trackId(): number {
    return this.#o.session.trackId;
  }

  /** The run's priors: the start snapshot and every picked one (C62a); also the priors sidecar's content. */
  get priors(): RunPriors {
    return this.#priors;
  }

  /** A decision committed now, placed at the number of records written to the session file so far (C76). */
  place<D>(decision: D): Placed<D> {
    return this.#records.place(decision);
  }

  /**
   * A decision the user committed (C76): the next frame carries it to the runner, whose decision recorder appends it
   * describing that frame. `snapshot`: the priors snapshot a `calibrationChosen` names, added to the run's priors first.
   */
  decide(decision: GivenDecision, snapshot?: PriorsSnapshot): void {
    if (snapshot !== undefined && this.#priors.snapshots[snapshot.fingerprint] === undefined) {
      this.#priors = { ...this.#priors, snapshots: { ...this.#priors.snapshots, [snapshot.fingerprint]: snapshot } };
    }
    this.#pending.add(decision);
  }

  /**
   * The set and snapshot fingerprint the run is on now (C62a): the newest `calibrationChosen` decision, pending or in the
   * projection, else the start snapshot's; `null` for `defaults` or a run without priors.
   */
  get activeChoice(): { setId: string | null; snapshot: string | null } {
    const chosen = [...this.#runner.state.history.decisions, ...this.#pending.list].findLast((d) => d.kind === 'calibrationChosen');
    if (chosen !== undefined) return { setId: chosen.setId, snapshot: chosen.snapshot };
    const start = this.#priors.start === null ? undefined : this.#priors.snapshots[this.#priors.start];
    return { setId: start?.setId ?? null, snapshot: start?.fingerprint ?? null };
  }

  /** The decisions of the run's projection (C28): a flashback's void leaves out the ones it undid (C27a). */
  get decisions(): readonly DeepReadonly<DecisionRecord>[] {
    return this.#runner.state.history.decisions;
  }

  /** The decisions committed since the last frame, in order: the next frame carries them (C76). */
  get pending(): readonly GivenDecision[] {
    return this.#pending.list;
  }

  /** The race's laps as the live state holds them now (the Session packet's `totalLaps`). */
  get totalLaps(): number {
    return this.#runner.state.session.totalLaps;
  }

  /**
   * The session's weekend phase as the machine decided it (C14); `pending` until it has. Fixed for the session, so once
   * the session ended (`finish` closed its span, C18) it stays the one it had at its last applied frame.
   */
  get weekendPhase(): WeekendPhase {
    return this.#endedPhase ?? situationOf(this.#runner.state).weekendPhase;
  }

  /**
   * The view as the scheduler builds it now (C39), with no change, an empty delta and no outputs: once the session has
   * ended, the ended run's view as of its end (`finish` applied), the planning round's base (`asOfEnded`, C62d).
   */
  get view(): EngineView {
    return this.#viewOf(this.#runner.state);
  }

  /** The view of `state` as the scheduler builds it (C39), with no change, an empty delta and no outputs. */
  #viewOf(state: StepResult['state']): EngineView {
    const lengths = projectionLengths(state.history);
    const input = this.#schedulerInput(state, new Set(), { before: lengths, after: lengths });
    return {
      live: input.live,
      // the session's weekend phase, also once it ended (C14)
      situation: { ...input.situation, weekendPhase: this.weekendPhase },
      history: input.history,
      delta: input.delta,
      changed: input.changed,
      basis: input.basis,
      config: input.config,
      priors: priorsOf(input.history.decisions, input.priors),
      track: input.track,
      drivers: driversOf(input.drivers, input.live.cars.length),
      // as the scheduler gives it (C62a): the run snapshot in force once the slots are known
      profiles: input.profiles === null ? unknown('notApplicable') : profilesOf(input.history.decisions, input.profiles),
      feed: input.feed,
      outputs: new Map(),
    };
  }

  /**
   * The run's snapshots from now on (C62a, C76): a replay's sidecar at its `startAt`, a live run's as it grows by a
   * mid-session snapshot. They reach the scheduler once the slots are known.
   */
  setSnapshots(snapshots: RunSnapshots): void {
    this.#snapshots = snapshots;
  }

  /**
   * `profiles.active` (C54, C62a): the fingerprint of the run snapshot in force (`null` without one) and the frame of the
   * `snapshotChosen` decision that named it (`null`: the session-start one). It follows the projection (C27a, C33).
   */
  get profilesActive(): ProfilesActive {
    const snapshots = this.#snapshotsIn ? this.#snapshots : null;
    if (snapshots === null) return { snapshot: null, changedAtFrame: null };
    const { decisions } = this.#runner.state.history;
    const inForce = profilesOf(decisions, snapshots);
    const chosen = decisions.findLast((d) => d.kind === 'snapshotChosen');
    return { snapshot: inForce.known ? inForce.value.snapshot : null, changedAtFrame: chosen === undefined ? null : chosen.frame };
  }

  /**
   * R78's final pass (C62d; review N1, O1, P1, P2): one scheduler pass on the ended session with `force` the read closure
   * of the calculators `select` picks, on `live`'s copy of the ended live state (the race assumptions in place; the
   * runner's state is never changed, C8), the situation at the session's end (`situationAtEnd`, as `asOfEnded` presents
   * it) and the delta from the last pass's list lengths to now with `finish`'s change tags, so an accumulator stays
   * equal to from scratch (C31.3). Nothing is appended, stored or published. Its outputs: every forced one that ran.
   */
  finalPass(o: { live: FinalPassLive; select: (id: CalculatorId) => boolean }): ReadonlyMap<CalculatorId, unknown> {
    const { state } = this.#runner;
    const { registry } = this.#o;
    const force = new Set<CalculatorId>();
    const add = (id: CalculatorId): void => {
      const calc = registry.get(id);
      if (calc === undefined || force.has(id)) return;
      force.add(id);
      for (const read of calc.reads) if (typeof read === 'object') add(read.calculator);
    };
    for (const calc of registry.order) if (o.select(calc.id)) add(calc.id);
    const after = projectionLengths(state.history);
    const base = this.#schedulerInput(state, new Set(this.#finished ?? []), { before: this.#lastPass ?? after, after });
    const input: SchedulerInput = {
      ...base,
      live: o.live(state) as SchedulerInput['live'],
      situation: { weekendPhase: this.weekendPhase, byMachine: situationAtEnd(state.history) },
    };
    const { outputs } = this.#scheduler.run(input, { force });
    return new Map([...force].flatMap((id) => (outputs.has(id) ? [[id, outputs.get(id)] as const] : [])));
  }

  /** The newest applied frame's time on the engine's race clock (spec 3.3); undefined before the engine runs. */
  get sessionTime(): SessionTime | undefined {
    return this.#started ? this.#runner.state.sessionTime : undefined;
  }

  push(frame: Frame): void {
    if (this.#drivers === undefined && frame.participants !== undefined) this.#takeProfiles(frame.participants.participants);
    const decisions = this.#pending.takeForFrame();
    this.#applying(frame, () => this.#runner.apply(frame, this.#onResult, decisions));
  }

  /**
   * Keeps a datagram in the session file when it belongs here: the session's own uid, or uid 0 while it is open.
   * It runs after the datagram's frames, so a dump's position is approximate: the datagram before the one that
   * closed the frame. `replayed`: a datagram of the continued recording (C59), already in the file: it counts toward the
   * record index (C76) but is not written again.
   */
  record(receivedAtMs: number, bytes: Uint8Array, opts: { replayed?: boolean } = {}): void {
    this.#lastReceivedAtMs = receivedAtMs;
    const file = this.#o.file;
    if (file === undefined) return;
    this.#records.keep(peekHeader(bytes)?.sessionUid, () => {
      if (opts.replayed !== true) file.write(receivedAtMs, bytes);
    });
  }

  /**
   * The set of needed calculators changed: the running scheduler takes the new set, and the calculators that became
   * needed are evaluated at once against the current state (ruling R9, C49), so a late subscriber gets a value without
   * waiting for the next frame, or after the session ended. A job whose trigger became needed is started then, for the
   * frame the feed is at. Before the runner starts, nothing to do yet.
   */
  demandChanged(): void {
    if (!this.#started) return;
    const added = this.#scheduler.setNeeded(this.#o.needed());
    if (added.length > 0) this.#evaluateNow(new Set(added));
    // A newly subscribed situation topic gets its machine's spans at once (C49).
    for (const { error, topic } of this.#o.publisher.publishNewSituations(this.#spansOf)) {
      this.#o.log.error({ feedId: this.#o.feedId, sessionUid: this.#uid, topic, err: error }, 'topic not published on a demand change, marked errored');
    }
  }

  /**
   * The session ended (`sessionEnded`: SEND, a new session, the end of input): runs whatever still waits for
   * Participants and closes every open span (`finish`, so the log is complete). The closing result goes to storage (the
   * closing spans are written, then the session is complete) and to the topics (the situation topics publish the spans
   * closed, C54). Then the session file is closed. `interrupted`: the input was stopped before its end (a rebuild then
   * leaves the stored log as it was, and the topics are not published again). `unended`: a rebuild's recording ended
   * without the session's end (C59): its log as it stands, before any closing span, replaces the stored one with the row
   * left incomplete (`finishUnended`), and the session ends as an interrupted one. `demandChanged()` still answers
   * afterwards.
   */
  async end(receivedAtMs: number, opts: { interrupted?: boolean; unended?: boolean } = {}): Promise<void> {
    const unended = opts.unended === true;
    this.#endedPhase = this.weekendPhase;
    if (unended) this.#o.storage?.finishUnended(this.#row(), this.#runner.state.log);
    this.#applying(undefined, () => this.#onClosed(this.#runner.finish(this.#onResult), opts.interrupted === true || unended));
    await this.#o.file?.close(receivedAtMs);
  }

  /** Asks for the run's profile snapshot once (C62c); a failure is logged and the run has none. */
  #takeProfiles(participants: ReadonlyArray<{ teamId: number; raceNumber: number; name: string }>): void {
    const { profilesFor } = this.#o;
    this.#drivers = null;
    if (profilesFor === undefined) return;
    const slots = participants.map((p, i): SlotIdentity => ({ carId: carId(i), teamId: p.teamId, raceNumber: p.raceNumber, name: p.name === '' ? null : p.name }));
    try {
      this.#drivers = profilesFor(slots, { sessionUid: this.#key.sessionUid, weekendId: this.#key.weekendId, feedCar: this.#key.playerCar });
    } catch (error) {
      this.#o.log.error({ feedId: this.#o.feedId, sessionUid: this.#uid, err: error }, 'profile snapshot failed: the run has no driver profiles');
    }
  }

  /** The session-start basis of the player's seat (C62, `BasisRun.start`); none without Participants. */
  #contextFor(participants: ParticipantsValues | undefined): BasisContext | undefined {
    const player = participants?.cars.find((c) => c.carId === participants.playerCar)?.carKey;
    return player && this.#o.basis?.start(player, this.#row(), this.weekendPhase);
  }

  /** Whether the run holds a `basisChosen` decision, in its projection or pending for the next frame (C62). */
  get hasBasisChoice(): boolean {
    return [...this.#runner.state.history.decisions, ...this.#pending.list].some((d) => d.kind === 'basisChosen');
  }

  /**
   * The closing result of `finish`: storage, then the situation and history topics. A stopped input did not end the
   * session in the recording, so its topics keep what they held at the stop.
   */
  #onClosed(result: StepResult, interrupted: boolean): void {
    const { publisher, storage } = this.#o;
    this.#finished = result.changed;
    storage?.finish(this.#row(), result.state.log, { interrupted });
    if (interrupted) return;
    const unpublished = [...publisher.publishSituations(this.#spansOf, result.changed), ...publisher.publishHistory(result.state.history, result.delta)];
    for (const { error, topic } of unpublished) {
      this.#o.log.error({ feedId: this.#o.feedId, sessionUid: this.#uid, ...(topic && { topic }), err: error }, 'topic not published at the session end, marked errored');
    }
  }

  /**
   * Runs `work` (the runner applying frames). A step that throws skips its frame (`runner.applying`), which is reported;
   * the frames still queued behind it are applied by the next call.
   */
  #applying(frame: Frame | undefined, work: () => void): void {
    try {
      work();
    } catch (error) {
      const failed = this.#runner.applying ?? frame;
      if (failed === undefined) this.#o.log.error({ feedId: this.#o.feedId, sessionUid: this.#uid, err: error }, 'frame skipped: processing failed');
      else this.#report(failed, 'frame skipped: processing failed', [{ error }]);
    }
  }

  /** The live state as it is now (C39's `live`): what a `bindLive` topic's select reads when the hub sends its value. */
  readonly #live = () => this.#runner.state;

  /**
   * A sub-machine's open spans as they are now (C20): what a `bindSituation` topic carries when the hub sends its value,
   * never built per frame. A copy of the view's situation's open spans; closed spans are not resent (C54).
   */
  readonly #spansOf: SpansOf = (machine: MachineId) => ({ open: [...(situationOf(this.#runner.state).byMachine[machine] ?? [])] });

  /** Each frame the runner applied: storage, the scheduler and the topics. */
  readonly #onResult = (result: StepResult, frame: Frame): void => {
    const { feedId, publisher, storage, log } = this.#o;
    const scheduler = this.#scheduler;
    if (!this.#started) {
      this.#started = true;
      scheduler.setNeeded(this.#o.needed());
    }
    try {
      // The row stores every slot's car key from the live identity and the teammate the engine placed: whenever either
      // changes (a rewind included), the row follows (the newest wins). Then the log's new facts are appended (C24).
      // The row's kind follows the weekend phase once the machine decided it (C14, C62).
      const rowChanged = result.changed.has('identity') || this.#teammate() !== this.#storedTeammate || sessionKindOf(this.weekendPhase) !== this.#storedKind;
      if (storage !== undefined && rowChanged) this.#storeRow((row) => storage.upsertSession(row));
      storage?.writeLog(this.#key, result.state.log);
      // A session time that fell back with no flashback and no start: the engine keeps its race clock monotonic (spec 3.3); worth knowing.
      if (result.clockFall) log.info({ feedId, sessionUid: this.#uid, clockFall: result.clockFall }, 'session time fell back');
      // A forward jump of over a minute that is no post-session jump (a stall while the garage clock runs ahead): it
      // changes nothing (spec 3.3); worth knowing too.
      if (result.clockJump) log.info({ feedId, sessionUid: this.#uid, clockJump: result.clockJump }, 'session time jumped forward');
      // A flashback is no fact (C27): a diagnostic line, with the game's target and the player's lap there.
      if (result.flashback) log.info({ feedId, sessionUid: this.#uid, flashback: result.flashback }, 'flashback');
      const { rewound } = result.delta;
      const unpublished: PublishError[] = [];
      if (rewound !== undefined) {
        // A flashback (the only rewind, C30) restored the scheduler's bookkeeping with the state (C27), also one to the
        // first snapshot (target frame -1). A run triggered before it would land on the new timeline.
        this.#o.jobs?.flashback();
        unpublished.push(...publisher.resendInsights(rewound));
      }
      this.#o.calcStats?.atSessionTime(result.state.sessionTime);
      this.#enterSnapshots(result.state);
      const scheduled = scheduler.run(this.#schedulerInput(result.state, result.changed, result.delta));
      this.#lastPass = result.delta.after;
      // Each topic is published on its own: a failing feature binding never holds back the others.
      unpublished.push(
        ...publisher.publishOutputs(scheduled),
        ...publisher.publishLive(this.#live),
        ...publisher.publishSituations(this.#spansOf, result.changed, rewound !== undefined),
        ...publisher.publishHistory(result.state.history, result.delta),
        ...publisher.publishInsights(scheduled.insights, { frameId: frame.frameId }),
      );
      this.#publishActive(result.state.history.decisions);
      this.#o.basis?.applied({
        basis: result.state.basis?.basis,
        phase: this.weekendPhase,
        totalLaps: result.state.session.totalLaps,
        frameNumber: result.state.frameNumber,
        rewound: rewound !== undefined,
      });
      this.#reportSeats(result.state);
      const { cars, playerCar } = result.state;
      this.#o.jobs?.triggerRan(scheduled, { lap: cars[playerCar]?.timing.lap ?? 0, frameId: frame.frameId });
      for (const correction of result.corrections) log.info({ feedId, sessionUid: this.#uid, correction }, 'lap time corrected');
      if (unpublished.length > 0) this.#report(frame, 'topic not published, marked errored', unpublished);
    } catch (error) {
      this.#report(frame, 'frame skipped: processing failed', [{ error }]);
    }
  };

  /**
   * `calibration.active` (C54, C62a) as the projection has it: the newest `calibrationChosen` decision's set and snapshot
   * (`picked`), else the start snapshot's; handed to `onActive` when it changed. It follows the projection, so a pick's
   * void restores the start (C27a, C33). The snapshot is the units' (`priorsOf`, C43): `snapshot` and `setName` are
   * `null` and empty without one (`defaults`, no set, or a snapshot the run does not hold).
   */
  #publishActive(decisions: readonly DeepReadonly<DecisionRecord>[]): void {
    const { onActive, session } = this.#o;
    if (onActive === undefined) return;
    const chosen = decisions.findLast((d) => d.kind === 'calibrationChosen');
    const priors = priorsOf(decisions, this.#priors);
    const snapshot = priors.known ? priors.value : undefined;
    const value: CalibrationActiveValue = known(
      {
        sessionUid: this.#uid,
        trackId: session.trackId,
        setId: chosen === undefined ? (snapshot?.setId ?? null) : chosen.setId,
        setName: snapshot?.setName ?? '',
        snapshot: snapshot?.fingerprint ?? null,
        picked: chosen !== undefined,
      },
      ACTIVE_AT,
    );
    const json = JSON.stringify(value);
    if (json === this.#active) return;
    this.#active = json;
    onActive(value);
  }

  /**
   * The feed's player car and teammate while their open `car-driver` span is `human` (the machine's, C17, C20), each
   * with its seat from the live identity (Participants); handed to `onSeats` when they change.
   */
  #reportSeats(state: StepResult['state']): void {
    const { onSeats } = this.#o;
    if (onSeats === undefined) return;
    const open = situationOf(state).byMachine[carDriverSpans.machine] ?? [];
    const seats = ourCars(state)
      .filter((car) => open.some((s) => s.carId === car && s.kind === 'human'))
      .flatMap((car): Omit<LiveSeat, 'feedId'>[] => {
        const identity = state.cars[car]?.identity;
        if (identity === undefined) return [];
        const key = carKeyOf(identity);
        return [{ carId: car, team: key.teamId, raceNumber: key.raceNumber }];
      });
    const json = JSON.stringify(seats);
    if (json === this.#seats) return;
    this.#seats = json;
    onSeats(seats);
  }

  /**
   * The scheduler's input for `state` (C39): its live state, situation and projection, the weekend's earlier sessions, the
   * run's config and the feed health, the run's priors (the scheduler gives `view.priors` from them and the projection's
   * decisions, C62a) and the session's track file (C62b).
   */
  #schedulerInput(state: StepResult['state'], changed: SchedulerInput['changed'], delta: SchedulerInput['delta']): SchedulerInput {
    return {
      live: state,
      situation: situationOf(state),
      history: state.history,
      changed,
      delta,
      basis: state.basis,
      feed: this.#o.feedView(),
      config: this.#o.config,
      priors: this.#priors,
      track: this.#track,
      // The run's profile snapshot (C62c), fixed once taken.
      drivers: this.#drivers ?? null,
      // The run's snapshots (C62a): none before the slots are known.
      profiles: this.#snapshotsIn ? this.#snapshots : null,
    };
  }

  /**
   * The first frame whose slots are known (its Participants applied): the run's snapshots enter (`snapshots.atSlots`),
   * before the scheduler runs on it. A failure is logged and the run has none.
   */
  #enterSnapshots(state: StepResult['state']): void {
    const { snapshots } = this.#o;
    if (this.#snapshotsIn || snapshots === undefined || !state.cars.some((car) => car.updatedAt.participants !== undefined)) return;
    this.#snapshotsIn = true;
    try {
      this.#snapshots = snapshots.atSlots(this.#viewOf(state), this.#snapshots);
    } catch (error) {
      this.#snapshots = null;
      this.#o.log.error({ feedId: this.#o.feedId, sessionUid: this.#uid, err: error }, 'run snapshot failed: the run has no profiles');
    }
  }

  /**
   * One scheduler pass on the current state with nothing changed and an empty history delta, restricted to the newly
   * needed calculators `only`: one that never ran is due and runs. Every other calculator stays untouched, `feed`
   * readers included (re-running `feed.status` on the last packet's time would undo a stale status). The outputs and
   * insights are published; history topics have nothing new.
   */
  #evaluateNow(only: ReadonlySet<CalculatorId>): void {
    const { feedId, publisher, log } = this.#o;
    const scheduler = this.#scheduler;
    const { state } = this.#runner;
    this.#o.calcStats?.atSessionTime(state.sessionTime);
    const lengths = projectionLengths(state.history);
    const scheduled = scheduler.run(this.#schedulerInput(state, new Set(), { before: lengths, after: lengths }), { only });
    // A pass between frames: a flashback to the frame before it undoes it too.
    const unpublished = [...publisher.publishOutputs(scheduled), ...publisher.publishInsights(scheduled.insights, { frameId: state.lastFrameId, between: true })];
    for (const { error, topic } of unpublished) {
      log.error({ feedId, sessionUid: this.#uid, ...(topic && { topic }), err: error }, 'topic not published on a demand change, marked errored');
    }
    // A job whose trigger ran starts for the frame the feed is at (C49); once the session ended its runs are dropped
    // (`FeedJobs.sessionEnded`), so none starts.
    if (this.#endedPhase === undefined) this.#o.jobs?.triggerRan(scheduled, { lap: state.cars[state.playerCar]?.timing.lap ?? 0, frameId: state.lastFrameId });
  }

  /** Logs every failure of the frame and dumps the frame once, with the first failure. */
  #report(frame: Frame, message: string, failures: ReadonlyArray<{ error: unknown; topic?: TopicName }>): void {
    const { feedId, log } = this.#o;
    for (const { error, topic } of failures) {
      log.error({ feedId, sessionUid: this.#uid, frameId: frame.frameId, ...(topic && { topic }), err: error }, message);
    }
    if (failures[0] !== undefined) this.#dump(frame, failures[0].error);
  }

  #dump(frame: Frame, error: unknown): void {
    const { feedId, log, dumpsDir, file } = this.#o;
    if (dumpsDir === undefined || this.#dumps >= MAX_DUMPS_PER_SESSION) return;
    this.#dumps++;
    try {
      const pwrec = file?.position ?? { t: this.#lastReceivedAtMs };
      const path = writeDebugDump(dumpsDir, { feedId, sessionUid: this.sessionUid, frame, pwrec, error });
      log.info({ feedId, sessionUid: this.#uid, path }, 'debug dump written');
    } catch (dumpError) {
      log.error({ feedId, sessionUid: this.#uid, err: dumpError }, 'debug dump failed');
    }
  }

  /**
   * The session's row from the engine's values and the recording's: the session as the state holds it (the first
   * Session packet's until a frame was applied), the feed's player car and every slot's car key from the live identity.
   */
  #row(): SessionRow {
    const { startedAt, pwrecPath } = this.#o;
    const { state } = this.#runner;
    return sessionRowOf({
      sessionUid: this.#uid, session: state.session, playerCar: this.#key.playerCar, teammateCar: this.#teammate(), startedAt, pwrecPath, cars: carsOf(state),
      weekendPhase: this.weekendPhase,
    });
  }

  /** Writes the session's row (live: `start`, then `upsertSession`) and keeps the teammate it was written with. */
  #storeRow(write: (row: SessionRow) => void): void {
    const row = this.#row();
    this.#storedTeammate = row.teammateCar;
    this.#storedKind = row.kind;
    write(row);
  }

  /** The teammate the engine placed now (`live.teammateCar`, C43); `null` when it placed none. */
  #teammate(): CarId | null {
    return this.#runner.state.teammateCar ?? null;
  }
}

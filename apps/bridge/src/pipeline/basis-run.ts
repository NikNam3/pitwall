// One session's basis (C38, C39, C54, C55, C61, C62; SP4.3e spec §4.2): the session-start basis, the context of a chosen
// basis, the basis sidecar and the `basis.active` topic, as the feed's pipeline hands them to its session.
//
// - Live (`live`): at the first Participants the C62 preselection (`preselect`) over the seat's earlier sessions of the
//   weekend and the team's last confirmed choice on the track; the session starts on the preselection's current
//   sessions, the sidecar `{ start, preselected }` is written, and the rest are made current (`ensureCurrent`, priority
//   `runningBasis`; no frame waits) and enter by a `basisChosen` naming the whole preselection, unless a basis was chosen
//   since (`commit`).
// - A replay or reprocess with the recording's sidecar (`recorded`): the session starts on its `start`, made current
//   before the run's first frame by the feed's pipeline (C61); its decisions come back from the decisions sidecar (C76).
// - A continued recording (C59, a running session, `recorded` and `live`): it starts on its `start`'s current sessions
//   without waiting; the stale ones and the preselection's others are queued (`runningBasis`) and the preselection enters
//   by a `basisChosen` once current, unless its decisions hold a choice.
// - A recording without a sidecar, or a run without the preselection's inputs: the seat's earlier sessions of the weekend.
// - The plan (C62d, R20, R22): in a race or sprint `basis.active.plan` is the newest plan choice of the current timeline,
//   as committed (`choosePlan`, recorded in the sidecar's `plans` at its record index with the frame its decisions
//   describe); a later edit of the saved plan changes nothing of it; after a flashback it is the newest choice at or
//   before the frame restored to (C27a, C33); a replay shows the recorded ones (`showRecorded`).
import type { BasisActive } from '@pitwall/contracts';
import { NO_BASIS, type Association, type BasisSidecar, type CarKey, type FeedId, type SessionBasis, type SessionRef, type TeamId, type TrackId, type WeekendPhase } from '@pitwall/domain';
import type { BasisContext, DeepReadonly } from '@pitwall/engine/readers';
import type { TopicHub } from '../hub/topic-hub.ts';
import type { Logger } from '../log.ts';
import { associationOf, storedSlotsOf } from '../profiles/basis/slots-association.ts';
import type { StoredSlots } from '../profiles/check/stored-slices.ts';
import type { StoredAssociationOf } from '../profiles/basis/stored-association.ts';
import type { SessionKey, SessionRow, StoredSessionRow } from '../storage/db.ts';
import type { RebuildService } from '../storage/rebuild-service-types.ts';
import { basisSidecarPath, type PlanEntry, type RecordedBasis, type ShownPlan } from './basis-sidecar.ts';
import type { LastChoice, LastChoiceStore } from './last-choice-types.ts';
import { preselect, type PreselectInput } from './session-basis.ts';
import type { SessionStorage } from './session-storage.ts';

/** The live preselection's inputs (C61, C62): the rebuild service and the team's last confirmed choices. */
export type BasisInputs = {
  rebuild: Pick<RebuildService, 'ensureCurrent'>;
  lastChoice: Pick<LastChoiceStore, 'read'>;
  /**
   * Contract change 8 (C62, C62c): a basis session's final association as the bridge reads it when the session enters
   * the basis (`storedAssociation(dataDir)`), appended to the basis sidecar's `associations` with the record index; unset:
   * every basis session's association from its slots alone.
   */
  association?: StoredAssociationOf;
};

/** A rebuild's progress as `basis.active` shows it: sessions done of the total; `null` while nothing is rebuilt. */
export type BasisProgress = { done: number; total: number } | null;

export type BasisRunOptions = {
  feedId: FeedId;
  hub: Pick<TopicHub, 'publishState'>;
  log: Logger;
  storage: SessionStorage | undefined;
  /** Live, preselecting: the preselection's inputs; with `recorded`, a continued recording's queue only. */
  live?: BasisInputs;
  /** The recording's basis sidecar (a replay, a reprocess, a continued recording); `null`: the recording has none. */
  recorded?: RecordedBasis | null;
  /**
   * The session file's recording, where a live session writes its basis sidecar and a live or continued one adds its
   * plan choices (R20); none without a session file.
   */
  file?: string;
  /** Writes a sidecar of the session file (a failure is the file's write failure). */
  writeSidecar: (path: string, value: unknown) => void;
  /** Commits `basisChosen { basis }` to the running session (the runner, with its next frame, and the decisions sidecar). */
  commit: (basis: SessionBasis) => void;
  /** Whether the running session holds a `basisChosen` decision, committed or pending. */
  chosen: () => boolean;
  /** A continued recording (C59) whose decisions sidecar holds a `basisChosen`: they come back as its replay runs. */
  recordedChoice?: boolean;
  /** The record index a basis session enters at: the record being processed, the next the session keeps (C76); default 0. */
  recordIndex?: () => number;
};

type AssociationEntry = NonNullable<BasisSidecar['associations']>[number];
const sameRef = (a: SessionRef, b: SessionRef): boolean => a.sessionUid === b.sessionUid && a.weekendId === b.weekendId;

/**
 * The preselection's kind of the session from its weekend phase (C14). At the first Participants no frame has been
 * applied, so the phase is still pending there and a race's rule applies (both kinds).
 */
const kindOf = (phase: WeekendPhase): PreselectInput['kind'] =>
  phase.kind === 'practice' || phase.kind === 'qualifying' ? phase.kind : phase.kind === 'race' && phase.format === 'sprint' ? 'sprint' : 'race';

const refsOf = (basis: SessionBasis): SessionRef[] => [...basis.practice, ...(basis.qualifying === null ? [] : [basis.qualifying])];
const refText = (ref: SessionRef): string => `${ref.sessionUid}@${ref.weekendId}`;
const keyOfRow = (row: StoredSessionRow): SessionKey => ({ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar });

/** The part of `basis` whose sessions are in `rows` (the current ones), in `basis`'s order. */
const within = (basis: SessionBasis, rows: readonly StoredSessionRow[]): SessionBasis => {
  const has = (ref: SessionRef): boolean => rows.some((row) => row.sessionUid === ref.sessionUid && row.weekendId === ref.weekendId);
  return { practice: basis.practice.filter(has), qualifying: basis.qualifying !== null && has(basis.qualifying) ? basis.qualifying : null };
};

const lastChoiceOf = (choice: LastChoice | undefined): BasisActive['lastChoice'] =>
  choice === undefined ? null : { basis: { practice: [...(choice.basis.practice?.refs ?? [])], qualifying: choice.basis.qualifying?.ref ?? null }, plan: choice.plan.id };

/** One session's basis; built when the session starts, closed when it ends. */
export class BasisRun {
  readonly #o: BasisRunOptions;
  /** The player's seat (team and race number), once the first Participants named it. */
  #player: CarKey | undefined;
  #start: SessionBasis | undefined;
  #lastChoice: BasisActive['lastChoice'] = null;
  /** The basis in use at the newest applied frame. */
  #inUse: SessionBasis | undefined;
  #raceLaps: number | null = null;
  /**
   * The plan the session chose (C62d, R22): the newest plan choice of the current timeline, as committed; `null` before
   * any or for none.
   */
  #plan: ShownPlan = null;
  /** The plan choices of the current timeline, in order, each with the frame its decisions describe (C27a). */
  #timeline: Array<Pick<PlanEntry, 'frame' | 'plan'>> = [];
  /** The frame number of the newest applied frame (C26); 0 before the first. */
  #frame = 0;
  /**
   * The basis sidecar's start and preselection as the session file holds them (a live session's as it wrote them, a
   * continued recording's as its first run left them); `undefined` until written (a plan choice before then is written
   * with them).
   */
  #sidecar: BasisSidecar | undefined;
  /** Every plan choice that reached the feed in the session, in order (R20): the sidecar's `plans`. */
  #plans: PlanEntry[] = [];
  /** Each basis session's final association when it entered, in order (contract change 8): the sidecar's `associations`. */
  #associations: AssociationEntry[] = [];
  #rebuilding: BasisProgress = null;
  /** The named sessions' rows by `refText`, read once each. */
  readonly #rows = new Map<string, StoredSessionRow | null>();
  /** The session's own row: its ref and track (the picker's candidates are the seat's other sessions on it). */
  #own: Pick<SessionRow, 'sessionUid' | 'weekendId' | 'trackId'> | undefined;
  /** The picker's candidates, read once (`#candidatesOf`); dropped when a rebuild ends, so their staleness is read again. */
  #candidates: StoredSessionRow[] | undefined;
  /** The last `basis.active` published, as JSON: published again only when it changes. */
  #published: string | undefined;
  #closed = false;

  constructor(opts: BasisRunOptions) {
    this.#o = opts;
    if (opts.recorded !== undefined && opts.recorded !== null) {
      this.#sidecar = { start: opts.recorded.start, preselected: opts.recorded.preselected };
      this.#plans = [...(opts.recorded.plans ?? [])];
      this.#associations = [...(opts.recorded.associations ?? [])];
    }
  }

  /** The player's seat, once the session started. */
  get player(): CarKey | undefined {
    return this.#player;
  }

  /**
   * The session-start basis of `row`'s session for the player's seat (`basis.start`, asked once at the first
   * Participants); `undefined` when storage is off.
   */
  start(player: CarKey, row: SessionRow, phase: WeekendPhase): BasisContext | undefined {
    this.#player = player;
    this.#own = { sessionUid: row.sessionUid, weekendId: row.weekendId, trackId: row.trackId };
    const { recorded, live } = this.#o;
    if (recorded !== undefined && recorded !== null) {
      this.#start = recorded.start;
      // A continued recording (C59): a running session never waits; what of its basis is stale enters by decision (C61).
      if (live !== undefined) this.#queue(recorded.preselected, recorded.start, live);
    } else if (live !== undefined && recorded === undefined) {
      this.#startLive(player, row, phase, live);
    } else {
      const context = this.#o.storage?.weekendContext(row, player);
      this.#start = context?.basis ?? NO_BASIS;
      this.#inUse = this.#start;
      this.#publish();
      return this.#withAssociations(context, player);
    }
    this.#inUse = this.#start;
    this.#publish();
    return this.#withAssociations(this.#o.storage?.basisContext(this.#start ?? NO_BASIS, player), player);
  }

  /** The context of a chosen basis for the player's seat (`basis.registered`, C62): only the sessions the seat stored. */
  registered(basis: SessionBasis): BasisContext | undefined {
    const player = this.#player;
    return player === undefined ? undefined : this.#withAssociations(this.#o.storage?.basisContext(basis, player), player);
  }

  /**
   * Each session of a basis entering the run with its final association (C62, C62c; contract change 8): the newest one
   * the sidecar recorded for it up to now (a replay, a continued recording's first part: C38); else, live, the one the
   * bridge reads now (`live.association`), appended to the sidecar with the record index when it differs from the
   * newest recorded; else the association from its slots alone (`associationOf`), human frames none.
   */
  #withAssociations(context: BasisContext | undefined, player: CarKey): BasisContext | undefined {
    if (context === undefined) return undefined;
    const at = this.#o.recordIndex?.() ?? 0;
    const read = this.#o.live?.association;
    let added = false;
    const sessions = context.sessions.map((s) => {
      const ref: SessionRef = { sessionUid: s.sessionUid, weekendId: s.weekendId };
      const recorded = this.#associations.findLast((e) => sameRef(e.session, ref) && e.at <= at);      if (this.#o.recorded !== undefined && recorded !== undefined) return { ...s, association: structuredClone(recorded.association) };
      const row = this.#o.storage?.seatRowsOf([ref], player)?.[0];
      if (row === undefined) return s;
      const slots = storedSlotsOf(row, s.projection);
      const association = read === undefined ? undefined : this.#readAssociation(read, ref, slots, row.pwrecPath);
      if (association === undefined) return { ...s, association: associationOf(slots) };
      if (recorded === undefined || JSON.stringify(recorded.association) !== JSON.stringify(association)) {
        this.#associations.push({ session: ref, association, at });
        added = true;
      }
      return { ...s, association: structuredClone(association) };
    });
    if (added) this.#writeSidecar();
    return { ...context, sessions };
  }

  /** A basis session's final association as the bridge reads it now; `undefined` (logged) when it cannot be read. */
  #readAssociation(read: StoredAssociationOf, ref: SessionRef, slots: StoredSlots, recording: string | null): Association | undefined {
    const { log, feedId } = this.#o;
    try {
      return read(ref, slots, recording);
    } catch (error) {
      log.error({ feedId, session: ref, err: error }, 'basis association not read: the session enters with its slots alone');
      return undefined;
    }
  }

  /**
   * The keys of `basis`'s sessions the seat stored, current or stale: what to make current before it enters (C61). The
   * seat is the session's player's, or `player` before the first Participants reached the runner.
   */
  keysOf(basis: SessionBasis, player: CarKey | undefined = this.#player): SessionKey[] {
    if (player === undefined) return [];
    return (this.#o.storage?.seatRowsOf(refsOf(basis), player) ?? []).map(keyOfRow);
  }

  /**
   * The team's basis for a feed that joins it (C1a, C62): committed at once when the seat's sessions of it are current,
   * else once they are (`ensureCurrent`, priority `runningBasis`; no frame waits), and then only while `still()` holds
   * (no newer choice of the team meanwhile).
   */
  enter(basis: SessionBasis, player: CarKey, still: () => boolean): void {
    const { storage, live, log, feedId } = this.#o;
    const stale = (storage?.seatRowsOf(refsOf(basis), player) ?? []).filter((row) => storage?.isStale(row)).map(keyOfRow);
    if (stale.length === 0 || live === undefined) {
      this.#o.commit(basis);
      return;
    }
    live.rebuild
      .ensureCurrent(stale, { priority: 'runningBasis', onProgress: (n, total) => this.rebuilding({ done: n, total }) })
      .then(
        () => {
          this.rebuilding(null);
          if (!this.#closed && still()) this.#o.commit(basis);
        },
        (error: unknown) => {
          log.error({ feedId, err: error }, "the team's basis not made current: the joining feed stays on its own");
          this.rebuilding(null);
        },
      );
  }

  /**
   * After each applied frame (number `frameNumber`, C26): the basis in use there and the race laps (`null` outside a
   * race), for `basis.active`. After a flashback (`rewound`) the frames after the one restored to (`frameNumber - 1`,
   * the flashback's frame counting on from it) never happened: the plan shown is the newest choice at or before it
   * (C27a, C33), as in a run that never saw them.
   */
  applied(o: { basis: DeepReadonly<SessionBasis> | undefined; phase: DeepReadonly<WeekendPhase>; totalLaps: number; frameNumber: number; rewound: boolean }): void {
    this.#frame = o.frameNumber;
    if (o.rewound) {
      const restored = o.frameNumber - 1;
      this.#timeline = this.#timeline.filter((entry) => entry.frame <= restored);
      this.#plan = this.#timeline.at(-1)?.plan ?? null;
    }
    if (this.#start === undefined) return;
    // The state's basis is read-only and only read here (published as it is, C54).
    this.#inUse = (o.basis as SessionBasis | undefined) ?? this.#start;
    this.#raceLaps = o.phase.kind === 'race' ? o.totalLaps : null;
    this.#publish();
  }

  /** A rebuild of the sessions a basis names: its progress, or `null` once it is done. */
  rebuilding(progress: BasisProgress): void {
    if (this.#closed) return;
    if (progress === null) {
      this.#rows.clear();
      this.#candidates = undefined;
    }
    this.#rebuilding = progress;
    this.#publish();
  }

  /**
   * A plan choice reached the feed (C62d, R20, R22): the race-start commit of the team's last chosen or saved plan, or a
   * later `basis.choose` with a plan (`null`: none), as committed. `basis.active` shows it, and the basis sidecar records
   * it at record index `at`, where the choice reached the feed, with the frame its decisions describe: the session's
   * next frame, which carries them to the runner. A later edit of the saved plan changes nothing of it (C62d, C75).
   */
  choosePlan(at: number, plan: ShownPlan): void {
    if (this.#closed) return;
    const entry: PlanEntry = { at, frame: this.#frame + 1, plan: plan === null ? null : { ...plan } };
    this.#plans.push(entry);
    this.#writeSidecar();
    this.#show(entry);
  }

  /** A replay or reprocess reached a recorded plan choice (C38, R20): `basis.active` shows it; nothing is written. */
  showRecorded(entry: Pick<PlanEntry, 'frame' | 'plan'>): void {
    if (this.#closed) return;
    this.#show(entry);
  }

  #show(entry: Pick<PlanEntry, 'frame' | 'plan'>): void {
    this.#timeline.push({ frame: entry.frame, plan: entry.plan });
    this.#plan = entry.plan;
    this.#publish();
  }

  /** The session ended: nothing more is committed or published. */
  close(): void {
    this.#closed = true;
  }

  #startLive(player: CarKey, row: SessionRow, phase: WeekendPhase, live: BasisInputs): void {
    const { storage, log, feedId } = this.#o;
    let last: LastChoice | undefined;
    try {
      last = live.lastChoice.read(player.teamId as TeamId, row.trackId as TrackId);
    } catch (error) {
      log.error({ feedId, err: error }, 'last choice not read: the preselection has none');
    }
    this.#lastChoice = lastChoiceOf(last);
    const own = storage?.seatSessionsBefore(row, player) ?? [];
    const { basis: preselected } = preselect({ own, last, kind: kindOf(phase) });
    // The session starts on the preselection's current sessions (C61, C62).
    const current = (storage?.seatRowsOf(refsOf(preselected), player) ?? []).filter((r) => !storage?.isStale(r));
    this.#start = within(preselected, current);
    this.#sidecar = { start: this.#start, preselected };
    this.#writeSidecar();
    this.#queue(preselected, this.#start, live);
  }

  /** The basis sidecar to the session file, with the plan choices so far (none: no `plans`); nothing before it is known. */
  #writeSidecar(): void {
    const { file } = this.#o;
    const sidecar = this.#sidecar;
    if (file === undefined || sidecar === undefined) return;
    const value: RecordedBasis = {
      ...sidecar,
      ...(this.#plans.length > 0 && { plans: this.#plans }),
      ...(this.#associations.length > 0 && { associations: this.#associations }),
    };
    this.#o.writeSidecar(basisSidecarPath(file), value);
  }

  /**
   * The preselection's sessions the session does not run on: those the seat stored that the start does not name, and
   * those of the start that are stale (a continued recording after a rules-version change, C59, C61), are made current,
   * and then the whole preselection enters by decision, unless a basis was chosen since (C62). No frame waits for it. A
   * continued recording whose decisions already hold a choice queues nothing: its start is no longer its basis.
   */
  #queue(preselected: SessionBasis, start: SessionBasis, live: BasisInputs): void {
    const player = this.#player;
    const storage = this.#o.storage;
    if (player === undefined || this.#o.recordedChoice === true) return;
    const startRefs = new Set(refsOf(start).map(refText));
    const missing = (storage?.seatRowsOf(refsOf(preselected), player) ?? []).filter((row) => !startRefs.has(refText(row)) || storage?.isStale(row));
    if (missing.length === 0) return;
    const { log, feedId } = this.#o;
    const keys = missing.map(keyOfRow);
    const done = (): void => {
      this.rebuilding(null);
      if (this.#closed || this.#o.chosen()) return;
      this.#o.commit(preselected);
    };
    live.rebuild
      .ensureCurrent(keys, { priority: 'runningBasis', onProgress: (n, total) => this.rebuilding({ done: n, total }) })
      .then(done, (error: unknown) => {
        log.error({ feedId, err: error }, 'preselected basis not made current: the session stays on its start');
        this.rebuilding(null);
      });
  }

  /** `basis.active` (C54, C55): published by the feed's pipeline, typed by its topic file, whenever it changes. */
  #publish(): void {
    if (this.#closed || this.#start === undefined) return;
    const basis = this.#inUse ?? this.#start;
    const value: BasisActive = {
      basis,
      start: this.#start,
      sessions: this.#sessionsOf([basis, this.#start, ...(this.#lastChoice === null ? [] : [this.#lastChoice.basis])]),
      // outside a race or sprint no plan is shown (C62d)
      plan: this.#raceLaps === null ? null : this.#plan,
      raceLaps: this.#raceLaps,
      rebuilding: this.#rebuilding,
      lastChoice: this.#lastChoice,
    };
    const json = JSON.stringify(value);
    if (json === this.#published) return;
    this.#published = json;
    this.#o.hub.publishState(this.#o.feedId, 'basis.active', () => value);
  }

  /**
   * The picker's candidates (R18): every stored practice and qualifying of the seat on the session's track, the session
   * itself aside, then per session the bases name and the seat stored (kind: its place in the basis); each with its date,
   * kind, track and whether it is stale (C61).
   */
  #sessionsOf(bases: readonly SessionBasis[]): BasisActive['sessions'] {
    const storage = this.#o.storage;
    const entry = (row: StoredSessionRow, kind: 'practice' | 'qualifying'): BasisActive['sessions'][string] => ({
      date: row.startedAt,
      kind,
      trackId: row.trackId as TrackId,
      stale: storage?.isStale(row) ?? false,
    });
    const sessions: BasisActive['sessions'] = {};
    for (const row of this.#candidatesOf()) {
      if (row.kind === 'practice' || row.kind === 'qualifying') sessions[refText(row)] ??= entry(row, row.kind);
    }
    for (const basis of bases) {
      const roles: Array<[SessionRef, 'practice' | 'qualifying']> = [
        ...basis.practice.map((ref): [SessionRef, 'practice'] => [ref, 'practice']),
        ...(basis.qualifying === null ? [] : [[basis.qualifying, 'qualifying'] as [SessionRef, 'qualifying']]),
      ];
      for (const [ref, kind] of roles) {
        const row = this.#rowOf(ref);
        if (row !== null) sessions[refText(ref)] ??= entry(row, kind);
      }
    }
    return sessions;
  }

  /** The seat's stored sessions on the session's track but the session's own, read once (again after a rebuild). */
  #candidatesOf(): readonly StoredSessionRow[] {
    if (this.#candidates !== undefined) return this.#candidates;
    const player = this.#player;
    const own = this.#own;
    const rows = player === undefined || own === undefined ? [] : (this.#o.storage?.seatSessionsOnTrack(own.trackId, player) ?? []);
    this.#candidates = own === undefined ? rows : rows.filter((row) => !(row.sessionUid === own.sessionUid && row.weekendId === own.weekendId));
    return this.#candidates;
  }

  #rowOf(ref: SessionRef): StoredSessionRow | null {
    const text = refText(ref);
    const cached = this.#rows.get(text);
    if (cached !== undefined) return cached;
    const player = this.#player;
    const row = player === undefined ? null : (this.#o.storage?.seatRowsOf([ref], player)?.[0] ?? null);
    this.#rows.set(text, row);
    return row;
  }
}

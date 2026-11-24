import { existsSync } from 'node:fs';
import { known, unknown, type CarId, type CarKey, type DecisionRecord, type Known, type SessionBasis, type SessionRef, type SessionUid, type TrackData, type WeekendPhase } from '@pitwall/domain';
import { projectionOfLog } from '@pitwall/engine/log';
import type { DeepReadonly, Projection, ProjectionState, BasisContext, StoredSession } from '@pitwall/engine/readers';
import { createLogger, type Logger } from '../log.ts';
import type { Db, SessionKey, StoredSessionKind, SessionRow, StoredSessionRow } from './db.ts';
import { logOfRows, type StoredFact } from './log-rows.ts';

type SessionDbRow = {
  session_uid: string;
  weekend_id: string;
  season_id: string;
  player_car: number;
  teammate_car: number | null;
  track_id: number;
  started_at: string;
  pwrec_path: string | null;
  settings: string;
  rules_version: string;
  complete: number;
  kind: string;
  /** JSON `SessionBasis`; NULL without a basis sidecar. */
  start_basis: string | null;
};

/** The basis that names `sessions` (C62): per session its weekend-phase span's kind; the practice ones and the newest qualifying. */
const basisOf = (sessions: readonly StoredSession[]): SessionBasis => {
  const ofKind = (kind: string) => sessions.filter((s) => s.projection.spans['weekend-phase']?.[0]?.kind === kind).map((s) => ({ sessionUid: s.sessionUid, weekendId: s.weekendId }));
  return { practice: ofKind('practice'), qualifying: ofKind('qualifying').at(-1) ?? null };
};

type CarDbRow = { car_id: number; team_id: number; race_number: number; name: string | null; driver_id: number | null };

export type WeekendRepositoryOptions = {
  /** Where the warnings about sessions that cannot be served go. Default: nowhere. */
  log?: Logger;
  /** Rebuilds a session from its recording (`replaceLog`); without it an incomplete session is not served. */
  rebuild?: (row: StoredSessionRow) => Promise<void>;
  /**
   * The rules version this bridge computes (C61): a session stored under another one is stale, like one whose log is not
   * complete. Without it only completeness is checked.
   */
  rulesVersion?: string;
  /** The track file a stored session ran with (C62b), for `sessionsOnTrack`. Default: `notApplicable`. */
  track?: (row: StoredSessionRow) => Known<DeepReadonly<TrackData>>;
};

/**
 * A complete stored session on a track, as the calibration store reads it (C62a): its row, its weekend phase (from its
 * weekend-phase span), the track file it ran with and its projection (C34). A session of another rules version is
 * `stale` and has neither projection nor weekend phase: its log is never read before its rebuild (C61).
 */
export type TrackSession = StoredSessionRow & { track: Known<DeepReadonly<TrackData>> } & (
  | { stale: false; phase: WeekendPhase; projection: ProjectionState }
  | { stale: true; projection: undefined }
);

/** The read of the stored sessions on one track the calibration store needs. */
export type SessionsOnTrack = Pick<WeekendRepository, 'sessionsOnTrack' | 'newestTrackId'>;

/**
 * A complete stored session as the profile store reads it (C62c): a `TrackSession` (its row with its slots' team, race
 * number and name, its track file, its weekend phase and projection, or `stale` without either, C34, C61) and the AI
 * difficulty of its settings (`unknown('notReceived')` when its settings carry none).
 */
export type DriverSessionRow = TrackSession & { aiDifficulty: Known<number> };

/** The read of the stored sessions the profile store needs. */
export type DriverSessions = Pick<WeekendRepository, 'driverSessions'>;

/** The weekend phase a session's weekend-phase span stands for; `pending` without one. */
const phaseOf = (projection: Projection): WeekendPhase => {
  const span = projection.spans['weekend-phase']?.[0];
  return span === undefined ? { kind: 'pending' } : ({ kind: span.kind, ...(span.detail as object) } as WeekendPhase);
};

/** A stored session is stale when its log is not complete or another rules version produced it (C61): it is never served. */
export const isStale = (row: Pick<StoredSessionRow, 'complete' | 'rulesVersion'>, rulesVersion: string | undefined): boolean =>
  !row.complete || (rulesVersion !== undefined && row.rulesVersion !== rulesVersion);

const keyOf = (row: SessionDbRow): SessionKey => ({ sessionUid: row.session_uid, weekendId: row.weekend_id, playerCar: row.player_car as CarId });
/** The named parameters of a key; a caller's key object may carry more fields than a statement binds. */
const keyParams = ({ sessionUid, weekendId, playerCar }: SessionKey) => ({ sessionUid, weekendId, playerCar });
const keyText = ({ sessionUid, weekendId, playerCar }: SessionKey): string => `${sessionUid}/${weekendId}/${playerCar}`;
const OF_SESSION = 'session_uid = @sessionUid AND weekend_id = @weekendId AND player_car = @playerCar';

/**
 * The read side of storage: the sessions of a weekend (the rows), and the one read API (C34), a stored session's
 * projection, computed from its stored log by the engine's projection module (C28). A stale session (`isStale`: its log
 * not complete, or of another rules version) is never served (C61): `projectionOf` rebuilds it from its recording first;
 * a session whose recording is missing, or that its rebuild does not produce, is neither served nor deleted (C24), and
 * is warned about once per repository.
 */
export class WeekendRepository {
  readonly #statements;
  readonly #log: Logger;
  readonly #rebuild: WeekendRepositoryOptions['rebuild'];
  readonly #rulesVersion: string | undefined;
  readonly #track: NonNullable<WeekendRepositoryOptions['track']>;
  /** The sessions found unservable and warned about (`keyText`): neither rebuilt again nor warned about again. */
  readonly #unservable = new Set<string>();

  constructor(db: Db, opts: WeekendRepositoryOptions = {}) {
    this.#log = opts.log ?? createLogger({ level: 'silent' });
    this.#rebuild = opts.rebuild;
    this.#rulesVersion = opts.rulesVersion;
    this.#track = opts.track ?? (() => unknown('notApplicable'));
    const sessionColumns = `s.session_uid, s.weekend_id, w.season_id, s.player_car, s.teammate_car, s.track_id, s.started_at, s.pwrec_path, s.settings, s.rules_version, s.complete, s.kind, s.start_basis`;
    const sessionsFrom = `FROM sessions s JOIN weekends w ON w.weekend_id = s.weekend_id`;
    this.#statements = {
      weekendSessions: db.prepare(`SELECT ${sessionColumns} ${sessionsFrom} WHERE s.weekend_id = ? ORDER BY s.started_at, s.session_uid, s.player_car`),
      trackSessions: db.prepare(
        `SELECT ${sessionColumns} ${sessionsFrom} WHERE s.track_id = ? AND s.complete = 1 ORDER BY s.started_at, s.session_uid, s.player_car`,
      ),
      completeSessions: db.prepare(`SELECT ${sessionColumns} ${sessionsFrom} WHERE s.complete = 1 ORDER BY s.started_at, s.session_uid, s.player_car`),
      completePracticeAndQualifying: db.prepare(
        `SELECT ${sessionColumns} ${sessionsFrom} WHERE s.complete = 1 AND s.kind IN ('practice', 'qualifying') ORDER BY s.started_at, s.session_uid, s.player_car`,
      ),
      incompleteSessions: db.prepare(`SELECT ${sessionColumns} ${sessionsFrom} WHERE s.complete = 0 ORDER BY s.started_at, s.session_uid, s.player_car`),
      weekendIds: db.prepare(`SELECT DISTINCT weekend_id FROM sessions ORDER BY weekend_id`).pluck(),
      newestWeekend: db.prepare(`SELECT weekend_id FROM sessions ORDER BY started_at DESC, session_uid DESC, player_car DESC LIMIT 1`).pluck(),
      session: db.prepare(
        `SELECT ${sessionColumns} ${sessionsFrom} WHERE s.session_uid = @sessionUid AND s.weekend_id = @weekendId AND s.player_car = @playerCar`,
      ),
      startedAt: db.prepare(`SELECT started_at FROM sessions WHERE ${OF_SESSION}`).pluck(),
      // The weekend's sessions that started before `@startedAt` whose own player car had the player's team and race number.
      playerSessionsBefore: db.prepare(
        `SELECT ${sessionColumns} ${sessionsFrom}
         WHERE s.weekend_id = @weekendId AND s.started_at < @startedAt
           AND EXISTS (
             SELECT 1 FROM cars c
             WHERE c.session_uid = s.session_uid AND c.weekend_id = s.weekend_id AND c.player_car = s.player_car
               AND c.car_id = s.player_car AND c.team_id = @teamId AND c.race_number = @raceNumber)
         ORDER BY s.started_at, s.session_uid, s.player_car`,
      ),
      // The stored sessions of one session ref whose own player car had the seat's team and race number (C62).
      seatSessions: db.prepare(
        `SELECT ${sessionColumns} ${sessionsFrom}
         WHERE s.session_uid = @sessionUid AND s.weekend_id = @weekendId
           AND EXISTS (
             SELECT 1 FROM cars c
             WHERE c.session_uid = s.session_uid AND c.weekend_id = s.weekend_id AND c.player_car = s.player_car
               AND c.car_id = s.player_car AND c.team_id = @teamId AND c.race_number = @raceNumber)
         ORDER BY s.started_at, s.player_car`,
      ),
      // The stored sessions on a track whose own player car had the seat's team and race number (C62), oldest first.
      seatSessionsOnTrack: db.prepare(
        `SELECT ${sessionColumns} ${sessionsFrom}
         WHERE s.track_id = @trackId
           AND EXISTS (
             SELECT 1 FROM cars c
             WHERE c.session_uid = s.session_uid AND c.weekend_id = s.weekend_id AND c.player_car = s.player_car
               AND c.car_id = s.player_car AND c.team_id = @teamId AND c.race_number = @raceNumber)
         ORDER BY s.started_at, s.session_uid, s.player_car`,
      ),
      // Every stored session of one session ref, of any player car.
      refSessions: db.prepare(`SELECT ${sessionColumns} ${sessionsFrom} WHERE s.session_uid = @sessionUid AND s.weekend_id = @weekendId ORDER BY s.player_car`),
      newestTrack: db.prepare(`SELECT track_id FROM sessions ORDER BY started_at DESC, session_uid DESC, player_car DESC LIMIT 1`).pluck(),
      cars: db.prepare(`SELECT car_id, team_id, race_number, name, driver_id FROM cars WHERE ${OF_SESSION} ORDER BY car_id`),
      facts: db.prepare(`SELECT list, record FROM facts WHERE ${OF_SESSION} ORDER BY list, seq`),
    };
  }

  /** Every stored weekend id, each once, in id order. */
  weekendIds(): string[] {
    return this.#statements.weekendIds.all() as string[];
  }

  /** The weekend's rows in start order, each with its cars by car id, its rules version and whether it is complete. */
  sessionsOf(weekendId: string): StoredSessionRow[] {
    return (this.#statements.weekendSessions.all(weekendId) as SessionDbRow[]).map((row) => this.#toSession(row));
  }

  /**
   * The complete stored sessions on `trackId` in start order (C62a), each with its weekend phase and track file. One of
   * another rules version is `stale` and comes without its projection and weekend phase, its log unread (C61); an
   * incomplete one is left out.
   */
  sessionsOnTrack(trackId: number): TrackSession[] {
    return (this.#statements.trackSessions.all(trackId) as SessionDbRow[]).map((dbRow) => this.#trackSession(dbRow));
  }

  /**
   * Every complete stored session in start order, of every track (C62c), as `sessionsOnTrack` gives them, each with its
   * settings' AI difficulty. One of another rules version is `stale`, its log unread (C61); an incomplete one is left out.
   */
  driverSessions(): DriverSessionRow[] {
    return (this.#statements.completeSessions.all() as SessionDbRow[]).map((dbRow): DriverSessionRow => {
      const session = this.#trackSession(dbRow);
      const difficulty = session.settings['aiDifficulty'];
      return { ...session, aiDifficulty: typeof difficulty === 'number' ? known(difficulty, 0) : unknown('notReceived') };
    });
  }

  /**
   * Every complete stored row of kind `practice` or `qualifying` (a sprint shootout included), of every track and feed,
   * in start order, with its cars (C62): the rows alone, no log read, so a stale one is listed as it is and nothing is
   * rebuilt (C61). An incomplete one is left out.
   */
  storedSessions(): StoredSessionRow[] {
    return (this.#statements.completePracticeAndQualifying.all() as SessionDbRow[]).map((row) => this.#toSession(row));
  }

  /** A complete stored row as `sessionsOnTrack` gives it: stale without its projection (C61), else with it (C34). */
  #trackSession(dbRow: SessionDbRow): TrackSession {
    const row = this.#toSession(dbRow);
    const track = this.#track(row);
    if (isStale(row, this.#rulesVersion)) return { ...row, track, stale: true, projection: undefined };
    const projection = this.#projectionOfStored(keyOf(dbRow));
    return { ...row, track, stale: false, phase: phaseOf(projection), projection: projection as ProjectionState };
  }

  /** The weekend of the newest stored session (by start); `undefined` when none is stored. */
  newestWeekendId(): string | undefined {
    return this.#statements.newestWeekend.get() as string | undefined;
  }

  /** The track of the newest stored session (by start), of any weekend; `null` when none is stored. */
  newestTrackId(): number | null {
    return (this.#statements.newestTrack.get() as number | undefined) ?? null;
  }

  /** The row stored under `key`, with its cars, rules version and completeness; `undefined` when none is. */
  sessionOf(key: SessionKey): StoredSessionRow | undefined {
    return this.#row(key);
  }

  /** Every stored session whose log is not complete, of every weekend and feed, in start order (C59). */
  incompleteSessions(): StoredSessionRow[] {
    return (this.#statements.incompleteSessions.all() as SessionDbRow[]).map((row) => this.#toSession(row));
  }

  /** The weekend's stale sessions (`isStale`) in start order. */
  staleSessionsOf(weekendId: string): StoredSessionRow[] {
    return this.sessionsOf(weekendId).filter((row) => isStale(row, this.#rulesVersion));
  }

  /**
   * The stored session's projection (C34); `undefined` when nothing is stored under `key`. A stale session is rebuilt
   * from its recording first; one whose recording is missing, or that the rebuild does not produce, is not served, with
   * one warning, and stays stored as it is. The projection is the caller's own: it is computed from the log read for
   * this call, so no one else holds its lists.
   */
  async projectionOf(key: SessionKey): Promise<ProjectionState | undefined> {
    const row = this.#row(key);
    if (row === undefined) return undefined;
    if (isStale(row, this.#rulesVersion)) {
      if (this.#unservable.has(keyText(key))) return undefined;
      if (!this.#canRebuild(row)) {
        this.#warnUnservable(row, row.pwrecPath === null || !existsSync(row.pwrecPath) ? 'its recording is missing: not served, kept' : 'not served');
        return undefined;
      }
      await this.#rebuild?.(row);
      const rebuilt = this.#row(key);
      if (rebuilt === undefined || isStale(rebuilt, this.#rulesVersion)) {
        this.#warnUnservable(row, 'not rebuilt: not served, kept');
        return undefined;
      }
    }
    return this.#projectionOfStored(key) as ProjectionState;
  }

  /**
   * The rows of the weekend's sessions that started before `startedAt` whose own player car had `player`'s team and race
   * number (the seat's, C62), oldest first, stale ones included: what the preselection's own weekend is (SP4.3e §4.2).
   */
  seatSessionsBefore(weekendId: string, player: CarKey, startedAt: string): StoredSessionRow[] {
    const rows = this.#statements.playerSessionsBefore.all({ weekendId, startedAt, teamId: player.teamId, raceNumber: player.raceNumber }) as SessionDbRow[];
    return rows.map((row) => this.#toSession(row));
  }

  /**
   * The stored rows of `refs` of `player`'s seat (C62): per ref the stored session whose own player car had the seat's
   * team and race number, in the order of `refs`; a ref the seat never stored is missing, never an error.
   */
  seatRowsOf(refs: readonly SessionRef[], player: CarKey): StoredSessionRow[] {
    return refs.flatMap((ref) => {
      const rows = this.#statements.seatSessions.all({ sessionUid: ref.sessionUid, weekendId: ref.weekendId, teamId: player.teamId, raceNumber: player.raceNumber }) as SessionDbRow[];
      return rows.slice(0, 1).map((row) => this.#toSession(row));
    });
  }

  /**
   * The rows of every stored session on `trackId` whose own player car had `player`'s team and race number (the seat's,
   * C62), oldest first, stale ones included: the basis picker's candidates (`basis.active`, C54).
   */
  seatSessionsOnTrack(trackId: number, player: CarKey): StoredSessionRow[] {
    const rows = this.#statements.seatSessionsOnTrack.all({ trackId, teamId: player.teamId, raceNumber: player.raceNumber }) as SessionDbRow[];
    return rows.map((row) => this.#toSession(row));
  }

  /**
   * The rows of `refs` of every player car, stale ones included, in the order of `refs`: what a replay makes current
   * before its first frame, its seat not yet known (C61).
   */
  rowsOf(refs: readonly SessionRef[]): StoredSessionRow[] {
    return refs.flatMap((ref) =>
      (this.#statements.refSessions.all({ sessionUid: ref.sessionUid, weekendId: ref.weekendId }) as SessionDbRow[]).map((row) => this.#toSession(row)),
    );
  }

  /**
   * The context of `basis` for `player`'s seat (C39, C62): the named sessions the seat stored (`seatRowsOf`), oldest
   * first, each with its cars by car id and its projection; `basis` itself names them all. A session the seat never
   * stored is missing; a stale one (`isStale`) is left out with a warning, never read (C61): a basis enters the engine
   * only once its sessions are current, so the caller has made them current first.
   */
  contextOf(basis: SessionBasis, player: CarKey): BasisContext {
    const refs = [...basis.practice, ...(basis.qualifying === null ? [] : [basis.qualifying])];
    const sessions = this.seatRowsOf(refs, player)
      .filter((row) => {
        if (!isStale(row, this.#rulesVersion)) return true;
        this.#log.warn({ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar }, 'stored session stale, left out of the basis');
        return false;
      })
      .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))
      .map((row) => this.#storedSession({ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar }));
    return { basis, player: { teamId: player.teamId, raceNumber: player.raceNumber }, sessions };
  }

  /**
   * A stored session as the view carries it (C39, C62): the slots' team and race number, its projection, and (contract
   * change 8) its start time, settings and association.
   */
  #storedSession(key: SessionKey): StoredSession {
    // The driver name is the calibration panel's, never the view's.
    const cars = this.#carsOf(key).map(({ carId, carKey }) => ({ carId, carKey }));
    return { sessionUid: key.sessionUid as SessionUid, weekendId: key.weekendId, playerCar: key.playerCar, cars, projection: this.#projectionOfStored(key), ...this.#basisFields(key) };
  }

  /**
   * P1 (contract change 8, review H1): `startedAt` and `settings` from the stored row (a row stored before P1 has no
   * `raceLength`: 'unknown'), the association from the slots (track's, each slot's team's, each compound's, each AI
   * driver's profile; human frames none, C62); M5 then puts in the recorded one. Until P1: the row's start time, every
   * setting unknown and the track's profile alone.
   */
  #basisFields(key: SessionKey): Pick<StoredSession, 'association' | 'startedAt' | 'settings'> {
    const row = this.#row(key);
    const none = unknown('notApplicable');
    return {
      association: { track: `track:${row?.trackId ?? 0}`, car: [], tyre: {}, aiDriver: [], humanDriver: [] },
      startedAt: row?.startedAt ?? '',
      settings: { aiDifficulty: none, equalCars: none, totalLaps: none, raceLength: 'unknown' },
    };
  }

  /**
   * The basis of a recording without a basis sidecar (C62): the weekend's sessions that started before the session
   * `before` whose player car had `player`'s team and race number, oldest first, each with its cars by car id and its
   * projection. A stale session (`isStale`) is skipped with a warning and its key returned in `incomplete`. `startedAt`
   * stands for `before`'s start when its row is not stored yet (a rebuild writes it at the end). The context's `basis`
   * names the loaded sessions by their weekend-phase span: the practice ones, and the newest qualifying.
   */
  weekendContext(
    weekendId: string,
    player: CarKey,
    before: SessionKey,
    opts: { startedAt?: string } = {},
  ): { context: BasisContext; incomplete: SessionKey[] } {
    const startedAt = opts.startedAt ?? (this.#statements.startedAt.get(keyParams(before)) as string | undefined);
    const rows =
      startedAt === undefined
        ? []
        : (this.#statements.playerSessionsBefore.all({ weekendId, startedAt, teamId: player.teamId, raceNumber: player.raceNumber }) as SessionDbRow[]);
    const sessions: StoredSession[] = [];
    const incomplete: SessionKey[] = [];
    for (const dbRow of rows) {
      const key = keyOf(dbRow);
      if (isStale({ complete: dbRow.complete === 1, rulesVersion: dbRow.rules_version }, this.#rulesVersion)) {
        this.#log.warn({ sessionUid: key.sessionUid, weekendId: key.weekendId, playerCar: key.playerCar }, 'stored session stale, left out of the weekend context');
        incomplete.push(key);
        continue;
      }
      sessions.push(this.#storedSession(key));
    }
    return { context: { basis: basisOf(sessions), player: { teamId: player.teamId, raceNumber: player.raceNumber }, sessions }, incomplete };
  }

  /**
   * What the session's final basis is computed from (C62, C62c): the basis it started on (`startBasis`, from its basis
   * sidecar; `null` without one) and its projection's `basisChosen` decisions in order (C28: a decision a flashback
   * voided is not among them, C27a).
   */
  finalBasisInputs(key: SessionKey): { startBasis: SessionBasis | null; decisions: DecisionRecord[] } {
    const row = this.#row(key);
    if (row === undefined) return { startBasis: null, decisions: [] };
    // The caller makes the session current first, as for `contextOf`; a stale one is read as stored (C61).
    if (isStale(row, this.#rulesVersion)) {
      this.#log.warn({ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar }, 'stored session stale, its final basis read as stored');
    }
    const decisions = this.#projectionOfStored(key).decisions.filter((d) => d.kind === 'basisChosen') as DecisionRecord[];
    return { startBasis: row.startBasis, decisions };
  }

  #canRebuild(row: StoredSessionRow): boolean {
    return this.#rebuild !== undefined && row.pwrecPath !== null && existsSync(row.pwrecPath);
  }

  #warnUnservable(row: StoredSessionRow, why: string): void {
    this.#unservable.add(keyText(row));
    this.#log.warn(
      { sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar, pwrecPath: row.pwrecPath, rulesVersion: row.rulesVersion, complete: row.complete },
      `stored session stale, ${why}`,
    );
  }

  #projectionOfStored(key: SessionKey): Projection {
    return projectionOfLog(logOfRows(this.#statements.facts.all(keyParams(key)) as StoredFact[]));
  }

  #row(key: SessionKey): StoredSessionRow | undefined {
    const row = this.#statements.session.get(keyParams(key)) as SessionDbRow | undefined;
    return row && this.#toSession(row);
  }

  #carsOf(key: SessionKey): SessionRow['cars'] {
    const rows = this.#statements.cars.all(keyParams(key)) as CarDbRow[];
    return rows.map((c) => ({
      carId: c.car_id as CarId,
      carKey: { teamId: c.team_id, raceNumber: c.race_number },
      driver: c.name === null ? unknown('notReceived') : known(c.name, 0),
      driverId: c.driver_id,
    }));
  }

  #toSession(row: SessionDbRow): StoredSessionRow {
    return {
      sessionUid: row.session_uid as SessionUid,
      weekendId: row.weekend_id,
      seasonId: row.season_id,
      playerCar: row.player_car as CarId,
      teammateCar: row.teammate_car === null ? null : (row.teammate_car as CarId),
      trackId: row.track_id,
      startedAt: row.started_at,
      pwrecPath: row.pwrec_path,
      settings: JSON.parse(row.settings) as SessionRow['settings'],
      cars: this.#carsOf(keyOf(row)),
      rulesVersion: row.rules_version,
      complete: row.complete === 1,
      kind: row.kind as StoredSessionKind,
      startBasis: row.start_basis === null ? null : (JSON.parse(row.start_basis) as SessionBasis),
    };
  }
}

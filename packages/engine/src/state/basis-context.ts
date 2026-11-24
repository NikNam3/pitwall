import type { SessionBasis } from '@pitwall/domain/basis';
import type { CarId, CarKey, SessionUid } from '@pitwall/domain/ids';
import type { Known } from '@pitwall/domain/known';
import type { Association } from '@pitwall/domain/profile-refs';
import type { Projection } from '../log/types.ts';

/** A stored session of the basis, as `view.basis` carries it (C39, C62). */
export type StoredSession = {
  sessionUid: SessionUid;
  /** The session's weekend id (C60's key): a basis may name sessions of several weekends. */
  weekendId: string;
  /** The feed's player car in that session (C60's key). */
  playerCar: CarId;
  /** Team and race number per slot, as the session's Participants last named them (C62). */
  cars: ReadonlyArray<{ carId: CarId; carKey: CarKey }>;
  /** The session's projection; every span in it is closed (C28, C34). */
  projection: Projection;
  /**
   * Its recorded final association (C62c) as the basis sidecar holds it; without one, the association from its slots
   * alone (track's, each slot's team's, each compound's, each AI driver's profile; human frames none; contract change 8).
   */
  association: Association;
  /** Its start time as stored (ISO). */
  startedAt: string;
  /**
   * Its session settings as stored (C62; contract change 8, review B2): exactly AI difficulty, equal car performance and
   * race laps. No race-length setting: a run takes this round's from the live state (R72), learning from M12's slice.
   */
  settings: { aiDifficulty: Known<number>; equalCars: Known<boolean>; totalLaps: Known<number> };
};

/**
 * The basis of the session (C62): the stored sessions it builds on, as read-only input the bridge loads from storage.
 * The weekend phase of a stored session is its projection's `weekend-phase` span; no text copy of it exists (C13, C32).
 */
export type BasisContext = {
  /** The basis the sessions were loaded for: the session-start basis, or the one a `basisChosen` decision names. */
  basis: SessionBasis;
  /** The player car's team and race number in this session (C62). */
  player: CarKey;
  /** The basis's sessions of the player's seat, oldest first: those whose player car had `player`'s key (C62); a session not stored is missing. */
  sessions: StoredSession[];
};

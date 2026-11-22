// The stored sessions the held-out check reads (race model Plan 1 Task M11; C28, C61, C62, C62a, C62c): one feed per
// session uid + weekend id (the feed with the most laps, M3's `feedOf`), each session's round (M3's `rounds`, over
// every stored session, complete or not, so a round whose race is not stored complete is open), and each session's
// association until M6 (AI frames → `driver:ai:<driverId>`, human frames → unassigned). Stub of the test phase.
import type { Association, CarId, SessionBasis, SessionKind, SessionRef } from '@pitwall/domain';

/** One stored row (one feed of one session): its player car, its laps (for the feed choice), its kind, track, completeness and final basis. */
export type StoredCheckRow = {
  ref: SessionRef;
  playerCar: CarId;
  laps: number;
  kind: SessionKind | 'none';
  trackId: number;
  complete: boolean;
  basis: SessionBasis;
};

/** A complete stored session the check reads: the feed it is read from, its track, its round's id and whether that round is open. */
export type CheckSessionPlan = { ref: SessionRef; feedCar: CarId; trackId: number; round: string; open: boolean };

/**
 * The sessions the check reads: every complete stored session once (two feeds count once), on `track` when given,
 * each with its round (rounds over every row, an incomplete race's included) and whether that round is open.
 */
export function checkSessions(rows: readonly StoredCheckRow[], o: { track?: number } = {}): CheckSessionPlan[] {
  void rows;
  void o;
  throw new Error('not implemented');
}

/** A session's slots as storage records them: each slot's team and the game's driver id (`null` when not recorded). */
export type StoredSlots = { trackId: number; cars: readonly { teamId: number; driverId: number | null }[]; compounds: readonly number[] };

/** The association the check reads a session with until M6: track, each slot's team, each compound, each slot's AI driver; human frames unassigned (C62c). */
export function associationOf(slots: StoredSlots): Association {
  void slots;
  throw new Error('not implemented');
}

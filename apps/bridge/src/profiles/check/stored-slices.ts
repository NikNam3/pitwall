// The stored sessions the held-out check reads (race model Plan 1 Task M11, Plan 2 Task M12; C28, C61, C62, C62a): one
// feed per session uid + weekend id (the feed with the most laps, M3's `feedOf`) and each session's round (M3's
// `rounds`, over every stored session, complete or not, so a round whose race is not stored complete is open). The
// stored rows are read as slices only by `readStoredSlices` (`../slices.ts`); this module plans which feed and round.
import { feedOf, rounds } from '@pitwall/analysis';
import type { CarId, Known, SessionBasis, SessionKind, SessionRef, TrackData } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { StoredSessionRow } from '../../storage/db.ts';
import type { WeekendRepository } from '../../storage/weekend-repository.ts';

/** One stored row (one feed of one session): its player car, its laps (for the feed choice), its kind, track, completeness and final basis. */
export type StoredCheckRow = {
  ref: SessionRef;
  playerCar: CarId;
  laps: number;
  kind: SessionKind | 'none';
  trackId: number;
  complete: boolean;
  /** `false`: a row not read (incomplete, or not served): it counts for the rounds only, never as a slice. */
  read?: boolean;
  basis: SessionBasis;
};

/** A complete stored session the check reads: the feed it is read from, its track, its round's id and whether that round is open. */
export type CheckSessionPlan = { ref: SessionRef; feedCar: CarId; trackId: number; round: string; open: boolean };

const refKey = (r: SessionRef): string => `${r.sessionUid}/${r.weekendId}`;

/**
 * The sessions the check reads: every complete stored session once (two feeds count once), on `track` when given,
 * each with its round (rounds over every row, an incomplete race's included) and whether that round is open.
 */
export function checkSessions(rows: readonly StoredCheckRow[], o: { track?: number } = {}): CheckSessionPlan[] {
  // A round's id: its first member by session uid + weekend id, so it does not depend on the rows' order.
  const roundOf = new Map<string, { id: string; open: boolean }>();
  for (const round of rounds(rows.map((r) => ({ ref: r.ref, kind: r.kind, complete: r.complete, basis: r.basis })))) {
    const id = round.members.map(refKey).sort()[0] ?? '';
    for (const member of round.members) roundOf.set(refKey(member), { id: `round:${id}`, open: round.open });
  }
  const feeds = new Map<string, StoredCheckRow[]>();
  for (const row of rows) {
    if (!row.complete || row.read === false || (o.track !== undefined && row.trackId !== o.track)) continue;
    const key = refKey(row.ref);
    feeds.set(key, [...(feeds.get(key) ?? []), row]);
  }
  return [...feeds.entries()].map(([key, feedRows]): CheckSessionPlan => {
    const first = feedRows[0] as StoredCheckRow;
    const round = roundOf.get(key) ?? { id: `round:${key}`, open: false };
    return { ref: { sessionUid: first.ref.sessionUid, weekendId: first.ref.weekendId }, feedCar: feedOf(feedRows), trackId: first.trackId, round: round.id, open: round.open };
  });
}

/** A session's slots as storage records them, by car id: each slot's team and the game's driver id (`null` when not recorded); a slot storage holds no row for is `null`. */
export type StoredSlots = { trackId: number; cars: readonly ({ teamId: number; driverId: number | null } | null)[]; compounds: readonly number[] };

/** What the check reads of the weekend repository: rows, projections (of current sessions only, C61) and final-basis inputs. */
export type CheckRepository = Pick<WeekendRepository, 'sessionsOf' | 'sessionOf' | 'projectionOf' | 'finalBasisInputs' | 'seatSessionsBefore'>;

/** `excludingRepo`'s result: the repository without the listed sessions, how many listed ones are stored, and the listed ones that are not. */
export type ExcludingRepo = { repo: CheckRepository; excluded: number; missing: SessionRef[] };

/**
 * `repo` with every `listed` session (by session uid + weekend id, every feed) left out, as if not stored: no row, no
 * projection, never an earlier session of a seat (so no round or basis member, no rebuild). `excluded` counts the
 * listed sessions stored (any track); `missing` the listed ones not stored, in the list's order, each once.
 */
export function excludingRepo(repo: CheckRepository, listed: readonly SessionRef[]): ExcludingRepo {
  const keys = new Set(listed.map(refKey));
  const unique = [...new Map(listed.map((r) => [refKey(r), r])).values()];
  const isStored = (r: SessionRef): boolean => repo.sessionsOf(r.weekendId).some((row) => row.sessionUid === r.sessionUid);
  const kept = (r: SessionRef): boolean => !keys.has(refKey(r));
  return {
    repo: {
      sessionsOf: (weekendId) => repo.sessionsOf(weekendId).filter(kept),
      sessionOf: (key) => (kept(key) ? repo.sessionOf(key) : undefined),
      projectionOf: async (key) => (kept(key) ? repo.projectionOf(key) : undefined),
      finalBasisInputs: (key) => repo.finalBasisInputs(key),
      seatSessionsBefore: (weekendId, player, startedAt) => repo.seatSessionsBefore(weekendId, player, startedAt).filter(kept),
    },
    excluded: unique.filter(isStored).length,
    missing: unique.filter((r) => !isStored(r)),
  };
}

/** The line a listed session not stored gets (`--exclude`). */
export const notStoredLine = (r: SessionRef): string => `pitwall: --exclude lists ${refKey(r)}: not stored`;

export type ReadCheckOptions = {
  repo: CheckRepository;
  /** Every stored weekend id. */
  weekendIds: readonly string[];
  /** The track file a stored session ran with (C62b). */
  track: (row: StoredSessionRow) => Known<DeepReadonly<TrackData>>;
  /** Only the sessions on this track (the rounds still over every stored session). */
  trackId?: number;
  /** Where a session not read (stale, its recording missing, not complete) is reported. */
  warn?: (text: string) => void;
};

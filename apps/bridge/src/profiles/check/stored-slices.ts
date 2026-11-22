// The stored sessions the held-out check reads (race model Plan 1 Task M11; C28, C61, C62, C62a, C62c): one feed per
// session uid + weekend id (the feed with the most laps, M3's `feedOf`), each session's round (M3's `rounds`, over
// every stored session, complete or not, so a round whose race is not stored complete is open), and each session's
// association until M6 (AI frames → `driver:ai:<driverId>`, human frames → unassigned). `readCheckSessions` reads them
// through the weekend repository as projections (C28), each complete session made current first (C61); it writes
// nothing of its own (C47).
import { finalBasis, feedOf, rounds, sliceOf, type EarlierSession } from '@pitwall/analysis';
import {
  actualCompoundFromCode,
  ActualCompound,
  currentLaps,
  known,
  unknown,
  type Association,
  type CarId,
  type Known,
  type SessionBasis,
  type SessionKind,
  type SessionRef,
  type TrackData,
} from '@pitwall/domain';
import type { DeepReadonly, Projection, SessionSlice } from '@pitwall/engine/readers';
import type { SessionKey, StoredSessionRow } from '../../storage/db.ts';
import type { WeekendRepository } from '../../storage/weekend-repository.ts';
import type { HeldOutSession } from './held-out.ts';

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
    if (!row.complete || (o.track !== undefined && row.trackId !== o.track)) continue;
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

/** The association the check reads a session with until M6: track, each slot's team, each compound, each slot's AI driver; human frames unassigned (C62c). */
export function associationOf(slots: StoredSlots): Association {
  return {
    track: `track:${slots.trackId}`,
    car: slots.cars.map((c) => (c === null ? null : `car:${c.teamId}`)),
    tyre: Object.fromEntries(slots.compounds.map((c) => [c, `tyre:${c}`])),
    aiDriver: slots.cars.map((c) => (c === null || c.driverId === null ? null : `driver:ai:${c.driverId}`)),
    humanDriver: slots.cars.map(() => null),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading the stored sessions

/** The game's code of each actual compound (`actualCompoundFromCode` inverted). */
const CODE_OF: ReadonlyMap<ActualCompound, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([compound]) => compound !== ActualCompound.unknown),
);

/** The game codes of every actual compound the session's laps and stints ran, in code order. */
function compoundsOf(projection: Projection): number[] {
  const codes = new Set<number>();
  for (const record of [...projection.stints, ...projection.laps]) {
    const code = CODE_OF.get(record.actualCompound);
    if (code !== undefined) codes.add(code);
  }
  return [...codes].sort((a, b) => a - b);
}

/** What the check reads of the weekend repository: rows, projections (rebuilt first when stale, C61) and final-basis inputs. */
export type CheckRepository = Pick<WeekendRepository, 'sessionsOf' | 'sessionOf' | 'projectionOf' | 'finalBasisInputs' | 'seatSessionsBefore'>;

export type ReadCheckOptions = {
  repo: CheckRepository;
  /** Every stored weekend id. */
  weekendIds: readonly string[];
  /** The track file a stored session ran with (C62b). */
  track: (row: StoredSessionRow) => Known<DeepReadonly<TrackData>>;
  /** Only the sessions on this track (the rounds still over every stored session). */
  trackId?: number;
  /** Where a session not served (its recording missing, its rebuild failed) is reported. */
  warn?: (text: string) => void;
};

const keyOf = (row: StoredSessionRow): SessionKey => ({ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar });

/** The own weekend's earlier sessions of the row's seat (C62), for a final basis without a basis sidecar. */
function earlierOf(repo: CheckRepository, row: StoredSessionRow): EarlierSession[] {
  const player = row.cars.find((c) => c.carId === row.playerCar)?.carKey;
  if (player === undefined) return [];
  return repo.seatSessionsBefore(row.weekendId, player, row.startedAt).map((r) => ({ ref: { sessionUid: r.sessionUid, weekendId: r.weekendId }, kind: r.kind }));
}

/**
 * The stored sessions the check reads, as slices (M3's `sliceOf`) with their rounds. Every complete row is made current
 * first (`projectionOf` rebuilds a stale one, C61) and read as its projection (C28); a row not served is left out with a
 * warning. An incomplete row is never rebuilt (a running bridge may be writing it): it counts only for the rounds, with
 * the basis its row records (its start basis, else its own weekend's earlier sessions).
 */
export async function readCheckSessions(o: ReadCheckOptions): Promise<HeldOutSession[]> {
  const rows: StoredCheckRow[] = [];
  const current = new Map<string, StoredSessionRow>();
  for (const weekendId of o.weekendIds) {
    for (const listed of o.repo.sessionsOf(weekendId)) {
      const ref = { sessionUid: listed.sessionUid, weekendId: listed.weekendId };
      if (!listed.complete) {
        rows.push({ ref, playerCar: listed.playerCar, laps: 0, kind: listed.kind, trackId: listed.trackId, complete: false, basis: finalBasis(listed.startBasis, [], earlierOf(o.repo, listed), listed.kind) });
        continue;
      }
      const projection = await o.repo.projectionOf(keyOf(listed));
      // The row as the rebuild left it: a migrated session's start basis is filled only then.
      const row = projection === undefined ? undefined : o.repo.sessionOf(keyOf(listed));
      if (projection === undefined || row === undefined) {
        o.warn?.(`stored session ${refKey(ref)} (feed ${listed.playerCar}) is not served: left out`);
        continue;
      }
      const { startBasis, decisions } = o.repo.finalBasisInputs(keyOf(row));
      rows.push({
        ref,
        playerCar: row.playerCar,
        laps: currentLaps(projection.laps).length,
        kind: row.kind,
        trackId: row.trackId,
        complete: true,
        basis: finalBasis(startBasis, decisions, earlierOf(o.repo, row), row.kind),
      });
      current.set(`${refKey(ref)}/${row.playerCar}`, row);
    }
  }

  const out: HeldOutSession[] = [];
  for (const plan of checkSessions(rows, o.trackId === undefined ? {} : { track: o.trackId })) {
    const row = current.get(`${refKey(plan.ref)}/${plan.feedCar}`) as StoredSessionRow;
    const projection = await o.repo.projectionOf(keyOf(row));
    if (projection === undefined) continue;
    out.push({ ref: plan.ref, slice: sliceFor(row, projection, o.track(row)), round: plan.round, open: plan.open });
  }
  return out;
}

/** A setting of the row as a known number, or `notReceived`. */
const numberSetting = (row: StoredSessionRow, name: string): Known<number> => {
  const v = row.settings[name];
  return typeof v === 'number' ? known(v, 0) : unknown('notReceived');
};

/** One stored session as an estimator reads it (M3's `sliceOf`), with the association until M6. */
function sliceFor(row: StoredSessionRow, projection: Projection, track: Known<DeepReadonly<TrackData>>): DeepReadonly<SessionSlice> {
  const slots = row.cars.length === 0 ? 0 : Math.max(...row.cars.map((c) => c.carId)) + 1;
  const cars = Array.from({ length: slots }, (_, slot) => {
    const c = row.cars.find((x) => x.carId === slot);
    return c === undefined ? null : { teamId: c.carKey.teamId, driverId: c.driverId };
  });
  const equal = row.settings['equalCarPerformance'];
  return sliceOf({
    ref: { sessionUid: row.sessionUid, weekendId: row.weekendId },
    feedCar: row.playerCar,
    kind: row.kind,
    startedAt: row.startedAt,
    projection,
    settings: {
      aiDifficulty: numberSetting(row, 'aiDifficulty'),
      equalCars: typeof equal === 'boolean' ? known(equal, 0) : unknown('notReceived'),
      totalLaps: numberSetting(row, 'totalLaps'),
    },
    track,
    association: associationOf({ trackId: row.trackId, cars, compounds: compoundsOf(projection) }),
  }) as DeepReadonly<SessionSlice>;
}

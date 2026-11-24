// The association uiActions (C62c, C73, C76; race model Plan 2 Task M6), as the profile store hands them on once valid:
// `profiles.association.set` commits an `association` decision on every feed of the feed's session (`SessionFeeds`);
// `profiles.association.correct` writes the stored session's correction file and flags the values learned from that
// session stale (math §9.3). A track role names one profile: `null` is rejected here, never in the decoder (review H2).
import type { ProfileAction } from '@pitwall/contracts';
import type { CarId, CarKey, FeedId, SessionRef, SessionUid } from '@pitwall/domain';
import { readCorrection, writeCorrection, type AssociationCorrection } from './corrections.ts';
import { roleKey, type SessionFeeds } from './session-feeds.ts';

export type AssociationAction = Extract<ProfileAction, { kind: 'profiles.association.set' | 'profiles.association.correct' }>;

export type AssociationRoutingDeps = {
  feeds: SessionFeeds;
  /** The session feed `feed` runs now; `undefined` without one. */
  sessionOf: (feed: FeedId) => SessionUid | undefined;
  /** Where the correction files live (`PITWALL_DATA_DIR`). */
  dataDir: string;
  /** A stored session's seat (team + race number) of car slot `car`, as storage records it; `null` when not recorded. */
  seatOf: (ref: SessionRef, car: CarId) => CarKey | null;
  /** Now, as an ISO time: when a correction was made. */
  now: () => string;
  /** Flags every learned value resting on session `ref` stale (`ProfileStore.markStaleFrom`); how many. */
  markStale: (ref: SessionRef) => number;
  /** Whether storage holds session `ref` (C60): only a stored session is corrected (C62c). */
  stored: (ref: SessionRef) => boolean;
  /** Whether a feed runs session `ref` now: a running session is not corrected yet (C62c: "after session"). */
  running: (ref: SessionRef) => boolean;
};

type Answer = { ok: true } | { ok: false; reason: string };

const OK = { ok: true } as const;

export class AssociationRouting {
  readonly #deps: AssociationRoutingDeps;

  constructor(deps: AssociationRoutingDeps) {
    this.#deps = deps;
  }

  apply(action: AssociationAction): Answer {
    if (action.role.kind === 'track' && action.profile === null) return { ok: false, reason: 'a track role names one profile' };
    return action.kind === 'profiles.association.set' ? this.#set(action) : this.#correct(action);
  }

  /** An `association` decision on every feed of the feed's session (C76). */
  #set(action: Extract<AssociationAction, { kind: 'profiles.association.set' }>): Answer {
    const session = this.#deps.sessionOf(action.feedId);
    if (session === undefined) return { ok: false, reason: 'this feed runs no session' };
    this.#deps.feeds.commit(session, { kind: 'association', role: action.role, profile: action.profile });
    return OK;
  }

  /** The stored session's correction file, the role's entry replaced; the values learned from the session flagged stale. */
  #correct(action: Extract<AssociationAction, { kind: 'profiles.association.correct' }>): Answer {
    const { dataDir, seatOf, now, markStale, stored, running } = this.#deps;
    const ref: SessionRef = { sessionUid: action.session.sessionUid, weekendId: action.session.weekendId };
    // C62c: corrected only after the session, so only a stored session no feed runs (C73: a rejection, never stored)
    if (running(ref)) return { ok: false, reason: 'the session still runs: correct it after the session' };
    if (!stored(ref)) return { ok: false, reason: 'the session is not stored' };
    const seat = action.role.kind === 'humanDriver' ? seatOf(ref, action.role.car) : null;
    const key = roleKey(action.role);
    const before = readCorrection(dataDir, ref)?.roles ?? [];
    const correction: AssociationCorrection = {
      session: ref,
      roles: [...before.filter((r) => roleKey(r.role) !== key), { role: action.role, profile: action.profile, seat, committedAt: now() }],
    };
    writeCorrection(dataDir, correction);
    markStale(ref);
    return OK;
  }
}

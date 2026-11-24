// The association uiActions (C62c, C73, C76; race model Plan 2 Task M6), as the profile store hands them on once valid:
// `profiles.association.set` commits an `association` decision on every feed of the feed's session (`SessionFeeds`);
// `profiles.association.correct` writes the stored session's correction file and flags the values learned from that
// session stale (math §9.3). A track role names one profile: `null` is rejected here, never in the decoder (review H2).
import type { ProfileAction } from '@pitwall/contracts';
import type { CarId, CarKey, FeedId, SessionRef, SessionUid } from '@pitwall/domain';
import type { SessionFeeds } from './session-feeds.ts';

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
};

export class AssociationRouting {
  readonly #deps: AssociationRoutingDeps;

  constructor(deps: AssociationRoutingDeps) {
    this.#deps = deps;
  }

  apply(_action: AssociationAction): { ok: true } | { ok: false; reason: string } {
    void this.#deps;
    throw new Error('M6');
  }
}

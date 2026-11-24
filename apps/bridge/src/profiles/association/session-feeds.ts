// C76's session scope (review I9; race model Plan 2 Task M6): `TeamFeeds` routes team-scoped decisions only. Every feed
// of a session (same session uid) gets a session-scoped decision; a feed joining later is handed the newest per key (per
// role: association; the run snapshot) when it joins, at its first frame with slots known. M5 reuses it for
// `snapshotChosen`. Bookkeeping, no judgement (C43).
import type { FeedId, GivenDecision, ProfileRole, SessionUid } from '@pitwall/domain';

export type SessionDecision = Extract<GivenDecision, { kind: 'association' | 'snapshotChosen' }>;

type Member = { session: SessionUid; commit: (d: SessionDecision) => void };

/** The key a decision replaces the newest of: per role for an association, one for the run snapshot. */
const keyOf = (d: SessionDecision): string => (d.kind === 'snapshotChosen' ? 'snapshot' : roleKey(d.role));

/** One key per profile role (C62c): the track, a compound's, a car slot's car, AI-driven or human-driven frames. */
export function roleKey(role: ProfileRole): string {
  switch (role.kind) {
    case 'track':
      return 'track';
    case 'tyre':
      return `tyre:${role.compound}`;
    default:
      return `${role.kind}:${role.car}`;
  }
}

export class SessionFeeds {
  /** Each feed's membership: the session it runs now. */
  readonly #members = new Map<FeedId, Member>();
  /** Per session, the newest decision per key, in the order they were committed. */
  readonly #newest = new Map<SessionUid, Map<string, SessionDecision>>();

  /**
   * Feed `feed` runs session `session` with its slots known: `commit` takes every decision of the session from now on,
   * and at once the newest per key committed before. Joining leaves the session the feed ran before. Returns the leave.
   */
  join(feed: FeedId, session: SessionUid, commit: (d: SessionDecision) => void): () => void {
    const member: Member = { session, commit };
    this.#members.set(feed, member);
    for (const d of this.#newest.get(session)?.values() ?? []) commit(d);
    return () => {
      if (this.#members.get(feed) === member) this.#members.delete(feed);
    };
  }

  /** `d` to every feed of `session` joined now, kept as the newest of its key for a feed that joins later. */
  commit(session: SessionUid, d: SessionDecision): void {
    let newest = this.#newest.get(session);
    if (newest === undefined) {
      newest = new Map();
      this.#newest.set(session, newest);
    }
    const key = keyOf(d);
    newest.delete(key);
    newest.set(key, d);
    for (const member of [...this.#members.values()]) if (member.session === session) member.commit(d);
  }
}

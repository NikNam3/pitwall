// C76's session scope (review I9; race model Plan 2 Task M6): `TeamFeeds` routes team-scoped decisions only. Every feed
// of a session (same session uid) gets a session-scoped decision; a feed joining later is handed the newest per key (per
// role: association; the run snapshot) when it joins, at its first frame with slots known. M5 reuses it for
// `snapshotChosen`. Bookkeeping, no judgement (C43).
import type { FeedId, GivenDecision, SessionUid } from '@pitwall/domain';

export type SessionDecision = Extract<GivenDecision, { kind: 'association' | 'snapshotChosen' }>;

export class SessionFeeds {
  /**
   * Feed `feed` runs session `session` with its slots known: `commit` takes every decision of the session from now on,
   * and at once the newest per key committed before. Returns the leave.
   */
  join(_feed: FeedId, _session: SessionUid, _commit: (d: SessionDecision) => void): () => void {
    throw new Error('M6');
  }

  /** `d` to every feed of `session` joined now, kept as the newest of its key for a feed that joins later. */
  commit(_session: SessionUid, _d: SessionDecision): void {
    throw new Error('M6');
  }
}

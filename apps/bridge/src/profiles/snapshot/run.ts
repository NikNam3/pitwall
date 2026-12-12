// One feed's run snapshot for one session (C38, C59, C62a as changed by contract changes 5 and 7, C76; race model Plan 2
// Task M5; review C1, C10, G3, I4). The feed pipeline holds one per running session; the session processor asks it once,
// at the first frame whose slots are known, for the snapshots the scheduler gets from then on (`atSlots`).
//
// - Live (`live`): `ensureFor` (track, teams, AI driver ids only, compounds), `ratingsFor(gameVersion)` (an unknown
//   version: the newest, said so), the start snapshot of `resolvedAll()` with the start association, reading no stored
//   session; a later feed of the session starts on the session's start snapshot (its book). The sidecar is written with
//   `startAt` the record index of the record being processed (the next one the session keeps). A store notification marks
//   the run; at the feed's next frame the store is resolved again and, only when the fingerprint (stale flags normalised
//   out) differs from the session's newest snapshot, a snapshot is added and `snapshotChosen` committed on every feed of
//   the session (`SessionFeeds`, C76), once.
// - A continued recording (C59): its sidecar's `start` and `startAt` are kept; no start snapshot is built or written.
// - A replay, reprocess or rebuild (`recorded`): the sidecar's snapshots (handed over at their `startAt`), else the
//   declared defaults from the slots known, built in memory; nothing is written and the store is never touched.
import type { Association, EntryKey, FeedId, ProfileId, ProfileValue, RunSnapshot, RunSnapshots, SessionUid } from '@pitwall/domain';
import type { Logger } from '../../log.ts';
import type { SessionProfiles } from '../store.ts';
import { buildSnapshot, declaredSnapshot, fingerprintOf, openSessionBook, sessionBook, snapshotSidecarPath, type LiveSnapshot, type RecordedSnapshot, type SessionBook } from './index.ts';

/** What the run reads of the session at its first frame with slots known. */
export type SlotsKnown = {
  /** The session's start association (C62c): the track's, each slot's team's, each compound's, each AI driver's profile, the namings' persons. */
  association: Association;
  /** What `ensureFor` makes sure exists: the track, the teams, the AI driver ids only, the compounds (M4 review note 2). */
  profiles: SessionProfiles;
  /** The record index the start snapshot enters at: the record being processed, the next the session keeps (C76). */
  recordIndex: number;
  /** The session's game version (`<major>.<minor>`), `null` while none was seen. */
  gameVersion: string | null;
};

export type SnapshotRunOptions = {
  feedId: FeedId;
  sessionUid: SessionUid;
  log: Logger;
  /** Live: the store, the ratings files and the session scope; unset in a replay. */
  live?: LiveSnapshot;
  /** A replay: the recording's decoded snapshots (`null`: none, declared defaults) and what builds the declared ones. */
  recorded?: { snapshots: RunSnapshots | null; decode: RecordedSnapshot };
  /** A continued recording's sidecar (C59): its start and `startAt` are kept. */
  continued?: RunSnapshots;
  /** Where a live run writes its sidecar; unset: nowhere. */
  file?: string;
  writeSidecar: (path: string, value: unknown) => void;
};

type Values = Record<ProfileId, Record<EntryKey, ProfileValue>>;

/**
 * Every snapshot of `snapshots` starting with `start` (`RecordedSnapshot.association`, `pitwall score`'s hook), under
 * its own fingerprint (the recorded decisions name it); a profile `start` names that a snapshot lacks takes its declared
 * defaults (M5's no-sidecar rule).
 */
function startingWith(snapshots: RunSnapshots, start: Association, decode: RecordedSnapshot): RunSnapshots {
  const declared = declaredSnapshot(start, decode.entries, decode.declared).values;
  const out: Record<string, RunSnapshot> = {};
  for (const [fp, snapshot] of Object.entries(snapshots.snapshots)) {
    const values: Values = { ...snapshot.values };
    for (const [id, byKey] of Object.entries(declared)) values[id] ??= byKey;
    out[fp] = { fingerprint: snapshot.fingerprint, start: structuredClone(start), values };
  }
  return { ...snapshots, snapshots: out };
}

export class SnapshotRun {
  readonly #o: SnapshotRunOptions;
  /** The snapshots as the run holds them (and a live sidecar, once written); `null` before the slots are known. */
  #snapshots: RunSnapshots | null = null;
  /** Snapshots a `snapshotChosen` named before the start entered (a late feed), merged in then. */
  readonly #early = new Map<string, RunSnapshot>();
  #book: SessionBook | undefined;
  #dirty = false;
  #unsubscribe: (() => void) | undefined;

  constructor(o: SnapshotRunOptions) {
    this.#o = o;
  }

  /** The snapshots a replay hands over before its first frame: a sidecar without `startAt` enters with the slots known. */
  get recordedWithoutStartAt(): RunSnapshots | null {
    const recorded = this.#o.recorded?.snapshots ?? null;
    return recorded !== null && recorded.startAt === null ? recorded : null;
  }

  /**
   * The first frame whose slots are known (see the header): `placed` the snapshots handed over so far (a replay's at its
   * `startAt`). Returns the run's snapshots from this frame on.
   */
  atSlots(known: SlotsKnown, placed: RunSnapshots | null): RunSnapshots | null {
    const { recorded, continued, live } = this.#o;
    if (recorded !== undefined) {
      const snapshots = placed ?? recorded.snapshots ?? this.#declared(known.association, recorded.decode);
      const hook = recorded.decode.association;
      this.#snapshots = hook === undefined ? snapshots : startingWith(snapshots, hook(known.association), recorded.decode);
      return this.#snapshots;
    }
    if (live === undefined) return null;
    const start = continued?.snapshots[continued.start];
    if (continued !== undefined && start !== undefined) {
      // the first run's snapshots, in the order it added them: the newest last (C59)
      const snapshots = Object.values(continued.snapshots);
      this.#snapshots = { ...continued, snapshots: { ...continued.snapshots } };
      this.#book = openSessionBook(live.feeds, this.#o.sessionUid, start, { snapshots, newest: snapshots.at(-1)?.fingerprint ?? start.fingerprint });
    } else {
      this.#ratings(live, known.gameVersion);
      live.store.ensureFor(known.profiles);
      this.#book = sessionBook(live.feeds, this.#o.sessionUid) ?? openSessionBook(live.feeds, this.#o.sessionUid, buildSnapshot(live.store.resolvedAll(), known.association));
      const start = this.#book.start;
      this.#snapshots = { start: start.fingerprint, startAt: known.recordIndex, snapshots: { [start.fingerprint]: start } };
    }
    for (const [fp, snapshot] of this.#early) this.#snapshots.snapshots[fp] ??= snapshot;
    this.#early.clear();
    this.#unsubscribe = live.store.onChange(() => {
      this.#dirty = true;
    });
    this.#write();
    return this.#snapshots;
  }

  /**
   * Before each frame of a live run: after a store notification, the store resolved again; a fingerprint other than the
   * session's newest snapshot's makes a snapshot, committed as `snapshotChosen` on every feed of the session (C76).
   */
  beforeFrame(): void {
    const live = this.#o.live;
    const book = this.#book;
    if (!this.#dirty || live === undefined || book === undefined) return;
    this.#dirty = false;
    const values: Values = live.store.resolvedAll();
    const fingerprint = fingerprintOf(values, book.start.start);
    if (fingerprint === book.newest) return;
    if (!book.snapshots.has(fingerprint)) book.snapshots.set(fingerprint, buildSnapshot(values, book.start.start));
    book.newest = fingerprint;
    live.feeds.commit(this.#o.sessionUid, { kind: 'snapshotChosen', snapshot: fingerprint });
  }

  /**
   * The association in force now names `ids` (a compound first seen after the start, C62c): when the snapshot in force
   * (`inForce`; `null`: the start one) holds no values of one of them, the store is resolved again and, when its
   * fingerprint differs from `inForce`, that snapshot is committed as `snapshotChosen` on every feed of the session (C62a,
   * C76), so the decision naming it and the values come with the same frame. Live only.
   */
  namedLate(ids: readonly ProfileId[], inForce: string | null): void {
    const live = this.#o.live;
    const book = this.#book;
    const fingerprint = inForce ?? this.#snapshots?.start;
    if (live === undefined || book === undefined || fingerprint === undefined) return;
    const held = this.#snapshots?.snapshots[fingerprint] ?? book.snapshots.get(fingerprint);
    if (held !== undefined && ids.every((id) => Object.hasOwn(held.values, id))) return;
    const values: Values = live.store.resolvedAll();
    const resolved = fingerprintOf(values, book.start.start);
    if (resolved === fingerprint) return;
    if (!book.snapshots.has(resolved)) book.snapshots.set(resolved, buildSnapshot(values, book.start.start));
    book.newest = resolved;
    live.feeds.commit(this.#o.sessionUid, { kind: 'snapshotChosen', snapshot: resolved });
  }

  /**
   * A `snapshotChosen` of the session reached this feed (C76): the snapshot it names joins the run's snapshots and the
   * sidecar, so the recording replays alone (C59). Returns the run's snapshots (`null` before the slots are known).
   */
  chosen(fingerprint: string): RunSnapshots | null {
    const feeds = this.#o.live?.feeds;
    const snapshot = this.#book?.snapshots.get(fingerprint) ?? (feeds === undefined ? undefined : sessionBook(feeds, this.#o.sessionUid)?.snapshots.get(fingerprint));
    if (snapshot === undefined) {
      this.#o.log.warn({ feedId: this.#o.feedId, snapshot: fingerprint }, 'a snapshotChosen names no snapshot of the session');
      return this.#snapshots;
    }
    if (this.#snapshots === null) {
      this.#early.set(fingerprint, snapshot);
      return null;
    }
    if (Object.hasOwn(this.#snapshots.snapshots, fingerprint)) return this.#snapshots;
    this.#snapshots = { ...this.#snapshots, snapshots: { ...this.#snapshots.snapshots, [fingerprint]: snapshot } };
    this.#write();
    return this.#snapshots;
  }

  /** The session ended or the feed stopped: no store change reaches the run any more. */
  close(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#dirty = false;
  }

  /** A recording without a snapshot sidecar (C62a): declared defaults, built in memory, never written (C59). */
  #declared(start: Association, decode: RecordedSnapshot): RunSnapshots {
    const snapshot = declaredSnapshot(start, decode.entries, decode.declared);
    return { start: snapshot.fingerprint, startAt: null, snapshots: { [snapshot.fingerprint]: snapshot } };
  }

  /** The ratings file of the session's game version (F5): an unknown version gets the newest, said so. */
  #ratings(live: LiveSnapshot, gameVersion: string | null): void {
    const { file, newest } = live.ratingsFor(gameVersion);
    if (newest) this.#o.log.info({ feedId: this.#o.feedId, gameVersion, ratings: file.version, newest: true }, 'no ratings file of this game version: the newest is used');
  }

  #write(): void {
    const { file } = this.#o;
    if (file === undefined || this.#snapshots === null) return;
    this.#o.writeSidecar(snapshotSidecarPath(file), this.#snapshots);
  }
}

// The run snapshot (C38, C59, C62a as changed by contract changes 5 and 7, C76; race model Plan 2 Task M5; R15; design
// §14). TEST-PHASE STUB: the signatures M5 produces, so its tests typecheck; every function throws until the implement
// phase.
//
// A run snapshot is every profile resolved and frozen as resolved (no widening, R15), with the session's start
// association; its fingerprint is sha256 of the canonical JSON of `{ values, start }` with every value's `stale` flag
// normalised out (a stale flag never makes a new snapshot, review I4). A live session writes its snapshots as the
// sidecar `<recording>.snapshot.json` (`RunSnapshots`, `startAt`: the record index the start snapshot entered at); a
// replay, reprocess or rebuild reads it back and writes nothing beside the recording (C59).
import type { EntryDeclaration, EntryKey, ProfileId, ProfileValue, RatingsFile, RunSnapshot, RunSnapshots, Association } from '@pitwall/domain';
import type { PacketHeader } from '@pitwall/protocol';
import type { Logger } from '../../log.ts';
import type { SessionFeeds } from '../association/session-feeds.ts';
import type { DefaultSources } from '../defaults.ts';
import type { ProfileStore } from '../store.ts';

const notYet = (name: string): never => {
  throw new Error(`profiles/snapshot.${name}: not implemented (M5 test phase)`);
};

/** `<recording>.snapshot.json`: the recording's `RunSnapshots`, `startAt` included. */
export const SNAPSHOT_SIDECAR = '.snapshot.json';

/** Where a recording's snapshot sidecar lives. */
export const snapshotSidecarPath = (recordingPath: string): string => `${recordingPath}${SNAPSHOT_SIDECAR}`;

/** The source a decoded value takes when the snapshot lacks its key: its declared default, marked so (C62a). */
export const NOT_IN_RECORDING = 'not in this recording';

/** Every profile's values as resolved (no widening, R15) and the start association; fingerprint as in the header. */
export function buildSnapshot(values: Record<ProfileId, Record<EntryKey, ProfileValue>>, start: Association): RunSnapshot {
  void [values, start];
  return notYet('buildSnapshot');
}

/**
 * A snapshot as a sidecar holds it, decoded against the entries the code declares (C62a; supervisor ruling on P1FIX):
 * a key a profile of the snapshot holds by `entries` and the snapshot lacks (a `<key>#<rl>` included) takes `declared`,
 * its source `NOT_IN_RECORDING`; a key no entry declares is ignored; a malformed snapshot throws.
 */
export function decodeSnapshot(json: unknown, entries: readonly EntryDeclaration[], declared: (id: ProfileId, key: EntryKey) => ProfileValue): RunSnapshot {
  void [json, entries, declared];
  return notYet('decodeSnapshot');
}

/** `<gameMajorVersion>.<gameMinorVersion>` of a packet header. */
export function gameVersionOf(header: PacketHeader): string {
  void header;
  return notYet('gameVersionOf');
}

/** The recording's snapshot sidecar; `null` without one, or when it fails to read or decode (with a warning). */
export function readSnapshotSidecar(recordingPath: string, log?: Logger): RunSnapshots | null {
  void [recordingPath, log];
  return notYet('readSnapshotSidecar');
}

/** What every `FeedPipeline` builder of a recording passes beside `recordingProfiles` (review I12): its snapshot sidecar, `null` without one. */
export function recordingSnapshot(recordingPath: string, log?: Logger): RunSnapshots | null {
  void [recordingPath, log];
  return notYet('recordingSnapshot');
}

/** Each entry's declared default in a profile (`declaredValue` over `sources`), by profile id and key. */
export function declaredDefaults(sources: DefaultSources, entries: readonly EntryDeclaration[]): (id: ProfileId, key: EntryKey) => ProfileValue {
  void [sources, entries];
  return notYet('declaredDefaults');
}

/**
 * A live run's snapshot inputs (`FeedPipelineOptions.runSnapshot`): the race-model profile store (M4), the ratings file
 * of a game version (F5's `ratingsFor`: an unknown version gets the newest, `newest: true`), the session scope of C76.
 */
export type LiveSnapshot = {
  store: Pick<ProfileStore, 'resolvedAll' | 'ensureFor' | 'onChange' | 'entries'>;
  ratingsFor: (gameVersion: string | null) => { file: RatingsFile; newest: boolean };
  feeds: SessionFeeds;
};

/**
 * A replay's, reprocess's or rebuild's snapshot inputs (`FeedPipelineOptions.recordedSnapshot`): the recording's snapshot
 * sidecar (`recordingSnapshot`; `null` without one) and what decodes it: the declared entries and their declared
 * defaults. A recording without one runs on declared defaults from the record its slots are known, built in memory.
 */
export type RecordedSnapshot = {
  sidecar: RunSnapshots | null;
  entries: readonly EntryDeclaration[];
  declared: (id: ProfileId, key: EntryKey) => ProfileValue;
};

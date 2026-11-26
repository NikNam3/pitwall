// The run snapshot (C38, C59, C62a as changed by contract changes 5 and 7, C76; race model Plan 2 Task M5; R15; design
// §14).
//
// A run snapshot is every profile resolved and frozen as resolved (no widening, R15), with the session's start
// association; its fingerprint is sha256 of the canonical JSON of `{ values, start }` with every value's `stale` flag
// normalised out (a stale flag never makes a new snapshot, review I4). A live session writes its snapshots as the
// sidecar `<recording>.snapshot.json` (`RunSnapshots`, `startAt`: the record index the start snapshot entered at); a
// replay, reprocess or rebuild reads it back and writes nothing beside the recording (C59). A key the code declares for
// a profile and a snapshot lacks decodes to its declared default, marked "not in this recording" (C62a; supervisor ruling
// on P1FIX: a `<key>#<rl>` too); a key no entry declares is ignored (design §14).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalJson } from '@pitwall/contracts';
import type { Association, EntryDeclaration, EntryKey, ProfileId, ProfileValue, RatingsFile, RunSnapshot, RunSnapshots, SessionUid } from '@pitwall/domain';
import type { PacketHeader } from '@pitwall/protocol';
import type { Logger } from '../../log.ts';
import { decodeAssociation } from '../../pipeline/basis-sidecar.ts';
import { readSidecar } from '../../pipeline/decision-sidecars.ts';
import type { SessionFeeds } from '../association/session-feeds.ts';
import { declaredValue, holds, POPULATION_IDS, type DefaultSources } from '../defaults.ts';
import type { ProfileStore } from '../store.ts';

/** `<recording>.snapshot.json`: the recording's `RunSnapshots`, `startAt` included. */
export const SNAPSHOT_SIDECAR = '.snapshot.json';

/** Where a recording's snapshot sidecar lives. */
export const snapshotSidecarPath = (recordingPath: string): string => `${recordingPath}${SNAPSHOT_SIDECAR}`;

/** The source a decoded value takes when the snapshot lacks its key: its declared default, marked so (C62a). */
export const NOT_IN_RECORDING = 'not in this recording';

type Values = Record<ProfileId, Record<EntryKey, ProfileValue>>;

/** The values without their stale flags: what the fingerprint covers (review I4). */
const withoutStale = (values: Values): Record<ProfileId, Record<EntryKey, Omit<ProfileValue, 'stale'>>> =>
  Object.fromEntries(Object.entries(values).map(([id, entries]) => [id, Object.fromEntries(Object.entries(entries).map(([key, { stale: _stale, ...value }]) => [key, value]))]));

/** sha256 (hex) of the canonical JSON of `{ values, start }`, stale flags normalised out. */
export function fingerprintOf(values: Values, start: Association): string {
  return createHash('sha256').update(canonicalJson({ values: withoutStale(values), start })).digest('hex');
}

/** Every profile's values as resolved (no widening, R15) and the start association; fingerprint as in the header. */
export function buildSnapshot(values: Values, start: Association): RunSnapshot {
  return { fingerprint: fingerprintOf(values, start), values: structuredClone(values), start: structuredClone(start) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Decoding

const isRecord = (json: unknown): json is Record<string, unknown> => typeof json === 'object' && json !== null && !Array.isArray(json);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Whether `json` has a profile value's shape (C3: a `Known<number>`, the spreads, the source, the stale flag). */
function isProfileValue(json: unknown): json is ProfileValue {
  if (!isRecord(json)) return false;
  const { value, total, own, df, spreadKind, sensitivities, source, stale } = json;
  const knownOk = isRecord(value) && (value['known'] === true ? isNumber(value['value']) && isNumber(value['at']) : value['known'] === false && typeof value['reason'] === 'string');
  return (
    knownOk && isNumber(total) && isNumber(own) && isNumber(df) && (spreadKind === 'parameter' || spreadKind === 'predictive')
    && isRecord(sensitivities) && Object.values(sensitivities).every(isNumber)
    && isRecord(source) && typeof source['kind'] === 'string' && typeof stale === 'boolean'
  );
}

/** A declared default as a decoded snapshot gives it: its source marks it as not in this recording (C62a). */
const notInRecording = (value: ProfileValue): ProfileValue => ({
  ...value,
  source: { kind: 'declared', from: `${value.source.kind === 'declared' ? value.source.from : value.source.kind} (${NOT_IN_RECORDING})` },
});

/**
 * A snapshot as a sidecar holds it, decoded against the entries the code declares (C62a; supervisor ruling on P1FIX):
 * a key a profile of the snapshot holds by `entries` and the snapshot lacks (a `<key>#<rl>` included) takes `declared`,
 * its source marked `NOT_IN_RECORDING`; a key no entry declares for the profile is ignored; a malformed snapshot throws.
 */
export function decodeSnapshot(json: unknown, entries: readonly EntryDeclaration[], declared: (id: ProfileId, key: EntryKey) => ProfileValue): RunSnapshot {
  if (!isRecord(json) || typeof json['fingerprint'] !== 'string') throw new Error('a run snapshot names no fingerprint');
  const start = decodeAssociation(json['start']);
  if (start === undefined) throw new Error(`run snapshot ${json['fingerprint']}: its start association is malformed`);
  const values = json['values'];
  if (!isRecord(values)) throw new Error(`run snapshot ${json['fingerprint']}: its values are malformed`);
  const out: Values = {};
  for (const [id, held] of Object.entries(values)) {
    if (!isRecord(held)) throw new Error(`run snapshot ${json['fingerprint']}: the values of ${id} are malformed`);
    for (const [key, value] of Object.entries(held)) {
      if (!isProfileValue(value)) throw new Error(`run snapshot ${json['fingerprint']}: ${id} ${key} is no profile value`);
    }
    const decoded: Record<EntryKey, ProfileValue> = {};
    for (const entry of entries) {
      if (!holds(entry, id)) continue;
      const value = Object.hasOwn(held, entry.key) ? (held[entry.key] as ProfileValue) : undefined;
      decoded[entry.key] = value === undefined ? notInRecording(declared(id, entry.key)) : structuredClone(value);
    }
    out[id] = decoded;
  }
  return { fingerprint: json['fingerprint'], start, values: out };
}

/** The profiles a start association names for a role, and every population profile (C39, C62a). */
function namedIds(start: Association): ProfileId[] {
  const named = [start.track, ...start.car, ...Object.values(start.tyre), ...start.aiDriver, ...start.humanDriver, ...POPULATION_IDS];
  return [...new Set(named.filter((id): id is ProfileId => id !== null))];
}

/**
 * The snapshot of a recording without a snapshot sidecar (C62a: a key missing from the snapshot takes its declared
 * default): every profile `start` names and every population profile, each key its declared default marked "not in this
 * recording". Built in memory, never written (C59).
 */
export function declaredSnapshot(start: Association, entries: readonly EntryDeclaration[], declared: (id: ProfileId, key: EntryKey) => ProfileValue): RunSnapshot {
  const empty = Object.fromEntries(namedIds(start).map((id) => [id, {}]));
  const { values } = decodeSnapshot({ fingerprint: '', start, values: empty }, entries, declared);
  return buildSnapshot(values, start);
}

/** Each entry's declared default in a profile (`declaredValue` over `sources`), by profile id and key. */
export function declaredDefaults(sources: DefaultSources, entries: readonly EntryDeclaration[]): (id: ProfileId, key: EntryKey) => ProfileValue {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const withEntries: DefaultSources = { ...sources, entries };
  return (id, key) => {
    const entry = byKey.get(key);
    if (entry === undefined) throw new Error(`no entry declares ${key}`);
    return declaredValue(entry, id, withEntries);
  };
}

/** `<gameMajorVersion>.<gameMinorVersion>` of a packet header. */
export function gameVersionOf(header: PacketHeader): string {
  return `${header.gameMajorVersion}.${header.gameMinorVersion}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The sidecar

/** A sidecar's shape: `start`, `startAt` (absent in Plan 1's format: `null`), each snapshot's fingerprint, start and values. */
function decodeRunSnapshots(json: unknown): RunSnapshots | undefined {
  if (!isRecord(json)) return undefined;
  const { start, startAt, snapshots } = json;
  if (typeof start !== 'string' || !isRecord(snapshots)) return undefined;
  if (startAt !== undefined && startAt !== null && !(typeof startAt === 'number' && Number.isInteger(startAt) && startAt >= 0)) return undefined;
  const out: Record<string, RunSnapshot> = {};
  for (const [fingerprint, snapshot] of Object.entries(snapshots)) {
    if (!isRecord(snapshot) || snapshot['fingerprint'] !== fingerprint || !isRecord(snapshot['values']) || decodeAssociation(snapshot['start']) === undefined) return undefined;
    out[fingerprint] = snapshot as RunSnapshot;
  }
  if (!Object.hasOwn(out, start)) return undefined;
  return { start, startAt: startAt ?? null, snapshots: out };
}

/**
 * A plain run-snapshots file read (`pitwall score --profiles`, M10): its `RunSnapshots` as a snapshot sidecar holds them
 * (`decodeRunSnapshots`), or, for a file that is missing, unreadable, no JSON or of another shape, an error value naming
 * the file (C3). Never throws.
 */
export type RunSnapshotsFile = { ok: true; snapshots: RunSnapshots } | { ok: false; file: string; error: string };

/** Reads a plain run-snapshots file (`RunSnapshotsFile`). */
export function readRunSnapshotsFile(path: string): RunSnapshotsFile {
  const failed = (why: string): RunSnapshotsFile => ({ ok: false, file: path, error: `${path}: ${why}` });
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return failed(`cannot read: ${error instanceof Error ? error.message : String(error)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return failed(`no JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const snapshots = decodeRunSnapshots(json);
  return snapshots === undefined ? failed('not a run snapshots file ({ start, startAt, snapshots } naming its start snapshot)') : { ok: true, snapshots };
}

/** The recording's snapshot sidecar; `null` without one, or when it fails to read or decode (with a warning). */
export function readSnapshotSidecar(recordingPath: string, log?: Logger): RunSnapshots | null {
  return readSidecar(snapshotSidecarPath(recordingPath), decodeRunSnapshots, log) ?? null;
}

/** What every `FeedPipeline` builder of a recording passes beside `recordingProfiles` (review I12): its snapshot sidecar, `null` without one. */
export function recordingSnapshot(recordingPath: string, log?: Logger): RunSnapshots | null {
  return readSnapshotSidecar(recordingPath, log);
}

/** Every snapshot of a sidecar decoded against today's entries (C62a, design §14). */
export function decodedSnapshots(sidecar: RunSnapshots, entries: readonly EntryDeclaration[], declared: (id: ProfileId, key: EntryKey) => ProfileValue): RunSnapshots {
  return {
    start: sidecar.start,
    startAt: sidecar.startAt,
    snapshots: Object.fromEntries(Object.entries(sidecar.snapshots).map(([fp, snapshot]) => [fp, decodeSnapshot(snapshot, entries, declared)])),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The pipeline's inputs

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
  /**
   * `pitwall score`'s association hook (M10; C62c): the association every snapshot of the run starts with, from the
   * start association of the session's slots. Unset: each snapshot's own start, as recorded.
   */
  association?: (fromSlots: Association) => Association;
};

/**
 * One live session's snapshots, shared by every feed of it (C1a, C76): the start (its first feed's, which every later
 * feed of the session starts on), the newest one committed (`snapshotChosen`), and every snapshot by fingerprint.
 */
export type SessionBook = { start: RunSnapshot; newest: string; snapshots: Map<string, RunSnapshot> };

/** The books of the sessions of one `SessionFeeds` (the bridge's session scope), by session uid. */
const BOOKS = new WeakMap<SessionFeeds, Map<SessionUid, SessionBook>>();

/** The book of live session `session` in the scope of `feeds`; `undefined` before its first feed's start snapshot. */
export function sessionBook(feeds: SessionFeeds, session: SessionUid): SessionBook | undefined {
  return BOOKS.get(feeds)?.get(session);
}

/** Opens the book of `session` (its first feed's start, or a continued recording's sidecar) unless one is open; returns it. */
export function openSessionBook(feeds: SessionFeeds, session: SessionUid, start: RunSnapshot, o: { newest?: string; snapshots?: Iterable<RunSnapshot> } = {}): SessionBook {
  let books = BOOKS.get(feeds);
  if (books === undefined) {
    books = new Map();
    BOOKS.set(feeds, books);
  }
  const open = books.get(session);
  if (open !== undefined) return open;
  const snapshots = new Map<string, RunSnapshot>([[start.fingerprint, start]]);
  for (const s of o.snapshots ?? []) snapshots.set(s.fingerprint, s);
  const book: SessionBook = { start, newest: o.newest ?? start.fingerprint, snapshots };
  books.set(session, book);
  return book;
}

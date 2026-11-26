// The world of the bridge's learning tests (race model Plan 2 Task M7; C84: a temporary data dir the test made, no
// profile file, statistics cache or storage of the user's). Stored sessions are written through the storage writer
// into a database in that dir (`storeSession`): one row per feed, its log (laps and car-driver spans), its recording
// (a pwrec header and one F1 25 packet header, which names its game version) and, where given, a basis sidecar. The
// rebuild service is a fake that rebuilds a stale row with `replaceLog` under the current rules version and announces
// each completion (`onRebuilt`); the learning runs in this process (`inProcessRunner`) over two toy estimators: a
// track value (`toy.track`, each lap of a track) and a driver value read against it (`toy.pace`, each lap minus the
// learned track value of track 3), so a driver value uses a track value (math §9.3).
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { ProfilesPreview } from '@pitwall/contracts';
import { carId, unknown, type EntryDeclaration, type FrameNumber, type LearnHyper, type ProfileId, type SessionBasis, type SessionKind, type SessionRef, type SessionUid } from '@pitwall/domain';
import { basisSidecarPath } from '../../../src/pipeline/basis-sidecar.ts';
import { LearnService } from '../../../src/profiles/learn/service.ts';
import { inProcessRunner } from '../../../src/profiles/learn/worker.ts';
import { ProfileStore, type ProfileStoreDeps } from '../../../src/profiles/store.ts';
import { openDatabase, type Db, type SessionKey, type SessionRow } from '../../../src/storage/db.ts';
import { StorageWriter } from '../../../src/storage/storage-writer.ts';
import { WeekendRepository } from '../../../src/storage/weekend-repository.ts';
import { concat, pwrecHeader, pwrecRecord } from '../../pwrec/helpers.ts';
import { lap, log as emptyLog, session as sessionRow, slot, span, type Log } from '../../storage/records.ts';
import { RATINGS, trackFiles } from '../support.ts';
import { declaredOf, entry, NEWEST, toy, withGenerated, type ToyLog } from './support.ts';

/** The rules version this bridge computes (C61) and an earlier one (a stale row's). */
export const CURRENT = 'rules-now';
export const OLD = 'rules-before';

export const HYPER: LearnHyper = { halfLifeAiDays: 200, halfLifeHumanDays: 60, nu: 5 };

export const TRACK_3: ProfileId = 'track:3';
export const TRACK_5: ProfileId = 'track:5';

const DAY_MS = 86_400_000;

/** The toy entries (kind 3: no level spreads), ranges wide enough for lap times of about 1000. */
export const TOY_ENTRIES: readonly EntryDeclaration[] = [
  entry('toy.track', 'track', { estimator: 'toy-track', range: [0, 5000] }),
  entry('toy.pace', 'driver', { estimator: 'toy-pace', range: [-5000, 5000] }),
];

/** The learned track value of track 3 a driver value is read against (0 without one). */
const track3 = (read: Parameters<NonNullable<Parameters<typeof toy>[0]['minus']>>[0]): number => {
  const v = read(TRACK_3, 'toy.track');
  return v !== undefined && v.value.known ? v.value.value : 0;
};

/** The two toy estimators, every call logged into `log`; `paceVersion` the driver toy's estimator version. */
export const toys = (log: ToyLog, o: { paceVersion?: number } = {}) => [
  toy({ id: 'toy-track', key: 'toy.track', who: 'track', log }),
  toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log, reads: ['toy-track'], version: o.paceVersion ?? 1, minus: track3 }),
];

// ---------------------------------------------------------------------------------------------------------------------
// Stored sessions

export type StoredSpec = {
  uid: string;
  weekend?: string;
  kind?: SessionKind;
  /** Days before `NEWEST`. */
  daysOld?: number;
  /** Track id (default 3). */
  track?: number;
  /** The feeds that stored it, by player car (default [0]): one row each. */
  feeds?: readonly number[];
  /** Stored under the earlier rules version (stale, C61). */
  stale?: boolean;
  /** Default true. */
  complete?: boolean;
  /** The recording's game version (default 1.5). */
  gameVersion?: readonly [number, number];
  /** A basis sidecar beside the recording naming this start basis (the row stores it, C62). */
  basis?: SessionBasis;
  /** The AI driver id of each car slot (default [1, 2]); each slot an AI throughout. */
  drivers?: readonly number[];
  /** An equal-car-performance session: it teaches driver values only (design §9, R6), so the toy track values never rest on it. */
  equalCars?: boolean;
  /** Each car slot's lap times (default six laps about 1000 for car 0, 1020 for car 1). */
  laps?: readonly (readonly number[])[];
};

export type StoredInfo = { ref: SessionRef; keys: SessionKey[]; rows: SessionRow[] };

/** An F1 25 packet header (29 bytes): packet format 2025, game year 25, the game's major and minor version. */
function packetHeader(major: number, minor: number): Uint8Array {
  const out = new Uint8Array(29);
  const view = new DataView(out.buffer);
  view.setUint16(0, 2025, true);
  view.setUint8(2, 25);
  view.setUint8(3, major);
  view.setUint8(4, minor);
  view.setUint8(5, 1);
  return out;
}

/** Six laps around `y` with a small deterministic wobble. */
export const lapsAround = (y: number, n = 6): number[] => Array.from({ length: n }, (_, j) => y + 2 * Math.sin(1.3 * j + y / 100));

/** A session's log: each slot's laps and a car-driver span `ai` over the whole session per slot (C26: the role frames). */
export function logOf(laps: readonly (readonly number[])[]): Log {
  return emptyLog({
    laps: laps.flatMap((ys, c) => ys.map((y, j) => lap(c, j + 1, { lapTimeMs: y, frame: (10 * (j + 1) + c) as FrameNumber, completedAt: 1000 * (j + 1) + c }))),
    spans: { 'car-driver': laps.map((_, c) => span('car-driver', 'ai', { carId: carId(c), id: c, startFrame: 0, endFrame: 1_000_000 })) },
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The world

export type FakeRebuild = {
  ensureCurrent(refs: readonly SessionKey[]): Promise<void>;
  onRebuilt(listener: (session: SessionKey) => void): () => void;
  /** Every `ensureCurrent` call's keys. */
  calls: SessionKey[][];
  /** Rebuilds `key` now (as for another reader), with `log` (default the log it was stored with), and announces it. */
  rebuildNow(key: SessionKey, log?: Log): void;
  /** The log the next rebuild of `key` writes (its recording replayed under the current rules). */
  setRebuiltLog(key: SessionKey, log: Log): void;
};

export type World = {
  dataDir: string;
  db: Db;
  repo: WeekendRepository;
  store: ProfileStore;
  service: LearnService;
  rebuild: FakeRebuild;
  /** Every toy call of this world's runner. */
  log: ToyLog;
  /** Every value `profiles.preview` was published with, in order. */
  published: ProfilesPreview[];
  storeSession(spec: StoredSpec): StoredInfo;
  /** Makes a stored row stale again (another rules version, C61). */
  markStale(key: SessionKey): void;
  /** A bridge restart: this world's service and store closed, new ones opened on the same data dir and database. */
  restart(o?: WorldOptions): Promise<World>;
  close(): Promise<void>;
};

export type WorldOptions = { paceVersion?: number; saveSteps?: ProfileStoreDeps['saveSteps'] };

const keyOf = (row: SessionRow): SessionKey => ({ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar });
const keyText = (k: SessionKey): string => `${k.sessionUid}/${k.weekendId}/${k.playerCar}`;

/** The store's deps over the toy entries; every track, team and AI driver the toy sessions name exists. */
export const storeDeps = (o: WorldOptions = {}): ProfileStoreDeps => ({
  entries: withGenerated(TOY_ENTRIES),
  tracks: trackFiles(),
  ratings: RATINGS,
  stored: () => ({ trackIds: [3, 5], teamIds: [3, 4], aiDriverIds: [1, 2, 7, 9] }),
  ...(o.saveSteps !== undefined && { saveSteps: o.saveSteps }),
});

type Shared = {
  dataDir: string;
  db: Db;
  repo: WeekendRepository;
  writer: StorageWriter;
  logs: Map<string, Log>;
  rows: Map<string, SessionRow>;
  listeners: Set<(session: SessionKey) => void>;
  calls: SessionKey[][];
};

/** The stored half of a world: its data dir, database, fake rebuild service and stored sessions. */
export type Storage = Pick<World, 'dataDir' | 'db' | 'repo' | 'rebuild' | 'storeSession' | 'markStale'> & { close(): void };

/** The stored half of a world on a new temporary data dir, without a store or service (closed by `close`, its dir removed). */
export function storage(): Storage {
  const shared = sharedOn();
  return { ...storageOn(shared), close: () => {
    shared.db.close();
    rmSync(shared.dataDir, { recursive: true, force: true });
  } };
}

/** A world on a new temporary data dir (closed by `close`, its dir removed). */
export function world(o: WorldOptions = {}): World {
  return worldOn(sharedOn(), o);
}

function sharedOn(): Shared {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitwall-m7-'));
  mkdirSync(join(dataDir, 'recordings'), { recursive: true });
  const db = openDatabase(join(dataDir, 'pitwall.db'));
  const shared: Shared = {
    dataDir,
    db,
    repo: new WeekendRepository(db, { rulesVersion: CURRENT }),
    writer: new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion: CURRENT }),
    logs: new Map(),
    rows: new Map(),
    listeners: new Set(),
    calls: [],
  };
  return shared;
}

function storageOn(shared: Shared): Omit<Storage, 'close'> {
  const { dataDir, db, repo, writer } = shared;
  const markStale = (key: SessionKey): void => {
    db.prepare('UPDATE sessions SET rules_version = ? WHERE session_uid = ? AND weekend_id = ? AND player_car = ?').run(OLD, key.sessionUid, key.weekendId, key.playerCar);
  };
  const rebuildNow = (key: SessionKey, log?: Log): void => {
    const row = shared.rows.get(keyText(key));
    if (row === undefined) throw new Error(`no stored row ${keyText(key)}`);
    const next = log ?? shared.logs.get(keyText(key));
    if (next === undefined) throw new Error(`no log of ${keyText(key)}`);
    writer.replaceLog(row, next, CURRENT);
    shared.logs.set(keyText(key), next);
    for (const listener of [...shared.listeners]) listener(key);
  };
  const rebuild: FakeRebuild = {
    calls: shared.calls,
    ensureCurrent: async (keys) => {
      shared.calls.push([...keys]);
      for (const key of keys) {
        const row = repo.sessionOf(key);
        if (row !== undefined && row.complete && row.rulesVersion !== CURRENT) rebuildNow(key);
      }
    },
    onRebuilt: (listener) => {
      shared.listeners.add(listener);
      return () => void shared.listeners.delete(listener);
    },
    rebuildNow,
    setRebuiltLog: (key, log) => void shared.logs.set(keyText(key), log),
  };

  const storeSession = (spec: StoredSpec): StoredInfo => {
    const weekendId = spec.weekend ?? 'w1';
    const drivers = spec.drivers ?? [1, 2];
    const laps = spec.laps ?? [lapsAround(1000), lapsAround(1020)];
    const [major, minor] = spec.gameVersion ?? [1, 5];
    const rows: SessionRow[] = [];
    for (const feed of spec.feeds ?? [0]) {
      const pwrecPath = join(dataDir, 'recordings', `${spec.uid}-${weekendId}-${feed}.pwrec.gz`);
      writeFileSync(pwrecPath, gzipSync(concat(pwrecHeader(), pwrecRecord(0, 0, packetHeader(major, minor)))));
      if (spec.basis !== undefined) writeFileSync(basisSidecarPath(pwrecPath), JSON.stringify({ start: spec.basis, preselected: spec.basis }));
      const row = sessionRow(spec.uid, {
        sessionUid: spec.uid as SessionUid,
        weekendId,
        kind: spec.kind ?? 'race',
        playerCar: carId(feed),
        pwrecPath,
        trackId: spec.track ?? 3,
        startedAt: new Date(Date.parse(NEWEST) - (spec.daysOld ?? 0) * DAY_MS).toISOString(),
        settings: { raceLength: 'full', aiDifficulty: 90, equalCarPerformance: spec.equalCars ?? false },
        cars: drivers.map((d, c) => slot(c, { teamId: 3 + c, raceNumber: c + 1 }, `Driver ${d}`, d)),
      });
      const log = logOf(laps);
      writer.upsertSession(row);
      writer.writeLog(keyOf(row), log);
      if (spec.complete ?? true) writer.complete(keyOf(row));
      if (spec.stale === true) markStale(keyOf(row));
      shared.logs.set(keyText(keyOf(row)), log);
      shared.rows.set(keyText(keyOf(row)), row);
      rows.push(row);
    }
    return { ref: { sessionUid: spec.uid, weekendId }, keys: rows.map(keyOf), rows };
  };
  return { dataDir, db, repo, rebuild, storeSession, markStale };
}

function worldOn(shared: Shared, o: WorldOptions): World {
  const { dataDir, db, repo, rebuild, storeSession, markStale } = storageOn(shared);
  const log: ToyLog = [];
  const entries = withGenerated(TOY_ENTRIES);
  const store = ProfileStore.open(dataDir, storeDeps(o));
  const runner = inProcessRunner({ estimators: toys(log, o), entries, declared: declaredOf(entries), ctx: { config: {} }, repo, track: () => unknown('notApplicable') });
  const service = new LearnService({ dataDir, store, repo, rebuild, rulesVersion: CURRENT, runner });
  const published: ProfilesPreview[] = [];
  service.onPreview((value) => published.push(structuredClone(value)));

  const closeOwn = async (): Promise<void> => {
    await service.close();
    store.close();
  };
  return {
    dataDir,
    db,
    repo,
    store,
    service,
    rebuild,
    log,
    published,
    storeSession,
    markStale,
    restart: async (next = {}) => {
      await closeOwn();
      shared.listeners.clear();
      return worldOn(shared, next);
    },
    close: async () => {
      await closeOwn();
      db.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** Every file name under `profiles/` (journals and staging folders included), recursively, sorted. */
export const profilesListing = (dataDir: string): string[] => (readdirSync(join(dataDir, 'profiles'), { recursive: true }) as string[]).sort();

/** The journal's and staging folder's names `saveRun` may leave: none once a save is done or recovered. */
export const leftovers = (dataDir: string): string[] => readdirSync(join(dataDir, 'profiles')).filter((name) => name.startsWith('.run-') || name.startsWith('.commit-'));

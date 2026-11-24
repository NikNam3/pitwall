// The one reader of stored sessions as slices (race model Plan 2 Task M12; R29, R69, R75; C28, C61, C62, C62a): checks,
// closure and learning read stored sessions only through `readStoredSlices`, one feed per session (M3's `feedOf`). Each
// session is read as its projection (C28), so a value realism hid stays hidden: it is never read around through another
// feed (C8). Every stored row counts for the rounds (C62a), a row not read from its log with every basis its row and
// sidecars name. A stale session is rebuilt by nobody here: skipped (beside a bridge) or handed to the bridge's one
// rebuild service and read once current (C61). It writes nothing (C59).
import { closeSync, existsSync, openSync, readSync } from 'node:fs';
import { constants, gunzipSync } from 'node:zlib';
import { finalBasis, rounds, sliceOf, type EarlierSession } from '@pitwall/analysis';
import { actualCompoundFromCode, ActualCompound, currentLaps, known, unknown, type Association, type Known, type SessionBasis, type SessionRef, type TrackData } from '@pitwall/domain';
import type { DeepReadonly, Projection, SessionSlice } from '@pitwall/engine/readers';
import { PACKET_FORMAT, peekHeader } from '@pitwall/protocol';
import { recordingBasis } from '../pipeline/basis-sidecar.ts';
import { recordingDecisions } from '../pipeline/decision-sidecars.ts';
import { PwrecParser } from '../pwrec/parser.ts';
import type { SessionKey, StoredSessionRow } from '../storage/db.ts';
import type { HeldOutSession } from './check/held-out.ts';
import { checkSessions, type CheckRepository, type ReadCheckOptions, type StoredCheckRow, type StoredSlots } from './check/stored-slices.ts';
import { linkedRaceLength } from './linked-race-length.ts';

/** One stored session as a slice, with its round; `gameVersion` from its recording's first packet header (`<major>.<minor>`), null without one. */
export type StoredSlice = HeldOutSession & { gameVersion: string | null };

/** Why a stored session was not read: stale (its rebuild not asked for, `stale: 'skip'`), its recording missing, or its log not complete. */
export type SkipReason = 'stale' | 'noRecording' | 'incomplete';

/** A practice or qualifying whose sprint and grand prix name different race-length settings (R75): its setting 'unknown', flagged. */
export type SliceDataError = { ref: SessionRef; error: 'sprintAndRaceDiffer' };

export type StoredSliceSet = { sessions: StoredSlice[]; skipped: { ref: SessionRef; why: SkipReason }[]; dataErrors: SliceDataError[] };

export type ReadStoredSlicesOptions = ReadCheckOptions & {
  /** The rules version this process computes (C61): a row of another one is stale. */
  rulesVersion: string;
  /**
   * The association a stored session is read with, given its recording (`null`: none stored); default `associationOf`
   * (M5 replaces it with `storedAssociation`: TEST-PHASE STUB, the third argument and `dataDir` are types only).
   */
  association?: (ref: SessionRef, slots: StoredSlots, recording: string | null) => Association;
  /** The data dir the default association reads correction files from (M5; TEST-PHASE STUB, type only). */
  dataDir?: string;
  /** Stale sessions: `'skip'` (a diagnostic CLI beside a bridge: nothing rebuilt), or handed to `wait` (the bridge's one rebuild service) and read once current. */
  stale: 'skip' | { wait: (refs: SessionRef[]) => Promise<void> };
};

/** The association until M5's `storedAssociation`: track, each slot's team, each compound, each slot's AI driver; human frames none (C62c; review H2, I3). */
export function associationOf(slots: StoredSlots): Association {
  return {
    track: `track:${slots.trackId}`,
    car: slots.cars.map((c) => (c === null ? null : `car:${c.teamId}`)),
    tyre: Object.fromEntries(slots.compounds.map((c) => [c, `tyre:${c}`])),
    aiDriver: slots.cars.map((c) => (c === null || c.driverId === null ? null : `driver:ai:${c.driverId}`)),
    humanDriver: slots.cars.map(() => null),
  };
}

const refKey = (r: SessionRef): string => `${r.sessionUid}/${r.weekendId}`;
const refOf = (r: SessionRef): SessionRef => ({ sessionUid: r.sessionUid, weekendId: r.weekendId });
const keyOf = (row: StoredSessionRow): SessionKey => ({ sessionUid: row.sessionUid, weekendId: row.weekendId, playerCar: row.playerCar });
const rowKey = (row: StoredSessionRow): string => `${refKey(row)}/${row.playerCar}`;

// ---------------------------------------------------------------------------------------------------------------------
// The recording's game version

/** Compressed bytes read for the first packet: the writer flushes the header on its own, and the first datagram soon after. */
const HEAD_BYTES = 64 * 1024;

/** The game version of the recording's first packet header, `<major>.<minor>`; null without a recording, a packet or an F1 25 header. */
export function recordingGameVersion(path: string | null): string | null {
  if (path === null || !existsSync(path)) return null;
  try {
    const fd = openSync(path, 'r');
    let head: Buffer;
    try {
      head = Buffer.alloc(HEAD_BYTES);
      head = head.subarray(0, readSync(fd, head, 0, head.length, 0));
    } finally {
      closeSync(fd);
    }
    const parser = new PwrecParser();
    const first = parser.push(gunzipSync(head, { finishFlush: constants.Z_SYNC_FLUSH }))[0];
    const header = first === undefined ? undefined : peekHeader(first.payload);
    if (header === undefined || header.packetFormat !== PACKET_FORMAT) return null;
    return `${header.gameMajorVersion}.${header.gameMinorVersion}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Bases of the rows (M11's fix round)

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

/** The own weekend's earlier sessions of the row's seat (C62), for a final basis without a basis sidecar. */
function earlierOf(repo: CheckRepository, row: StoredSessionRow): EarlierSession[] {
  const player = row.cars.find((c) => c.carId === row.playerCar)?.carKey;
  if (player === undefined) return [];
  return repo.seatSessionsBefore(row.weekendId, player, row.startedAt).map((r) => ({ ref: refOf(r), kind: r.kind }));
}

/**
 * Every basis a row not read from its log may have run on (C62, C76), from its row and its recording's sidecars only:
 * its start (the row's start basis, else its basis sidecar's `start`, else its own weekend's earlier sessions) and each
 * `basisChosen` entry of its decisions sidecar, a flashback's voided ones too (it errs toward an open round, C62a).
 */
function sidecarBases(repo: CheckRepository, row: StoredSessionRow): SessionBasis[] {
  const sidecar = row.pwrecPath === null ? null : recordingBasis(row.pwrecPath);
  const start = finalBasis(row.startBasis ?? sidecar?.start ?? null, [], earlierOf(repo, row), row.kind);
  const chosen = row.pwrecPath === null ? [] : recordingDecisions(row.pwrecPath).decisions.flatMap((d) => (d.decision.kind === 'basisChosen' ? [d.decision.basis] : []));
  return [start, ...chosen];
}

/**
 * Several bases of one row as the one basis `rounds` reads (it reads only membership): every practice any of them names,
 * the newest qualifying named as `qualifying`, every other qualifying named among the practice with its stored row's
 * basis practice (so `rounds` joins it as it joins the qualifying's).
 */
function mergedBasis(bases: readonly SessionBasis[], basisOf: ReadonlyMap<string, SessionBasis>): SessionBasis {
  const practice = new Map<string, SessionRef>();
  const addPractice = (r: SessionRef): void => void practice.set(refKey(r), r);
  const qualifyings = bases.flatMap((b) => (b.qualifying === null ? [] : [b.qualifying]));
  const qualifying = qualifyings.at(-1) ?? null;
  for (const b of bases) b.practice.forEach(addPractice);
  for (const q of qualifyings) {
    if (refKey(q) === (qualifying === null ? '' : refKey(qualifying))) continue;
    addPractice(q);
    basisOf.get(refKey(q))?.practice.forEach(addPractice);
  }
  return { practice: [...practice.values()], qualifying };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading

/** A setting of the row as a known number, or `notReceived`. */
const numberSetting = (row: StoredSessionRow, name: string): Known<number> => {
  const v = row.settings[name];
  return typeof v === 'number' ? known(v, 0) : unknown('notReceived');
};

/** A session's slots as storage records them, by car id. */
function slotsOf(row: StoredSessionRow, projection: Projection): StoredSlots {
  const count = row.cars.length === 0 ? 0 : Math.max(...row.cars.map((c) => c.carId)) + 1;
  const cars = Array.from({ length: count }, (_, slot) => {
    const c = row.cars.find((x) => x.carId === slot);
    return c === undefined ? null : { teamId: c.carKey.teamId, driverId: c.driverId };
  });
  return { trackId: row.trackId, cars, compounds: compoundsOf(projection) };
}

/**
 * The session's state: `current` when every complete feed of it that can be read is current; else why it is not read.
 * A feed whose rebuild cannot run (its recording missing) is left out; a session with none left is `noRecording`.
 */
function stateOf(rows: readonly StoredSessionRow[], rulesVersion: string): 'current' | SkipReason {
  const complete = rows.filter((r) => r.complete);
  if (complete.length === 0) return 'incomplete';
  const isCurrent = (r: StoredSessionRow): boolean => r.rulesVersion === rulesVersion;
  const usable = complete.filter((r) => isCurrent(r) || (r.pwrecPath !== null && existsSync(r.pwrecPath)));
  if (usable.length === 0) return 'noRecording';
  return usable.every(isCurrent) ? 'current' : 'stale';
}

/** Every listed row, grouped by session in listing order. */
function bySession(o: ReadStoredSlicesOptions): Map<string, StoredSessionRow[]> {
  const out = new Map<string, StoredSessionRow[]>();
  for (const weekendId of o.weekendIds) {
    for (const row of o.repo.sessionsOf(weekendId)) out.set(refKey(row), [...(out.get(refKey(row)) ?? []), row]);
  }
  return out;
}

/**
 * Every stored session, per session uid + weekend id the projection of `feedOf`'s feed (R29), as a slice with its round,
 * its race-length setting (`linkedRaceLength`, R69, R75) and its recording's game version.
 */
export async function readStoredSlices(o: ReadStoredSlicesOptions): Promise<StoredSliceSet> {
  const association = o.association ?? ((_ref: SessionRef, slots: StoredSlots) => associationOf(slots));
  const onTrack = (rows: readonly StoredSessionRow[]): boolean => o.trackId === undefined || rows.some((r) => r.trackId === o.trackId);

  let sessions = bySession(o);
  if (o.stale !== 'skip') {
    const stale = [...sessions.values()].filter((rows) => onTrack(rows) && stateOf(rows, o.rulesVersion) === 'stale').map((rows) => refOf(rows[0] as StoredSessionRow));
    if (stale.length > 0) {
      await o.stale.wait(stale);
      sessions = bySession(o);
    }
  }

  const rows: StoredCheckRow[] = [];
  /** The rows not read from their log, with every basis they may have run on: merged once every row's basis is known. */
  const unread: { index: number; bases: SessionBasis[] }[] = [];
  const read = new Map<string, { row: StoredSessionRow; projection: Projection }>();
  const skipped: StoredSliceSet['skipped'] = [];
  const allRows: StoredSessionRow[] = [];
  const addUnread = (listed: StoredSessionRow): void => {
    const bases = sidecarBases(o.repo, listed);
    unread.push({ index: rows.length, bases });
    rows.push({ ref: refOf(listed), playerCar: listed.playerCar, laps: 0, kind: listed.kind, trackId: listed.trackId, complete: listed.complete, read: false, basis: bases[0] as SessionBasis });
  };

  for (const sessionRows of sessions.values()) {
    const ref = refOf(sessionRows[0] as StoredSessionRow);
    let state = stateOf(sessionRows, o.rulesVersion);
    if (state === 'current') {
      for (const listed of sessionRows) {
        const projection = listed.complete && listed.rulesVersion === o.rulesVersion ? await o.repo.projectionOf(keyOf(listed)) : undefined;
        // The row as the read left it (a real repository fills a migrated session's start basis only at its rebuild).
        const row = projection === undefined ? undefined : o.repo.sessionOf(keyOf(listed));
        if (projection === undefined || row === undefined) {
          allRows.push(listed);
          addUnread(listed);
          continue;
        }
        allRows.push(row);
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
        read.set(rowKey(row), { row, projection: projection as Projection });
      }
      if (!sessionRows.some((r) => read.has(rowKey(r)))) state = 'stale';
    } else {
      for (const listed of sessionRows) {
        allRows.push(listed);
        addUnread(listed);
      }
    }
    if (state !== 'current' && onTrack(sessionRows)) {
      skipped.push({ ref, why: state });
      o.warn?.(`stored session ${refKey(ref)} not read: ${state === 'stale' ? 'stale (another rules version)' : state === 'noRecording' ? 'stale, its recording missing' : 'not complete'}`);
    }
  }

  // A qualifying's basis practice, by session (its first row's, as `rounds` reads it).
  const basisOf = new Map<string, SessionBasis>();
  for (const r of rows) if (!basisOf.has(refKey(r.ref))) basisOf.set(refKey(r.ref), r.basis);
  for (const { index, bases } of unread) rows[index] = { ...(rows[index] as StoredCheckRow), basis: mergedBasis(bases, basisOf) };
  const allRounds = rounds(rows.map((r) => ({ ref: r.ref, kind: r.kind, complete: r.complete, basis: r.basis })));

  const out: StoredSlice[] = [];
  const dataErrors: SliceDataError[] = [];
  for (const plan of checkSessions(rows, o.trackId === undefined ? {} : { track: o.trackId })) {
    const chosen = read.get(`${refKey(plan.ref)}/${plan.feedCar}`);
    if (chosen === undefined) continue;
    const { row, projection } = chosen;
    const setting = linkedRaceLength({ ...plan.ref, feedCar: plan.feedCar }, allRows, allRounds);
    if (setting.dataError !== undefined) dataErrors.push({ ref: plan.ref, error: setting.dataError });
    const gameVersion = recordingGameVersion(row.pwrecPath);
    const equal = row.settings['equalCarPerformance'];
    const slice = sliceOf({
      ref: plan.ref,
      feedCar: row.playerCar,
      kind: row.kind,
      startedAt: row.startedAt,
      projection,
      settings: {
        aiDifficulty: numberSetting(row, 'aiDifficulty'),
        equalCars: typeof equal === 'boolean' ? known(equal, 0) : unknown('notReceived'),
        totalLaps: numberSetting(row, 'totalLaps'),
        raceLength: setting.raceLength,
      },
      track: o.track(row) as Known<DeepReadonly<TrackData>>,
      association: association(plan.ref, slotsOf(row, projection), row.pwrecPath),
      gameVersion,
    }) as DeepReadonly<SessionSlice>;
    out.push({ ref: plan.ref, slice, round: plan.round, open: plan.open, gameVersion });
  }
  return { sessions: out, skipped, dataErrors };
}

// The one reader of stored sessions as slices (race model Plan 2 Task M12; R29, R69, R75; C8, C28, C61, C62, C62a, C84):
// a fake weekend repository over rows whose recordings and sidecars live in a temp dir the test made; no data dir. One
// feed per session (the one with most laps), a realism-hidden value never read around, each session's round (every
// stored row and its sidecars, as M11's fix round built it), its race-length setting (`linkedRaceLength`), its game
// version from its recording's first packet header; stale sessions skipped (beside a bridge) or handed to the bridge's
// rebuild service and read once current.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rounds } from '@pitwall/analysis';
import { carId, known, unknown, type Association, type BasisSidecar, type CarId, type RaceLength, type SessionBasis, type SessionKind, type SessionRef } from '@pitwall/domain';
import type { Projection } from '@pitwall/engine/readers';
import { basisSidecarPath } from '../../src/pipeline/basis-sidecar.ts';
import { decisionsSidecarPath, type RecordedDecision } from '../../src/pipeline/decision-sidecars.ts';
import { heldName } from '../../src/profiles/check/held-out.ts';
import type { CheckRepository, StoredSlots } from '../../src/profiles/check/stored-slices.ts';
import { linkedRaceLength } from '../../src/profiles/linked-race-length.ts';
import { associationOf, readStoredSlices, type StoredSlice, type StoredSliceSet } from '../../src/profiles/slices.ts';
import type { SessionKey, StoredSessionRow } from '../../src/storage/db.ts';
import { concat, pwrecHeader, pwrecRecord } from '../pwrec/helpers.ts';
import { FERRARI_16, MERCEDES_44, history, lap, session as sessionRow, slot, stored } from '../storage/records.ts';

/** The rules version this test's process computes: a row of another one is stale (C61). */
const CURRENT = 'v-now';
const OLD = 'v-before';

const keyText = (k: SessionKey): string => `${k.sessionUid}/${k.weekendId}/${k.playerCar}`;
const refOf = (row: StoredSessionRow): SessionRef => ({ sessionUid: row.sessionUid, weekendId: row.weekendId });
const NO_BASIS: SessionBasis = { practice: [], qualifying: null };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pitwall-slices-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type RowOptions = {
  complete?: boolean;
  startBasis?: SessionBasis | null;
  feed?: number;
  rulesVersion?: string;
  raceLength?: RaceLength | 'unknown';
  /** Default: a recording file that exists (empty). */
  recording?: 'empty' | 'missing' | { major: number; minor: number };
  cars?: StoredSessionRow['cars'];
};

/** A stored row of `feed` (default car 1): session `uid` of `weekendId`, its recording in the temp dir. */
function row(uid: string, weekendId: string, kind: SessionKind, o: RowOptions = {}): StoredSessionRow {
  const feed = o.feed ?? 1;
  const pwrecPath = join(dir, `${uid}-${weekendId}-${feed}.pwrec.gz`);
  const recording = o.recording ?? 'empty';
  if (recording === 'empty') writeFileSync(pwrecPath, gzipSync(pwrecHeader()));
  else if (recording !== 'missing') writeFileSync(pwrecPath, gzipSync(concat(pwrecHeader(), pwrecRecord(0, 0, packetHeader(recording.major, recording.minor)))));
  const settings: StoredSessionRow['settings'] = { tyreTemperature: 1, ...(o.raceLength !== undefined && { raceLength: o.raceLength }) };
  return stored(
    sessionRow(uid, { weekendId, kind, playerCar: carId(feed), pwrecPath, settings, ...(o.cars !== undefined && { cars: o.cars }) }),
    o.complete ?? true,
    o.rulesVersion ?? CURRENT,
    o.startBasis ?? null,
  );
}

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

/** A projection with `n` laps of each car in `cars`. */
const lapsOf = (cars: readonly number[], n: number, o: Parameters<typeof lap>[2] = {}): Projection =>
  history({ laps: cars.flatMap((c) => Array.from({ length: n }, (_, i) => lap(c, i + 1, o))) }) as Projection;

type Fake = { repo: CheckRepository; projectionCalls: string[]; makeCurrent: (ref: SessionRef) => void };

/**
 * A weekend repository over `rows`, each with its projection (`projections`, by `keyText`; default no laps). It never
 * rebuilds: asking a stale row's projection throws (a diagnostic CLI beside a bridge must rebuild nothing, C61), and an
 * incomplete row's log is never read (C28). `makeCurrent` stands for the bridge's rebuild service.
 */
function fakeRepo(rows: StoredSessionRow[], projections: ReadonlyMap<string, Projection> = new Map()): Fake {
  const byKey = new Map(rows.map((r) => [keyText(r), r]));
  const projectionCalls: string[] = [];
  const readable = (k: SessionKey): StoredSessionRow => {
    const r = byKey.get(keyText(k));
    if (r === undefined) throw new Error(`no stored row ${keyText(k)}`);
    if (!r.complete) throw new Error(`the log of an incomplete row was read: ${keyText(k)}`);
    if (r.rulesVersion !== CURRENT) throw new Error(`a stale row was read or rebuilt: ${keyText(k)}`);
    return r;
  };
  const repo: CheckRepository = {
    sessionsOf: (weekendId) => [...byKey.values()].filter((r) => r.weekendId === weekendId),
    sessionOf: (k) => byKey.get(keyText(k)),
    projectionOf: async (k) => {
      readable(k);
      projectionCalls.push(keyText(k));
      return (projections.get(keyText(k)) ?? history()) as Awaited<ReturnType<CheckRepository['projectionOf']>>;
    },
    finalBasisInputs: (k) => ({ startBasis: readable(k).startBasis, decisions: [] }),
    seatSessionsBefore: () => [],
  };
  const makeCurrent = (ref: SessionRef): void => {
    for (const [k, r] of byKey) if (r.sessionUid === ref.sessionUid && r.weekendId === ref.weekendId) byKey.set(k, { ...r, rulesVersion: CURRENT });
  };
  return { repo, projectionCalls, makeCurrent };
}

type ReadOptions = { stale?: 'skip' | { wait: (refs: SessionRef[]) => Promise<void> }; association?: (ref: SessionRef, slots: StoredSlots) => Association };

async function read(fake: Fake, rows: readonly StoredSessionRow[], o: ReadOptions = {}) {
  const warnings: string[] = [];
  const set: StoredSliceSet = await readStoredSlices({
    repo: fake.repo,
    weekendIds: [...new Set(rows.map((r) => r.weekendId))].sort(),
    track: () => unknown('notApplicable'),
    warn: (text) => warnings.push(text),
    rulesVersion: CURRENT,
    stale: o.stale ?? 'skip',
    ...(o.association !== undefined && { association: o.association }),
  });
  const of = (r: StoredSessionRow): StoredSlice | undefined => set.sessions.find((s) => heldName(s.ref) === heldName(refOf(r)));
  const skippedOf = (r: StoredSessionRow) => set.skipped.find((s) => heldName(s.ref) === heldName(refOf(r)));
  return { set, of, skippedOf, warnings };
}

describe('readStoredSlices: one feed per session (R29)', () => {
  it('two feeds count once, read from the feed with most laps', async () => {
    const cars = [slot(0, MERCEDES_44), slot(3, FERRARI_16)];
    const feed0 = row('11', 'w1', 'practice', { feed: 0, cars });
    const feed3 = row('11', 'w1', 'practice', { feed: 3, cars });
    const other = row('12', 'w1', 'practice', { feed: 0, cars });
    const fake = fakeRepo(
      [feed0, feed3, other],
      new Map([
        [keyText(feed0), lapsOf([0, 3], 20)],
        [keyText(feed3), lapsOf([0, 3], 24)],
        [keyText(other), lapsOf([0, 3], 10)],
      ]),
    );
    const { set, of } = await read(fake, [feed0, feed3, other]);
    expect(set.sessions).toHaveLength(2);
    expect(of(feed0)?.slice.feedCar).toBe(carId(3));
    expect(of(feed0)?.slice.projection.laps).toHaveLength(48);
    expect(of(other)?.slice.feedCar).toBe(carId(0));
  });

  it('a realism-hidden value is skipped, never read around: the other feed\'s value of it is never read (C8)', async () => {
    const cars = [slot(0, MERCEDES_44), slot(3, FERRARI_16)];
    const mine = row('11', 'w1', 'race', { feed: 0, cars });
    const theirs = row('11', 'w1', 'race', { feed: 3, cars });
    // feed 0 (more laps) sees car 3's fuel hidden; feed 3, car 3's own feed, sees it
    const hidden = history({ laps: [...[1, 2, 3].map((n) => lap(0, n)), ...[1, 2, 3].map((n) => lap(3, n, { fuelAtStartKg: unknown('realism'), fuelAtEndKg: unknown('realism') }))] }) as Projection;
    const visible = history({ laps: [1, 2].flatMap((n) => [lap(0, n, { fuelAtStartKg: unknown('realism') }), lap(3, n, { fuelAtStartKg: known(42, 0) })]) }) as Projection;
    const fake = fakeRepo([mine, theirs], new Map([[keyText(mine), hidden], [keyText(theirs), visible]]));
    const { of } = await read(fake, [mine, theirs]);
    const slice = of(mine)!.slice;
    expect(slice.feedCar).toBe(carId(0));
    const car3 = slice.projection.laps.filter((l) => l.carId === carId(3));
    expect(car3).toHaveLength(3);
    for (const l of car3) {
      expect(l.fuelAtStartKg).toEqual(unknown('realism'));
      expect(l.fuelAtEndKg).toEqual(unknown('realism'));
    }
  });
});

describe('readStoredSlices: the association', () => {
  it('reads each session with the association it is given, from its slots', async () => {
    const cars = [slot(0, MERCEDES_44, 'A', 9), slot(1, FERRARI_16)];
    const r = row('11', 'w1', 'practice', { cars });
    const fake = fakeRepo([r], new Map([[keyText(r), lapsOf([0, 1], 2)]]));
    const seen: { ref: SessionRef; slots: StoredSlots }[] = [];
    const given: Association = { track: 'track:26', car: ['car:0', 'car:1'], tyre: {}, aiDriver: ['driver:ai:9', null], humanDriver: [null, 'driver:person:sam'] };
    const { of } = await read(fake, [r], { association: (ref, slots) => (seen.push({ ref, slots }), given) });
    expect(of(r)?.slice.association).toEqual(given);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.ref).toEqual(refOf(r));
    expect(seen[0]!.slots.trackId).toBe(26);
    expect(seen[0]!.slots.cars).toEqual([{ teamId: MERCEDES_44.teamId, driverId: 9 }, { teamId: FERRARI_16.teamId, driverId: null }]);
  });

  it('by default: the slots\' ids, human frames none (associationOf, until M5)', async () => {
    const cars = [slot(0, MERCEDES_44, 'A', 9), slot(1, FERRARI_16)];
    const r = row('11', 'w1', 'practice', { cars });
    const fake = fakeRepo([r], new Map([[keyText(r), lapsOf([0, 1], 2)]]));
    const { of } = await read(fake, [r]);
    const slots: StoredSlots = { trackId: 26, cars: [{ teamId: MERCEDES_44.teamId, driverId: 9 }, { teamId: FERRARI_16.teamId, driverId: null }], compounds: [] };
    expect(of(r)?.slice.association).toEqual({ ...associationOf(slots), tyre: of(r)?.slice.association.tyre });
    expect(of(r)?.slice.association.humanDriver).toEqual([null, null]);
    expect(of(r)?.slice.association.aiDriver).toEqual(['driver:ai:9', null]);
  });
});

describe('readStoredSlices: the game version from the recording header (R22)', () => {
  it('gameVersion comes from the recording\'s first packet header as <major>.<minor>', async () => {
    const r = row('11', 'w1', 'practice', { recording: { major: 1, minor: 12 } });
    const { of } = await read(fakeRepo([r]), [r]);
    expect(of(r)?.gameVersion).toBe('1.12');
    expect(of(r)?.slice.gameVersion).toBe('1.12');
  });

  it('a recording without a packet, or none at all, gives null', async () => {
    const empty = row('11', 'w1', 'practice', { recording: 'empty' });
    const missing = row('12', 'w1', 'practice', { recording: 'missing' });
    const { of } = await read(fakeRepo([empty, missing]), [empty, missing]);
    expect(of(empty)?.gameVersion).toBeNull();
    expect(of(missing)?.gameVersion).toBeNull();
    expect(of(missing)?.slice.gameVersion).toBeNull();
  });
});

describe('readStoredSlices: the race-length setting (R56, R69, R75)', () => {
  it('a race takes its own setting; a practice its round\'s race\'s through linkedRaceLength; an unlinked one \'unknown\'', async () => {
    const practice = row('11', 'w1', 'practice');
    const qualifying = row('12', 'w1', 'qualifying', { startBasis: { practice: [refOf(practice)], qualifying: null } });
    const race = row('13', 'w1', 'race', { raceLength: 'short', startBasis: { practice: [refOf(practice)], qualifying: refOf(qualifying) } });
    const unlinked = row('21', 'w2', 'practice');
    const rows = [practice, qualifying, race, unlinked];
    const { of, set } = await read(fakeRepo(rows), rows);
    expect(of(race)?.slice.settings.raceLength).toBe('short');
    expect(of(practice)?.slice.settings.raceLength).toBe('short');
    expect(of(qualifying)?.slice.settings.raceLength).toBe('short');
    expect(of(unlinked)?.slice.settings.raceLength).toBe('unknown');
    expect(set.dataErrors).toEqual([]);
  });

  it('a practice shared by a sprint and its grand prix takes their setting', async () => {
    const practice = row('11', 'w1', 'practice');
    const sprint = row('12', 'w1', 'race', { raceLength: 'medium', startBasis: { practice: [refOf(practice)], qualifying: null } });
    const grandPrix = row('13', 'w1', 'race', { raceLength: 'medium', startBasis: { practice: [refOf(practice)], qualifying: null } });
    const rows = [practice, sprint, grandPrix];
    const { of, set } = await read(fakeRepo(rows), rows);
    expect(of(practice)?.slice.settings.raceLength).toBe('medium');
    expect(set.dataErrors).toEqual([]);
  });

  it('where the sprint and its grand prix differ, the practice is \'unknown\', flagged as a data error and listed', async () => {
    const practice = row('11', 'w1', 'practice');
    const sprint = row('12', 'w1', 'race', { raceLength: 'full', startBasis: { practice: [refOf(practice)], qualifying: null } });
    const grandPrix = row('13', 'w1', 'race', { raceLength: 'medium', startBasis: { practice: [refOf(practice)], qualifying: null } });
    const rows = [practice, sprint, grandPrix];
    const { of, set } = await read(fakeRepo(rows), rows);
    expect(of(practice)?.slice.settings.raceLength).toBe('unknown');
    // each race keeps its own
    expect(of(sprint)?.slice.settings.raceLength).toBe('full');
    expect(of(grandPrix)?.slice.settings.raceLength).toBe('medium');
    expect(set.dataErrors).toEqual([{ ref: refOf(practice), error: 'sprintAndRaceDiffer' }]);
  });
});

describe('linkedRaceLength (R69, R75)', () => {
  const asRef = (r: StoredSessionRow) => ({ sessionUid: r.sessionUid, weekendId: r.weekendId, feedCar: r.playerCar as CarId });
  const roundsOf = (rows: readonly StoredSessionRow[]) =>
    rounds(rows.map((r) => ({ ref: refOf(r), kind: r.kind, complete: r.complete, basis: r.startBasis ?? NO_BASIS })));

  it('a race: its own setting; a practice of its round: the race\'s; no link: \'unknown\' without a data error', () => {
    const practice = row('11', 'w1', 'practice');
    const race = row('12', 'w1', 'race', { raceLength: 'long', startBasis: { practice: [refOf(practice)], qualifying: null } });
    const alone = row('21', 'w2', 'qualifying');
    const rows = [practice, race, alone];
    expect(linkedRaceLength(asRef(race), rows, roundsOf(rows))).toEqual({ raceLength: 'long' });
    expect(linkedRaceLength(asRef(practice), rows, roundsOf(rows))).toEqual({ raceLength: 'long' });
    expect(linkedRaceLength(asRef(alone), rows, roundsOf(rows))).toEqual({ raceLength: 'unknown' });
  });

  it('a race stored without a setting is \'unknown\', and so is its practice', () => {
    const practice = row('11', 'w1', 'practice');
    const race = row('12', 'w1', 'race', { startBasis: { practice: [refOf(practice)], qualifying: null } });
    const rows = [practice, race];
    expect(linkedRaceLength(asRef(race), rows, roundsOf(rows))).toEqual({ raceLength: 'unknown' });
    expect(linkedRaceLength(asRef(practice), rows, roundsOf(rows))).toEqual({ raceLength: 'unknown' });
  });

  it('a sprint and a grand prix that differ: \'unknown\' with dataError sprintAndRaceDiffer', () => {
    const practice = row('11', 'w1', 'practice');
    const sprint = row('12', 'w1', 'race', { raceLength: 'short', startBasis: { practice: [refOf(practice)], qualifying: null } });
    const grandPrix = row('13', 'w1', 'race', { raceLength: 'full', startBasis: { practice: [refOf(practice)], qualifying: null } });
    const rows = [practice, sprint, grandPrix];
    expect(linkedRaceLength(asRef(practice), rows, roundsOf(rows))).toEqual({ raceLength: 'unknown', dataError: 'sprintAndRaceDiffer' });
  });
});

describe('readStoredSlices: stale sessions (C61; handoff Q6 b)', () => {
  it('stale: skip rebuilds nothing, reads the current sessions and lists the stale ones, an unrebuildable and an incomplete one apart', async () => {
    const current = row('11', 'w1', 'practice');
    const stale = row('12', 'w1', 'practice', { rulesVersion: OLD });
    const noRecording = row('13', 'w1', 'qualifying', { rulesVersion: OLD, recording: 'missing' });
    const running = row('21', 'w2', 'race', { complete: false });
    const rows = [current, stale, noRecording, running];
    const fake = fakeRepo(rows);
    const { set, of, skippedOf } = await read(fake, rows, { stale: 'skip' });
    expect(set.sessions.map((s) => heldName(s.ref))).toEqual([heldName(refOf(current))]);
    expect(of(current)).toBeDefined();
    expect(skippedOf(stale)?.why).toBe('stale');
    expect(skippedOf(noRecording)?.why).toBe('noRecording');
    expect(skippedOf(running)?.why).toBe('incomplete');
    expect(set.skipped).toHaveLength(3);
    // only the current session's projection was asked for: nothing rebuilt
    expect([...new Set(fake.projectionCalls)]).toEqual([keyText(current)]);
  });

  it('with stale: wait, a stale session is handed to wait and read once current', async () => {
    const current = row('11', 'w1', 'practice');
    const stale = row('12', 'w1', 'practice', { rulesVersion: OLD });
    const rows = [current, stale];
    const fake = fakeRepo(rows, new Map([[keyText(stale), lapsOf([0, 1], 5)]]));
    const handed: SessionRef[][] = [];
    const { set, of } = await read(fake, rows, {
      stale: {
        wait: async (refs) => {
          handed.push(refs);
          for (const r of refs) fake.makeCurrent(r);
        },
      },
    });
    expect(handed.flat().map(heldName)).toEqual([heldName(refOf(stale))]);
    expect(of(stale)?.slice.projection.laps).toHaveLength(10);
    expect(set.sessions).toHaveLength(2);
    expect(set.skipped).toEqual([]);
  });

  it('with stale: wait, a stale session whose recording is missing is not handed to wait and is listed as noRecording', async () => {
    const stale = row('12', 'w1', 'practice', { rulesVersion: OLD, recording: 'missing' });
    const handed: SessionRef[] = [];
    const { set, skippedOf } = await read(fakeRepo([stale]), [stale], { stale: { wait: async (refs) => void handed.push(...refs) } });
    expect(handed).toEqual([]);
    expect(set.sessions).toEqual([]);
    expect(skippedOf(stale)?.why).toBe('noRecording');
  });
});

describe('readStoredSlices: rounds from every stored row and its sidecars (C62, C62a; ported from M11\'s readCheckSessions)', () => {
  const writeBasisSidecar = (r: StoredSessionRow, start: SessionBasis): void =>
    writeFileSync(basisSidecarPath(r.pwrecPath as string), JSON.stringify({ start, preselected: start } satisfies BasisSidecar));
  const writeDecisionsSidecar = (r: StoredSessionRow, bases: readonly SessionBasis[]): void =>
    writeFileSync(
      decisionsSidecarPath(r.pwrecPath as string),
      JSON.stringify(bases.map((basis, i): RecordedDecision => ({ recordIndex: 100 * (i + 1), decision: { kind: 'basisChosen', basis } }))),
    );

  it('an incomplete race whose basis sidecar names a practice keeps that practice\'s round open (never in the training set)', async () => {
    // a practice of another weekend, named only by the running race's basis sidecar (its row's start basis NULL: migrated)
    const practice = row('11', 'w1', 'practice');
    const race = row('21', 'w2', 'race', { complete: false });
    writeBasisSidecar(race, { practice: [refOf(practice)], qualifying: null });
    const alone = row('31', 'w3', 'practice');
    const rows = [practice, race, alone];

    const { set, of } = await read(fakeRepo(rows), rows);
    expect(of(race)).toBeUndefined();
    expect(of(practice)?.open).toBe(true);
    expect(of(alone)?.open).toBe(false);
    expect(set.sessions).toHaveLength(2);
  });

  it('an incomplete race\'s basisChosen decision in its decisions sidecar counts for its round', async () => {
    const ownPractice = row('11', 'w2', 'practice');
    const ownQualifying = row('12', 'w2', 'qualifying');
    const otherPractice = row('41', 'w4', 'practice');
    const otherPractice2 = row('42', 'w4', 'practice');
    const otherQualifying = row('43', 'w4', 'qualifying', { startBasis: { practice: [refOf(otherPractice2)], qualifying: null } });
    const race = row('21', 'w2', 'race', { complete: false, startBasis: { practice: [refOf(ownPractice)], qualifying: null } });
    writeDecisionsSidecar(race, [
      { practice: [], qualifying: refOf(ownQualifying) },
      { practice: [refOf(otherPractice)], qualifying: refOf(otherQualifying) },
    ]);
    const alone = row('31', 'w3', 'practice');
    const rows = [ownPractice, ownQualifying, race, alone, otherPractice, otherPractice2, otherQualifying];

    const { of } = await read(fakeRepo(rows), rows);
    const members = [ownPractice, ownQualifying, otherPractice, otherPractice2, otherQualifying];
    for (const m of members) expect(of(m)?.open, `${m.sessionUid} open`).toBe(true);
    expect(new Set(members.map((m) => of(m)?.round)).size).toBe(1);
    expect(of(race)).toBeUndefined();
    expect(of(alone)?.open).toBe(false);
    expect(of(alone)?.round).not.toBe(of(ownPractice)?.round);
  });

  it("each slice carries its round (B6FIX, C62 'Rounds'): rounds()'s, whatever the weekend ids, never a weekend id", async () => {
    // a complete race of w2 whose basis names a practice of w1: one round across two weekend ids; a practice of w2 no
    // race names: a round of its own, though it shares the race's weekend id
    const practice = row('11', 'w1', 'practice');
    const race = row('21', 'w2', 'race', { startBasis: { practice: [refOf(practice)], qualifying: null } });
    const alone = row('31', 'w2', 'practice');
    const rows = [practice, race, alone];

    const { set, of } = await read(fakeRepo(rows), rows);
    expect(set.sessions).toHaveLength(3);
    for (const s of set.sessions) expect(s.slice.round, `${s.ref.sessionUid} slice round`).toBe(s.round);
    expect(of(race)?.slice.round).toBe(of(practice)?.slice.round);
    expect(of(alone)?.slice.round).not.toBe(of(race)?.slice.round);
    for (const s of set.sessions) expect(s.slice.round).not.toBe(s.ref.weekendId);
  });

  it('a stale row skipped still joins its round, out of the slices', async () => {
    // the running race names a qualifying that is stale with its recording missing; that qualifying's row names its practice
    const practice = row('11', 'w2', 'practice');
    const qualifying = row('12', 'w2', 'qualifying', { rulesVersion: OLD, recording: 'missing', startBasis: { practice: [refOf(practice)], qualifying: null } });
    const race = row('21', 'w2', 'race', { complete: false, startBasis: { ...NO_BASIS, qualifying: refOf(qualifying) } });
    const alone = row('31', 'w3', 'practice');
    const rows = [practice, qualifying, race, alone];

    const { set, of, skippedOf } = await read(fakeRepo(rows), rows);
    expect(of(qualifying)).toBeUndefined();
    expect(skippedOf(qualifying)?.why).toBe('noRecording');
    expect(of(practice)?.open).toBe(true);
    expect(of(alone)?.open).toBe(false);
    expect(set.sessions).toHaveLength(2);
  });
});

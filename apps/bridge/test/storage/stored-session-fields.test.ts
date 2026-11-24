// Race model Plan 2 P1 (contract change 8; C38, C39, C62, C62c; R56, R69; review H1, M4): a stored session as
// `view.basis` carries it holds its start time and settings from its own stored row and, until M5 puts in the recorded
// one, the association from its slots alone: the track's profile, each slot's team's, each actual compound's the
// session ran, each AI driver's (by the game's driver id); human frames none. The settings: AI difficulty, equal car
// performance and the race's laps as the row stores them; the race-length setting the row's own, so a practice or
// qualifying row reads 'unknown' (R69: it takes a setting only from a linked race, which is not the row's) and
// `view.basis` never depends on what is stored later (C38). A row stored before P1 has no setting: 'unknown'.
// In-memory database (C84).
import { describe, expect, it } from 'vitest';
import { ActualCompound, carKeyOf, known, type SessionBasis } from '@pitwall/domain';
import { openDatabase, type SessionRow } from '../../src/storage/db.ts';
import { StorageWriter } from '../../src/storage/storage-writer.ts';
import { WeekendRepository } from '../../src/storage/weekend-repository.ts';
import { ASTON_14, FERRARI_16, MERCEDES_44, car, keyOf, lap, log, session, slot, stint, type Log } from './records.ts';

function storage() {
  const db = openDatabase(':memory:');
  const writer = new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion: 'unversioned' });
  const put = (row: SessionRow, l: Log = log()) => {
    writer.upsertSession(row);
    writer.writeLog(keyOf(row), l);
    writer.complete(keyOf(row));
  };
  return { db, put };
}

const basisOf = (...rows: SessionRow[]): SessionBasis => ({ practice: rows.map((r) => ({ sessionUid: r.sessionUid, weekendId: r.weekendId })), qualifying: null });

/** The stored session of `row` as `contextOf` gives it, the player FERRARI_16's seat. */
function storedOf(row: SessionRow, l: Log = log()) {
  const { db, put } = storage();
  put(row, l);
  const [s] = new WeekendRepository(db).contextOf(basisOf(row), FERRARI_16).sessions;
  if (s === undefined) throw new Error('not stored');
  return s;
}

/** A race: AI difficulty 95, equal cars off, 28 laps, the short race length; slots: 0 MERCEDES_44 (AI 9), 1 FERRARI_16 (the human player), 2 ASTON_14 (AI 14). */
const RACE = session('R', {
  kind: 'race',
  trackId: 26,
  startedAt: '2026-10-27T22:00:00.000Z',
  settings: { aiDifficulty: 95, equalCarPerformance: false, totalLaps: 28, raceLength: 'short', tyreTemperature: 1 },
  cars: [slot(0, MERCEDES_44, 'Driver Zero', 9), slot(1, FERRARI_16, 'Player'), slot(2, ASTON_14, 'Driver Two', 14)],
});
/** Laps on C3 (game code 18) and a stint on C5 (game code 16). */
const RACE_LOG = log({ laps: [lap(0, 1), lap(1, 1)], stints: [stint(2, 1, { actualCompound: ActualCompound.C5 })] });

describe('#storedSession: start time and settings from the row (contract change 8, review H1)', () => {
  it('startedAt is the row\'s', () => expect(storedOf(RACE, RACE_LOG).startedAt).toBe('2026-10-27T22:00:00.000Z'));

  it('a race row\'s settings: AI difficulty, equal cars, laps and its own race-length setting', () => {
    expect(storedOf(RACE, RACE_LOG).settings).toEqual({ aiDifficulty: known(95, 0), equalCars: known(false, 0), totalLaps: known(28, 0), raceLength: 'short' });
  });

  it('equal car performance on reads true', () => {
    const row = { ...RACE, settings: { ...RACE.settings, equalCarPerformance: true } };
    expect(storedOf(row, RACE_LOG).settings.equalCars).toEqual(known(true, 0));
  });

  it('a row stored without a race-length setting (before P1) reads \'unknown\'', () => {
    const { raceLength: _rl, ...settings } = RACE.settings;
    expect(storedOf({ ...RACE, settings }, RACE_LOG).settings.raceLength).toBe('unknown');
  });

  it('a row stored without AI difficulty, equal cars or laps reads each unknown, never 0 (C3)', () => {
    const s = storedOf(session('R', { kind: 'race', settings: { tyreTemperature: 1 } }), RACE_LOG).settings;
    expect([s.aiDifficulty.known, s.equalCars.known, s.totalLaps.known]).toEqual([false, false, false]);
  });

  it.each(['practice', 'qualifying'] as const)('a %s row reads \'unknown\' whatever its stored setting, so view.basis never depends on what is stored later (C38; R69; review M4)', (kind) => {
    const row = session('P', { kind, settings: { ...RACE.settings, raceLength: 'full' }, cars: RACE.cars });
    expect(storedOf(row, RACE_LOG).settings.raceLength).toBe('unknown');
  });

  it('a practice row\'s other settings are still its own', () => {
    const row = session('P', { kind: 'practice', settings: { aiDifficulty: 80, equalCarPerformance: true, totalLaps: 0, raceLength: 'full' }, cars: RACE.cars });
    expect(storedOf(row, RACE_LOG).settings).toEqual({ aiDifficulty: known(80, 0), equalCars: known(true, 0), totalLaps: known(0, 0), raceLength: 'unknown' });
  });
});

describe('#storedSession: the association from the slots, human frames none (C62, C62c; contract change 8)', () => {
  it('track\'s, each slot\'s team\'s, each compound\'s, each AI driver\'s profile; human frames none', () => {
    expect(storedOf(RACE, RACE_LOG).association).toEqual({
      track: 'track:26',
      car: ['car:0', 'car:1', 'car:4'],
      tyre: { 16: 'tyre:16', 18: 'tyre:18' },
      aiDriver: ['driver:ai:9', null, 'driver:ai:14'],
      humanDriver: [null, null, null],
    });
  });

  it('each slot by its car id: a slot the row holds no car for names no car and no driver', () => {
    const row = { ...RACE, playerCar: car(3), cars: [slot(0, MERCEDES_44, 'Driver Zero', 9), slot(3, FERRARI_16, 'Player')] };
    const a = storedOf(row, RACE_LOG).association;
    expect([a.car[0], a.car[1], a.car[2], a.car[3]]).toEqual(['car:0', null, null, 'car:1']);
    expect([a.aiDriver[0], a.aiDriver[1], a.aiDriver[2], a.aiDriver[3]]).toEqual(['driver:ai:9', null, null, null]);
    expect(a.humanDriver.every((h) => h === null)).toBe(true);
  });

  it('a session that ran no lap or stint names no compound', () => {
    expect(storedOf(RACE, log()).association.tyre).toEqual({});
  });

  it('the association never names a person, even for the player\'s seat', () => {
    const a = storedOf(RACE, RACE_LOG).association;
    expect(JSON.stringify(a)).not.toMatch(/driver:person:/);
    expect(carKeyOf(RACE.cars[1]!.carKey)).toEqual(FERRARI_16);
  });
});

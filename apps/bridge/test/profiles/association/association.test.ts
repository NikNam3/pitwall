// Race model Plan 2 Task M6, the association (C62c, C38; contract change 7; R20, R27; review I3). Pure:
// - `startAssociation`: the track's, each slot's team's, each compound's and each AI driver's one profile; each slot's
//   human role the person the newest naming for its seat named, decision or correction alike, by commit time; none:
//   `null` (unassigned). A naming is by seat only: one on a seat that had no human frames counts too.
// - `finalAssociation`: the correction over the newest association decision per role over the start.
// - `storedStartAssociation`: the snapshot sidecar's start, else the slots with every human role `null`; it takes no
//   naming (a replay sees what the run saw, C38).
import { describe, expect, it } from 'vitest';
import { carId, type Association, type CarKey, type DecisionRecord, type FrameNumber, type ProfileRole, type RunSnapshots } from '@pitwall/domain';
import { finalAssociation, startAssociation, storedStartAssociation, type SeatNaming, type StartSlots } from '../../../src/profiles/association/association.ts';
import type { AssociationCorrection } from '../../../src/profiles/association/corrections.ts';

const SEAT_0: CarKey = { teamId: 3, raceNumber: 1 };
const SEAT_1: CarKey = { teamId: 3, raceNumber: 2 };
const SEAT_2: CarKey = { teamId: 4, raceNumber: 7 };

/** Zandvoort; slot 0 human (team 3, #1), slots 1 and 2 AI drivers 9 and 12; soft and medium. */
const SLOTS: StartSlots = {
  trackId: 26,
  cars: [{ teamId: 3, driverId: null }, { teamId: 3, driverId: 9 }, { teamId: 4, driverId: 12 }],
  compounds: [16, 17],
  aiSlots: [false, true, true],
  carKeys: [SEAT_0, SEAT_1, SEAT_2],
};

/** What every start association of SLOTS holds besides the human roles. */
const IDS = { track: 'track:26', car: ['car:3', 'car:3', 'car:4'], tyre: { 16: 'tyre:16', 17: 'tyre:17' }, aiDriver: [null, 'driver:ai:9', 'driver:ai:12'] };

const naming = (seat: CarKey, profile: string | null, committedAt: string, from: SeatNaming['from'] = 'decision'): SeatNaming => ({ seat, profile, committedAt, from });

describe('startAssociation (C62c, R20, R27)', () => {
  it('start association: the newest earlier naming for the seat, decision or correction, by commit time', () => {
    const namings = [
      naming(SEAT_0, 'driver:person:late', '2026-11-20T18:00:00.000Z', 'correction'),
      naming(SEAT_0, 'driver:person:early', '2026-11-10T18:00:00.000Z', 'decision'),
      naming(SEAT_0, 'driver:person:middle', '2026-11-15T18:00:00.000Z', 'decision'),
      // another seat's naming never reaches seat 0
      naming({ teamId: 3, raceNumber: 9 }, 'driver:person:other', '2026-11-21T18:00:00.000Z'),
    ];
    expect(startAssociation(SLOTS, namings)).toEqual({ ...IDS, humanDriver: ['driver:person:late', null, null] });
    // a decision made after the correction wins over it
    const later = [...namings, naming(SEAT_0, 'driver:person:newest', '2026-11-22T09:00:00.000Z', 'decision')];
    expect(startAssociation(SLOTS, later).humanDriver[0]).toBe('driver:person:newest');
  });

  it('a newest naming of none leaves the role unassigned', () => {
    const namings = [naming(SEAT_0, 'driver:person:dr', '2026-11-10T18:00:00.000Z'), naming(SEAT_0, null, '2026-11-11T18:00:00.000Z', 'correction')];
    expect(startAssociation(SLOTS, namings).humanDriver[0]).toBeNull();
  });

  it('a naming on a seat that never had human frames counts', () => {
    // seat 2 is AI-driven in this session (and the naming was made for it without any human frames): its human role is named
    const namings = [naming(SEAT_2, 'driver:person:guest', '2026-11-10T18:00:00.000Z', 'correction')];
    expect(startAssociation(SLOTS, namings)).toEqual({ ...IDS, humanDriver: [null, null, 'driver:person:guest'] });
  });

  it('no naming: null, unassigned 1', () => {
    const association = startAssociation(SLOTS, []);
    expect(association).toEqual({ ...IDS, humanDriver: [null, null, null] });
    // one human slot, unassigned
    expect(association.humanDriver.filter((p, slot) => !SLOTS.aiSlots[slot] && p === null)).toHaveLength(1);
  });
});

const decision = (role: ProfileRole, profile: string | null, frame: number): DecisionRecord => ({ kind: 'association', role, profile, frame: frame as FrameNumber });

describe('finalAssociation (C62c)', () => {
  const start: Association = { ...IDS, humanDriver: [null, null, null] };
  const human0: ProfileRole = { kind: 'humanDriver', car: carId(0) };
  const car1: ProfileRole = { kind: 'car', car: carId(1) };

  it('no decision and no correction: the start', () => {
    expect(finalAssociation(start, [], null)).toEqual(start);
  });

  it('the newest association decision per role over the start; other decisions change nothing', () => {
    const decisions: DecisionRecord[] = [
      decision(human0, 'driver:person:a', 10),
      { kind: 'basisChosen', basis: { practice: [], qualifying: null }, frame: 11 as FrameNumber },
      decision(car1, 'car:7', 12),
      decision(human0, 'driver:person:b', 20),
      decision({ kind: 'tyre', compound: 16 }, 'tyre:17', 21),
      decision({ kind: 'track' }, 'track:10', 22),
    ];
    expect(finalAssociation(start, decisions, null)).toEqual({
      track: 'track:10', car: ['car:3', 'car:7', 'car:4'], tyre: { 16: 'tyre:17', 17: 'tyre:17' }, aiDriver: IDS.aiDriver, humanDriver: ['driver:person:b', null, null],
    });
  });

  it('final: correction over decisions over start', () => {
    const decisions = [decision(human0, 'driver:person:a', 10), decision(car1, 'car:7', 12)];
    const correction: AssociationCorrection = {
      session: { sessionUid: '7', weekendId: '1' },
      roles: [
        { role: human0, profile: 'driver:person:corrected', seat: SEAT_0, committedAt: '2026-11-23T10:00:00.000Z' },
        { role: { kind: 'aiDriver', car: carId(2) }, profile: null, seat: null, committedAt: '2026-11-23T10:00:00.000Z' },
      ],
    };
    expect(finalAssociation(start, decisions, correction)).toEqual({
      ...IDS, car: ['car:3', 'car:7', 'car:4'], aiDriver: [null, 'driver:ai:9', null], humanDriver: ['driver:person:corrected', null, null],
    });
  });
});

describe('storedStartAssociation (review I3, C38)', () => {
  const stored = { trackId: SLOTS.trackId, cars: SLOTS.cars, compounds: SLOTS.compounds };

  it("storedStartAssociation takes the snapshot sidecar's start, else the slots with humans none, and never reads a naming", () => {
    const recorded: Association = { ...IDS, humanDriver: ['driver:person:dr', null, null] };
    const snapshots: RunSnapshots = {
      start: 'fp-start',
      startAt: 42,
      snapshots: {
        'fp-start': { fingerprint: 'fp-start', values: {}, start: recorded },
        'fp-later': { fingerprint: 'fp-later', values: {}, start: { ...recorded, humanDriver: ['driver:person:other', null, null] } },
      },
    };
    expect(storedStartAssociation(snapshots, stored)).toEqual(recorded);
    // without a sidecar: the slots' ids, every human role null (the function takes no naming: nothing else can reach it)
    expect(storedStartAssociation(null, stored)).toEqual({ ...IDS, humanDriver: [null, null, null] });
    expect(storedStartAssociation.length).toBe(2);
  });
});

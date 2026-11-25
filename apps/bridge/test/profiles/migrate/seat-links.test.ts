// The seat-link migration's plan (race model Plan 2 Task M13; C62a, C62c; review J5): `planSeatLinks` is pure. One
// person profile per person of `drivers/*.json` (the id `profiles.person.create` gives its display name); per stored
// session one correction for each human-driven seat a link names, committed at the session's start; a seat driven only
// by the AI is no human seat and gets none; each person's excluded sessions become that profile's exclusions, one per
// session (a person file names a feed, a profile a session); a person the map already holds is not created again; two
// persons linked to one seat: it throws, naming the seat and both persons. No file is read or written here.
import { describe, expect, it } from 'vitest';
import { carId, type CarKey, type DriverLink, type DriverPerson, type SessionRef } from '@pitwall/domain';
import { planSeatLinks } from '../../../src/profiles/migrate/seat-links.ts';

const DR_SEAT: CarKey = { teamId: 0, raceNumber: 2 };
const ASYM_SEAT: CarKey = { teamId: 0, raceNumber: 64 };
const AI_SEAT: CarKey = { teamId: 5, raceNumber: 10 };

const link = (seat: CarKey): DriverLink => ({ team: seat.teamId, raceNumber: seat.raceNumber });
const person = (id: string, displayName: string, seats: CarKey[], excluded: DriverPerson['excluded'] = []): DriverPerson =>
  ({ id, displayName, links: seats.map(link), excluded, overrides: {} });

const S1: SessionRef = { sessionUid: '101', weekendId: 'w1' };
const S2: SessionRef = { sessionUid: '102', weekendId: 'w1' };
const S3: SessionRef = { sessionUid: '201', weekendId: 'w2' };
const START_1 = '2026-11-04T19:00:00.000Z';
const START_2 = '2026-11-04T21:00:00.000Z';
const START_3 = '2026-11-11T20:00:00.000Z';

const DR = person('dr', 'DR', [DR_SEAT]);
const ASYM = person('asym', 'Asymetrisch', [ASYM_SEAT]);
const NONE = { persons: {}, corrected: new Set<string>() };

describe('planSeatLinks: the person profiles', () => {
  it('one profile per person, each created, with the id its display name gives (profiles.person.create)', () => {
    const m = planSeatLinks([ASYM, DR], [], NONE);
    expect(m.persons).toHaveLength(2);
    expect(m.persons).toEqual(expect.arrayContaining([
      { from: 'asym', profile: 'driver:person:asymetrisch', created: true },
      { from: 'dr', profile: 'driver:person:dr', created: true },
    ]));
  });

  it('a person the map already holds keeps its profile and is not created again', () => {
    const m = planSeatLinks([ASYM, DR], [], { persons: { dr: 'driver:person:dr' }, corrected: new Set() });
    expect(m.persons).toEqual(expect.arrayContaining([
      { from: 'asym', profile: 'driver:person:asymetrisch', created: true },
      { from: 'dr', profile: 'driver:person:dr', created: false },
    ]));
    expect(m.persons).toHaveLength(2);
  });
});

describe('planSeatLinks: the corrections', () => {
  it("a linked seat's human frames get a correction naming its person, committed at the session's start", () => {
    const sessions = [
      { ref: S1, startedAt: START_1, humanSeats: [ASYM_SEAT, DR_SEAT] },
      { ref: S3, startedAt: START_3, humanSeats: [DR_SEAT] },
    ];
    const m = planSeatLinks([ASYM, DR], sessions, NONE);
    expect(m.corrections).toHaveLength(3);
    expect(m.corrections).toEqual(expect.arrayContaining([
      { session: S1, seat: ASYM_SEAT, profile: 'driver:person:asymetrisch', committedAt: START_1 },
      { session: S1, seat: DR_SEAT, profile: 'driver:person:dr', committedAt: START_1 },
      { session: S3, seat: DR_SEAT, profile: 'driver:person:dr', committedAt: START_3 },
    ]));
  });

  it('a linked seat driven only by the AI is no human seat: it gets none; a human seat no link names gets none either', () => {
    // in S2 Asymetrisch's seat was the AI's only; the human seat 5/10 is linked to nobody
    const sessions = [{ ref: S2, startedAt: START_2, humanSeats: [DR_SEAT, AI_SEAT] }];
    const m = planSeatLinks([ASYM, DR], sessions, NONE);
    expect(m.corrections).toEqual([{ session: S2, seat: DR_SEAT, profile: 'driver:person:dr', committedAt: START_2 }]);
  });

  it("the profile a correction names is the person's mapped one when the map already holds it", () => {
    const m = planSeatLinks([DR], [{ ref: S1, startedAt: START_1, humanSeats: [DR_SEAT] }], { persons: { dr: 'driver:person:dr-2' }, corrected: new Set() });
    expect(m.persons).toEqual([{ from: 'dr', profile: 'driver:person:dr-2', created: false }]);
    expect(m.corrections).toEqual([{ session: S1, seat: DR_SEAT, profile: 'driver:person:dr-2', committedAt: START_1 }]);
  });
});

describe('planSeatLinks: two persons on one seat', () => {
  it('throws, naming the seat and both persons', () => {
    const other = person('lud', 'Lud', [DR_SEAT]);
    let message = '';
    try {
      planSeatLinks([DR, other], [{ ref: S1, startedAt: START_1, humanSeats: [DR_SEAT] }], NONE);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toBe('');
    expect(message).not.toMatch(/not implemented/);
    expect(message).toContain('dr');
    expect(message).toContain('lud');
    // the seat: its team and race number
    expect(message).toMatch(/\b0\b/);
    expect(message).toMatch(/\b2\b/);
  });

  it('throws also when no stored session has that seat', () => {
    expect(() => planSeatLinks([DR, person('lud', 'Lud', [DR_SEAT])], [], NONE)).toThrow(/lud/);
  });
});

describe('planSeatLinks: the exclusions', () => {
  it("each person's excluded sessions become that profile's exclusions, one per session whatever the feed", () => {
    const dr = person('dr', 'DR', [DR_SEAT], [
      { sessionUid: S1.sessionUid, weekendId: S1.weekendId, feedCar: carId(3) },
      { sessionUid: S1.sessionUid, weekendId: S1.weekendId, feedCar: carId(0) },
      { sessionUid: S3.sessionUid, weekendId: S3.weekendId, feedCar: carId(3) },
    ]);
    const m = planSeatLinks([ASYM, dr], [], NONE);
    expect(m.exclusions).toHaveLength(2);
    expect(m.exclusions).toEqual(expect.arrayContaining([
      { profile: 'driver:person:dr', session: S1 },
      { profile: 'driver:person:dr', session: S3 },
    ]));
  });
});

// Race model Plan 2 Task M6, the namings by seat (C62c, C59, C24; contract change 7; R20, R27). `seatNamings(dataDir,
// recordingsDir)` reads every decisions sidecar's association entries of a human role (with the seat and the time the
// bridge recorded) and every correction file's human roles; an entry without a seat (written before Plan 2) names no
// seat. A sidecar is append-only: a decision a flashback voided is still in it and still counts as a naming. An empty
// restart in between (a later session of the seat with no naming) resets nothing. Temp dirs only (C84).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { carId, type CarKey } from '@pitwall/domain';
import { startAssociation, type SeatNaming, type StartSlots } from '../../../src/profiles/association/association.ts';
import { writeCorrection } from '../../../src/profiles/association/corrections.ts';
import { seatNamings } from '../../../src/profiles/association/namings.ts';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'm6-namings-'));
const SEAT: CarKey = { teamId: 3, raceNumber: 1 };
const OTHER: CarKey = { teamId: 4, raceNumber: 7 };
const human = (car: number) => ({ kind: 'humanDriver', car: carId(car) }) as const;

/** Writes `entries` as the decisions sidecar of the recording `name` in `dir`. */
const sidecar = (dir: string, name: string, entries: unknown[]): void => writeFileSync(join(dir, `${name}.pwrec.gz.decisions.json`), `${JSON.stringify(entries, null, 2)}\n`);

/** One slot, human, on SEAT. */
const SLOTS: StartSlots = { trackId: 26, cars: [{ teamId: 3, driverId: null }], compounds: [], aiSlots: [false], carKeys: [SEAT] };

const byTime = (namings: readonly SeatNaming[]): SeatNaming[] => [...namings].sort((a, b) => a.committedAt.localeCompare(b.committedAt));

describe('seatNamings (C62c, R27)', () => {
  it("every sidecar's association entry of a human role and every correction's human role, with seat and time; nothing else", () => {
    const data = tmp();
    const recordings = tmp();
    sidecar(recordings, '2026-11-10_18-00-00_0000000000000007_car00', [
      { recordIndex: 10, decision: { kind: 'association', role: human(0), profile: 'driver:person:dr' }, seat: SEAT, committedAt: '2026-11-10T18:05:00.000Z' },
      // a car role's decision names no person for a seat
      { recordIndex: 11, decision: { kind: 'association', role: { kind: 'car', car: 0 }, profile: 'car:7' } },
      { recordIndex: 12, decision: { kind: 'basisChosen', basis: { practice: [], qualifying: null } } },
      // an entry without a seat (it decodes, C38): it names no seat
      { recordIndex: 13, decision: { kind: 'association', role: human(1), profile: 'driver:person:old' } },
    ]);
    writeCorrection(data, {
      session: { sessionUid: '8', weekendId: '1' },
      roles: [
        { role: human(2), profile: 'driver:person:asym', seat: OTHER, committedAt: '2026-11-12T20:00:00.000Z' },
        { role: { kind: 'track' }, profile: 'track:10', seat: null, committedAt: '2026-11-12T20:00:00.000Z' },
      ],
    });
    expect(byTime(seatNamings(data, recordings))).toEqual([
      { seat: SEAT, profile: 'driver:person:dr', committedAt: '2026-11-10T18:05:00.000Z', from: 'decision' },
      { seat: OTHER, profile: 'driver:person:asym', committedAt: '2026-11-12T20:00:00.000Z', from: 'correction' },
    ]);
  });

  it('no recordings, no corrections: none', () => {
    expect(seatNamings(tmp(), tmp())).toEqual([]);
    expect(seatNamings(join(tmp(), 'missing'), join(tmp(), 'missing'))).toEqual([]);
  });

  it('a voided decision still counts as a naming', () => {
    const data = tmp();
    const recordings = tmp();
    // the live run committed it, then a flashback voided it (C27a): the projection lost it, the append-only sidecar keeps it
    sidecar(recordings, '2026-11-10_18-00-00_0000000000000007_car00', [
      { recordIndex: 500, decision: { kind: 'association', role: human(0), profile: 'driver:person:voided' }, seat: SEAT, committedAt: '2026-11-10T18:30:00.000Z' },
    ]);
    expect(seatNamings(data, recordings)).toEqual([{ seat: SEAT, profile: 'driver:person:voided', committedAt: '2026-11-10T18:30:00.000Z', from: 'decision' }]);
    expect(startAssociation(SLOTS, seatNamings(data, recordings)).humanDriver).toEqual(['driver:person:voided']);
  });

  it('an empty restart in between does not reset it', () => {
    const data = tmp();
    const recordings = tmp();
    sidecar(recordings, '2026-11-10_18-00-00_0000000000000007_car00', [
      { recordIndex: 10, decision: { kind: 'association', role: human(0), profile: 'driver:person:dr' }, seat: SEAT, committedAt: '2026-11-10T18:05:00.000Z' },
    ]);
    // later sessions on the seat with no naming: an empty sidecar, and one with other decisions only
    sidecar(recordings, '2026-11-11_18-00-00_0000000000000008_car00', []);
    sidecar(recordings, '2026-11-12_18-00-00_0000000000000009_car00', [
      { recordIndex: 3, decision: { kind: 'association', role: { kind: 'car', car: 0 }, profile: 'car:3' } },
    ]);
    expect(startAssociation(SLOTS, seatNamings(data, recordings)).humanDriver).toEqual(['driver:person:dr']);
  });

  it('a correction made after a decision wins over it, by time, wherever it lives', () => {
    const data = tmp();
    const recordings = tmp();
    sidecar(recordings, '2026-11-10_18-00-00_0000000000000007_car00', [
      { recordIndex: 10, decision: { kind: 'association', role: human(0), profile: 'driver:person:dr' }, seat: SEAT, committedAt: '2026-11-10T18:05:00.000Z' },
    ]);
    writeCorrection(data, { session: { sessionUid: '7', weekendId: '1' }, roles: [{ role: human(0), profile: 'driver:person:asym', seat: SEAT, committedAt: '2026-11-11T09:00:00.000Z' }] });
    expect(startAssociation(SLOTS, seatNamings(data, recordings)).humanDriver).toEqual(['driver:person:asym']);
    // and an unrelated folder beside the corrections changes nothing
    mkdirSync(join(data, 'profiles', 'driver'), { recursive: true });
    expect(startAssociation(SLOTS, seatNamings(data, recordings)).humanDriver).toEqual(['driver:person:asym']);
  });
});

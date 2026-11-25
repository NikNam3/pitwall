// `pitwall migrate seat-links --data-dir <path> [--apply]` (race model Plan 2 Task M13; C59, C61, C62a, C62c, C84;
// review J1, J4, J5). Every run goes through `main` (the command line as typed) on a temporary data dir the test made:
// S1's `check-data.marker`, today's person files `drivers/*.json`, and a `pitwall.db` holding stored sessions of this
// bridge's rules version, written through the storage writer, each with its car-driver spans (C17) and its recording
// (a header only) in `recordings/`. HOME is another temporary dir, so the default data dir is never the test's.
//
// With `--apply`: one person profile per person (its display name; the old id → profile id map in
// `profiles/migrations/seat-links.json`); one correction per stored session and linked human-driven seat, committed at
// the session's start; an existing correction of that role kept; each person's excluded sessions as that profile's
// exclusions; a second run changes nothing; `drivers/` never changes. It refuses, writing nothing: two persons on one
// seat, a running bridge, no `--data-dir`, the default data dir, a data dir without `check-data.marker`. Without
// `--apply` it prints the plan and writes nothing. After it, `readStoredSlices` reads the person on their role.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { carId, unknown, type CarKey, type DriverPerson, type Profile, type ProfileId, type SessionRef, type SessionUid } from '@pitwall/domain';
import type { CliIo } from '../../src/cli/io.ts';
import { main } from '../../src/cli/pitwall.ts';
import { readCorrection, writeCorrection, type AssociationCorrection } from '../../src/profiles/association/corrections.ts';
import { readStoredSlices } from '../../src/profiles/slices.ts';
import { openDatabase, type SessionRow } from '../../src/storage/db.ts';
import { rulesVersion, SOURCE_ROOT } from '../../src/storage/rules-version.ts';
import { StorageWriter } from '../../src/storage/storage-writer.ts';
import { WeekendRepository } from '../../src/storage/weekend-repository.ts';
import { pwrecHeader } from '../pwrec/helpers.ts';
import { keyOf, lap, log, slot, span } from '../storage/records.ts';

const MARKER = 'check-data.marker';
const LOCK = 'bridge.lock';

const ASYM_SEAT: CarKey = { teamId: 0, raceNumber: 64 };
const DR_SEAT: CarKey = { teamId: 0, raceNumber: 2 };
const AI_SEAT_A: CarKey = { teamId: 5, raceNumber: 10 };
const AI_SEAT_B: CarKey = { teamId: 5, raceNumber: 11 };

/** Car slots of every stored session: 0 Asymetrisch's seat, 1 and 2 the AI's, 3 DR's (the player). */
const CARS = [slot(0, ASYM_SEAT, 'ASYMETRISCH'), slot(1, AI_SEAT_A), slot(2, AI_SEAT_B), slot(3, DR_SEAT, 'DR')];

const PRACTICE: SessionRef = { sessionUid: '101', weekendId: 'w1' };
const RACE: SessionRef = { sessionUid: '102', weekendId: 'w1' };
const PRACTICE_START = '2026-11-04T19:00:00.000Z';
const RACE_START = '2026-11-04T21:00:00.000Z';

const ASYM_PROFILE: ProfileId = 'driver:person:asymetrisch';
const DR_PROFILE: ProfileId = 'driver:person:dr';

const human = (car: number) => ({ kind: 'humanDriver', car: carId(car) }) as const;

let version: string;
beforeAll(async () => {
  version = await rulesVersion(SOURCE_ROOT);
});

let dir: string;
let home: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pitwall-migrate-'));
  home = mkdtempSync(join(tmpdir(), 'pitwall-migrate-home-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

// --- the data dir ---------------------------------------------------------------------------------------------------

/** A person file as today's driver store writes it (`drivers/<id>.json`); `extra` adds raw fields (an old link). */
function writePersonFile(root: string, p: DriverPerson, extraLinks: unknown[] = []): void {
  mkdirSync(join(root, 'drivers'), { recursive: true });
  writeFileSync(join(root, 'drivers', `${p.id}.json`), `${JSON.stringify({ ...p, links: [...p.links, ...extraLinks] }, null, 2)}\n`);
}

const person = (id: string, displayName: string, seats: CarKey[], excluded: DriverPerson['excluded'] = []): DriverPerson =>
  ({ id, displayName, links: seats.map((s) => ({ team: s.teamId, raceNumber: s.raceNumber })), excluded, overrides: {} });

const DR = person('dr', 'DR', [DR_SEAT], [{ sessionUid: RACE.sessionUid, weekendId: RACE.weekendId, feedCar: carId(3) }]);
const ASYM = person('asym', 'Asymetrisch', [ASYM_SEAT]);

/** Who drove each car slot in a stored session: its car-driver span kind over frames 1 to 1000. */
type Drivers = Record<0 | 1 | 2 | 3, 'ai' | 'human'>;

/** One stored session of feed car 3 under this bridge's rules version, complete, with its recording (a header only). */
function storeSession(root: string, ref: SessionRef, kind: SessionRow['kind'], startedAt: string, drivers: Drivers): void {
  mkdirSync(join(root, 'recordings'), { recursive: true });
  const pwrecPath = join(root, 'recordings', `${ref.sessionUid}.pwrec.gz`);
  writeFileSync(pwrecPath, gzipSync(pwrecHeader()));
  const row: SessionRow = {
    sessionUid: ref.sessionUid as SessionUid, weekendId: ref.weekendId, seasonId: 'S1', playerCar: carId(3), teammateCar: null, trackId: 26,
    startedAt, pwrecPath, settings: { tyreTemperature: 1 }, cars: CARS, kind,
  };
  const spans = ([0, 1, 2, 3] as const).map((c, id) => span('car-driver', drivers[c], { id, carId: carId(c), startFrame: 1, endFrame: 1000 }));
  const laps = [0, 1, 2, 3].flatMap((c) => [1, 2, 3].map((n) => lap(c, n, { frame: 300 * n })));
  const db = openDatabase(join(root, 'pitwall.db'));
  try {
    const writer = new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion: version });
    writer.upsertSession(row);
    writer.writeLog(keyOf(row), log({ laps, spans: { 'car-driver': spans } }));
    writer.complete(keyOf(row));
  } finally {
    db.close();
  }
}

/**
 * The check copy: its marker, DR and Asymetrisch's person files, a practice both drove and a race in which Asymetrisch's
 * seat was the AI's only.
 */
function checkData(root: string = dir): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, MARKER), '');
  writePersonFile(root, ASYM);
  writePersonFile(root, DR);
  storeSession(root, PRACTICE, 'practice', PRACTICE_START, { 0: 'human', 1: 'ai', 2: 'ai', 3: 'human' });
  storeSession(root, RACE, 'race', RACE_START, { 0: 'ai', 1: 'ai', 2: 'ai', 3: 'human' });
}

// --- reading it back ------------------------------------------------------------------------------------------------

/** Every file under `root` (relative path → text), the database and its journals left out (SQLite may touch them on open). */
function filesUnder(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (!/\.db(-wal|-shm|-journal)?$/.test(entry.name)) out.set(path, readFileSync(join(root, path), 'utf8'));
    }
  };
  if (existsSync(root)) walk('');
  return out;
}

/** The files of `drivers/` with their text and modification time. */
const driversFiles = (root: string): Map<string, { text: string; mtimeMs: number }> =>
  new Map(readdirSync(join(root, 'drivers')).map((name) => {
    const path = join(root, 'drivers', name);
    return [name, { text: readFileSync(path, 'utf8'), mtimeMs: statSync(path).mtimeMs }];
  }));

const personProfilePath = (root: string, id: ProfileId): string => join(root, 'profiles', 'driver', `${id.replaceAll(':', '_')}.json`);
const readProfile = (root: string, id: ProfileId): Profile => JSON.parse(readFileSync(personProfilePath(root, id), 'utf8')) as Profile;
const mapPath = (root: string): string => join(root, 'profiles', 'migrations', 'seat-links.json');

function io(env: Record<string, string> = {}): CliIo & { outLines: string[]; errLines: string[] } {
  const outLines: string[] = [];
  const errLines: string[] = [];
  return { out: (l) => outLines.push(l), err: (l) => errLines.push(l), env: { HOME: home, PITWALL_WS_PORT: '1', ...env }, signal: new AbortController().signal, outLines, errLines };
}

/** `pitwall migrate seat-links …` with `args`: its exit code and its output. */
async function migrate(args: string[], env: Record<string, string> = {}) {
  const lines = io(env);
  const code = await main(['migrate', 'seat-links', ...args], lines);
  return { code, out: lines.outLines.join('\n'), err: lines.errLines.join('\n') };
}

/** A refusal: a non-zero exit whose error names `what`, not a command or option the CLI does not know. */
function expectRefusal(r: { code: number; err: string }, ...what: string[]): void {
  expect(r.code).not.toBe(0);
  expect(r.err).not.toMatch(/unknown command|Unknown option/);
  for (const w of what) expect(r.err).toContain(w);
}

// --- with --apply ---------------------------------------------------------------------------------------------------

describe('migrate seat-links --apply: the person profiles', () => {
  it('one profile per person, with its display name; the old id → profile id map in profiles/migrations/seat-links.json', async () => {
    checkData();
    const r = await migrate(['--data-dir', dir, '--apply']);
    expect(r.code, r.err).toBe(0);
    expect(readProfile(dir, DR_PROFILE)).toMatchObject({ id: DR_PROFILE, type: 'driver', name: 'DR', createdBy: 'user' });
    expect(readProfile(dir, ASYM_PROFILE)).toMatchObject({ id: ASYM_PROFILE, type: 'driver', name: 'Asymetrisch', createdBy: 'user' });
    const persons = readdirSync(join(dir, 'profiles', 'driver')).filter((n) => n.startsWith('driver_person_'));
    expect(persons.sort()).toEqual(['driver_person_asymetrisch.json', 'driver_person_dr.json']);
    expect(JSON.parse(readFileSync(mapPath(dir), 'utf8'))).toEqual({ asym: ASYM_PROFILE, dr: DR_PROFILE });
  });
});

describe('migrate seat-links --apply: the corrections', () => {
  it("a linked seat's human frames get a correction naming its person, committed at the session's start", async () => {
    checkData();
    expect((await migrate(['--data-dir', dir, '--apply'])).code).toBe(0);
    const practice = readCorrection(dir, PRACTICE);
    expect(practice?.session).toEqual(PRACTICE);
    expect(practice?.roles).toHaveLength(2);
    expect(practice?.roles).toEqual(expect.arrayContaining([
      { role: human(0), profile: ASYM_PROFILE, seat: ASYM_SEAT, committedAt: PRACTICE_START },
      { role: human(3), profile: DR_PROFILE, seat: DR_SEAT, committedAt: PRACTICE_START },
    ]));
  });

  it('a linked seat driven only by the AI gets none', async () => {
    checkData();
    expect((await migrate(['--data-dir', dir, '--apply'])).code).toBe(0);
    // in the race Asymetrisch's seat (car 0) was the AI's only: only DR's seat is corrected
    expect(readCorrection(dir, RACE)?.roles).toEqual([{ role: human(3), profile: DR_PROFILE, seat: DR_SEAT, committedAt: RACE_START }]);
  });

  it('an existing correction of that role is kept (the user\'s own correction wins); the session\'s other roles are added beside it', async () => {
    checkData();
    const own: AssociationCorrection = {
      session: PRACTICE,
      roles: [
        { role: human(3), profile: null, seat: DR_SEAT, committedAt: '2026-11-05T08:00:00.000Z' },
        { role: { kind: 'car', car: carId(1) }, profile: 'car:7', seat: null, committedAt: '2026-11-05T08:00:00.000Z' },
      ],
    };
    writeCorrection(dir, own);
    expect((await migrate(['--data-dir', dir, '--apply'])).code).toBe(0);
    const roles = readCorrection(dir, PRACTICE)?.roles ?? [];
    expect(roles).toHaveLength(3);
    expect(roles).toEqual(expect.arrayContaining([
      ...own.roles,
      { role: human(0), profile: ASYM_PROFILE, seat: ASYM_SEAT, committedAt: PRACTICE_START },
    ]));
  });
});

describe('migrate seat-links --apply: the exclusions', () => {
  it("each person's excluded sessions become that profile's per-profile exclusions", async () => {
    checkData();
    expect((await migrate(['--data-dir', dir, '--apply'])).code).toBe(0);
    expect(readProfile(dir, DR_PROFILE).excluded).toEqual([RACE]);
    expect(readProfile(dir, ASYM_PROFILE).excluded).toEqual([]);
  });
});

describe('migrate seat-links --apply: run twice, drivers/ untouched', () => {
  it('a second run changes nothing', async () => {
    checkData();
    expect((await migrate(['--data-dir', dir, '--apply'])).code).toBe(0);
    const after = filesUnder(dir);
    expect(after.has(`profiles/driver/driver_person_dr.json`)).toBe(true);
    const r = await migrate(['--data-dir', dir, '--apply']);
    expect(r.code, r.err).toBe(0);
    expect(filesUnder(dir)).toEqual(after);
    // no second profile for a person
    expect(readdirSync(join(dir, 'profiles', 'driver')).filter((n) => n.startsWith('driver_person_')).sort()).toEqual(['driver_person_asymetrisch.json', 'driver_person_dr.json']);
  });

  it('drivers/ is unchanged, a person file holding an old link of SP4.3a included', async () => {
    checkData();
    // today's store would rewrite this file without its old link (`loadPersons`): the migration never does
    writePersonFile(dir, person('lud', 'Lud', [AI_SEAT_B]), [{ kind: 'nameAndNumber', name: 'LUD', raceNumber: 11 }]);
    const before = driversFiles(dir);
    expect((await migrate(['--data-dir', dir, '--apply'])).code).toBe(0);
    expect(driversFiles(dir)).toEqual(before);
    expect(existsSync(personProfilePath(dir, 'driver:person:lud'))).toBe(true);
  });
});

describe('migrate seat-links --apply: refusals, nothing written', () => {
  it('two persons on one seat: refused, naming the seat and both persons; nothing written', async () => {
    checkData();
    writePersonFile(dir, person('lud', 'Lud', [DR_SEAT]));
    const before = filesUnder(dir);
    const r = await migrate(['--data-dir', dir, '--apply']);
    expectRefusal(r, 'dr', 'lud');
    expect(r.err).toMatch(/\b2\b/);
    expect(filesUnder(dir)).toEqual(before);
    expect(existsSync(join(dir, 'profiles'))).toBe(false);
  });

  it('beside a bridge it refuses, naming the lock; nothing written', async () => {
    checkData();
    writeFileSync(join(dir, LOCK), `${process.pid}\n`);
    const before = filesUnder(dir);
    const r = await migrate(['--data-dir', dir, '--apply']);
    expectRefusal(r, LOCK);
    expect(filesUnder(dir)).toEqual(before);
    expect(existsSync(join(dir, 'profiles'))).toBe(false);
  });
});

// --- the data dir it takes ------------------------------------------------------------------------------------------

describe('migrate seat-links: which data dir', () => {
  it('without --apply it prints the plan and writes nothing', async () => {
    checkData();
    const before = filesUnder(dir);
    const r = await migrate(['--data-dir', dir]);
    expect(r.code, r.err).toBe(0);
    // the plan: each person with its profile, each corrected session with its seat's profile
    for (const text of ['dr', 'asym', DR_PROFILE, ASYM_PROFILE, PRACTICE.sessionUid, RACE.sessionUid]) expect(r.out).toContain(text);
    expect(filesUnder(dir)).toEqual(before);
    expect(existsSync(join(dir, 'profiles'))).toBe(false);
  });

  it('without --data-dir it refuses, PITWALL_DATA_DIR set to a marked data dir or not; nothing written', async () => {
    checkData();
    const before = filesUnder(dir);
    expectRefusal(await migrate(['--apply'], { PITWALL_DATA_DIR: dir }), '--data-dir');
    expectRefusal(await migrate(['--apply']), '--data-dir');
    expect(filesUnder(dir)).toEqual(before);
    expect(existsSync(join(dir, 'profiles'))).toBe(false);
  });

  it('it refuses the default data dir, even with a marker; nothing written', async () => {
    const defaultDir = join(home, '.local', 'share', 'pitwall');
    checkData(defaultDir);
    const before = filesUnder(defaultDir);
    const r = await migrate(['--data-dir', defaultDir, '--apply']);
    expectRefusal(r, defaultDir);
    expect(filesUnder(defaultDir)).toEqual(before);
    expect(existsSync(join(defaultDir, 'profiles'))).toBe(false);
  });

  it('it refuses a data dir without check-data.marker; nothing written', async () => {
    checkData();
    rmSync(join(dir, MARKER));
    const before = filesUnder(dir);
    const r = await migrate(['--data-dir', dir, '--apply']);
    expectRefusal(r, MARKER);
    expect(filesUnder(dir)).toEqual(before);
    expect(existsSync(join(dir, 'profiles'))).toBe(false);
  });
});

// --- what learning reads afterwards ---------------------------------------------------------------------------------

describe('migrate seat-links: the final association afterwards (C62c, review J5)', () => {
  it('after the migration the final association names the person: readStoredSlices puts their laps on their role', async () => {
    checkData();
    expect((await migrate(['--data-dir', dir, '--apply'])).code).toBe(0);
    const db = openDatabase(join(dir, 'pitwall.db'));
    try {
      const repo = new WeekendRepository(db, { rulesVersion: version });
      const { sessions } = await readStoredSlices({
        repo, weekendIds: repo.weekendIds(), track: () => unknown('notApplicable'), rulesVersion: version, stale: 'skip', dataDir: dir,
      });
      const of = (ref: SessionRef) => sessions.find((s) => s.ref.sessionUid === ref.sessionUid && s.ref.weekendId === ref.weekendId)?.slice;
      const practice = of(PRACTICE);
      const race = of(RACE);
      expect(practice?.association.humanDriver).toEqual([ASYM_PROFILE, null, null, DR_PROFILE]);
      expect(race?.association.humanDriver).toEqual([null, null, null, DR_PROFILE]);
      // DR's laps lie in his human frames: on the role the association names
      const frames = practice?.roleFrames.find((r) => r.car === carId(3))?.human ?? [];
      const drLaps = practice?.projection.laps.filter((l) => l.carId === carId(3)) ?? [];
      expect(drLaps).toHaveLength(3);
      for (const l of drLaps) expect(frames.some((f) => f.from <= l.frame && (f.to === undefined || l.frame < f.to))).toBe(true);
    } finally {
      db.close();
    }
  });
});

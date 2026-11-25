// The seat-link migration (race model Plan 2 Task M13; C62a, C62c; review J1, J5): today's person files
// (`drivers/*.json`: their seat links and excluded sessions) become person profiles, one correction per stored session
// and linked human seat, and per-profile exclusions. `planSeatLinks` decides everything and reads nothing;
// `applySeatLinks` writes what a plan names and nothing else: the person profiles it creates, the old id → profile id
// map (`profiles/migrations/seat-links.json`) and the correction files, each written only when it changes. `drivers/`
// is never written (today's model reads it until Plan 3).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CarId, CarKey, DriverPerson, PersonId, Profile, ProfileId, SessionRef } from '@pitwall/domain';
import { decodeSessionRef, driversDir, isPersonId } from '../../drivers/persons.ts';
import { readCorrection, writeCorrection, type AssociationCorrection } from '../association/corrections.ts';
import { profilePath, profilesDir, writeProfileFile } from '../files.ts';
import { slugOf } from '../validate.ts';

/** What the migration does: the person profiles (created or already mapped), the corrections and the exclusions. */
export type SeatLinkMigration = {
  persons: { from: PersonId; profile: ProfileId; created: boolean }[];
  /** Each created profile's name: its person's display name. */
  names: Record<ProfileId, string>;
  /** `car`: the car slot whose human frames the correction names (its role `humanDriver:<car>`); `applySeatLinks` needs it. */
  corrections: { session: SessionRef; seat: CarKey; profile: ProfileId; committedAt: string; car?: CarId }[];
  exclusions: { profile: ProfileId; session: SessionRef }[];
};

/** A stored session's human seat: its seat and, where known, its car slot (supervisor ruling Q1). */
export type HumanSeat = CarKey & { car?: CarId };

/** What the data dir already holds: the map's persons, the corrected roles (`correctedKey`) and the person-profile ids. */
export type ExistingSeatLinks = { persons: Record<PersonId, ProfileId>; corrected: ReadonlySet<string /* session/role */>; profiles?: ReadonlySet<ProfileId> };

/** The key of a corrected role in `existing.corrected`: `<sessionUid>/<weekendId>/humanDriver:<car>` (ruling Q2; C62c). */
export const correctedKey = (session: SessionRef, car: CarId): string => `${session.sessionUid}/${session.weekendId}/humanDriver:${car}`;

/** `profiles/migrations/seat-links.json`: the old person id → profile id map. */
export const seatLinksMapPath = (dataDir: string): string => join(profilesDir(dataDir), 'migrations', 'seat-links.json');

const seatKey = (s: CarKey): string => `${s.teamId}/${s.raceNumber}`;
const seatName = (s: CarKey): string => `team ${s.teamId} race number ${s.raceNumber}`;
const sessionKey = (s: SessionRef): string => `${s.sessionUid}/${s.weekendId}`;

/** Pure. Throws naming the seat and both persons when two persons link to one seat. */
export function planSeatLinks(
  persons: readonly DriverPerson[],
  sessions: readonly { ref: SessionRef; startedAt: string; humanSeats: readonly HumanSeat[] }[],
  existing: ExistingSeatLinks,
): SeatLinkMigration {
  // every seat to its one person
  const personOfSeat = new Map<string, PersonId>();
  for (const p of persons) {
    for (const link of p.links) {
      const seat = { teamId: link.team, raceNumber: link.raceNumber };
      const holder = personOfSeat.get(seatKey(seat));
      if (holder !== undefined && holder !== p.id) throw new Error(`two persons link to the seat ${seatName(seat)}: "${holder}" and "${p.id}"; unlink one first`);
      personOfSeat.set(seatKey(seat), p.id);
    }
  }

  // every person to its profile: the map's, else a new one by its display name (the store's `-n` rule, ruling Q4)
  const taken = new Set<ProfileId>([...(existing.profiles ?? []), ...Object.values(existing.persons)]);
  const planned: SeatLinkMigration['persons'] = [];
  const profileOf = new Map<PersonId, ProfileId>();
  const names: Record<ProfileId, string> = {};
  for (const p of [...persons].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const mapped = Object.hasOwn(existing.persons, p.id) ? existing.persons[p.id] : undefined;
    if (mapped !== undefined) {
      planned.push({ from: p.id, profile: mapped, created: false });
      profileOf.set(p.id, mapped);
      continue;
    }
    const slug = slugOf(p.displayName);
    if (slug === '') throw new Error(`the person "${p.id}" has no display name with a letter or digit ("${p.displayName}"): a person profile needs one`);
    let id = `driver:person:${slug}`;
    for (let n = 2; taken.has(id); n++) id = `driver:person:${slug}-${n}`;
    taken.add(id);
    planned.push({ from: p.id, profile: id, created: true });
    names[id] = p.displayName.trim();
    profileOf.set(p.id, id);
  }

  // per stored session, each linked human seat whose role no correction names yet
  const corrections: SeatLinkMigration['corrections'] = [];
  for (const s of sessions) {
    for (const human of s.humanSeats) {
      const person = personOfSeat.get(seatKey(human));
      if (person === undefined) continue;
      if (human.car !== undefined && existing.corrected.has(correctedKey(s.ref, human.car))) continue;
      corrections.push({
        session: { sessionUid: s.ref.sessionUid, weekendId: s.ref.weekendId },
        seat: { teamId: human.teamId, raceNumber: human.raceNumber },
        profile: profileOf.get(person) as ProfileId,
        committedAt: s.startedAt,
        ...(human.car !== undefined && { car: human.car }),
      });
    }
  }

  // a created profile carries its person's excluded sessions over, one per session whatever the feed
  const exclusions: SeatLinkMigration['exclusions'] = [];
  for (const p of persons) {
    const entry = planned.find((q) => q.from === p.id);
    if (entry === undefined || !entry.created) continue;
    const seen = new Set<string>();
    for (const e of p.excluded) {
      const session = { sessionUid: e.sessionUid, weekendId: e.weekendId };
      if (seen.has(sessionKey(session))) continue;
      seen.add(sessionKey(session));
      exclusions.push({ profile: entry.profile, session });
    }
  }

  return { persons: planned, names, corrections, exclusions };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One person file's person, its links of SP4.3a (by name or slot) left out; `undefined` when it is no person of its file name. */
function decodePersonFile(raw: unknown, file: string): DriverPerson | undefined {
  if (!isRecord(raw) || typeof raw['id'] !== 'string' || !isPersonId(raw['id']) || `${raw['id']}.json` !== file) return undefined;
  if (typeof raw['displayName'] !== 'string' || !Array.isArray(raw['links']) || !Array.isArray(raw['excluded'])) return undefined;
  const links: DriverPerson['links'] = [];
  for (const l of raw['links'] as unknown[]) {
    if (!isRecord(l)) return undefined;
    if (l['kind'] === 'nameAndNumber' || l['kind'] === 'slot') continue;
    if (!Number.isInteger(l['team']) || !Number.isInteger(l['raceNumber'])) return undefined;
    links.push({ team: l['team'] as number, raceNumber: l['raceNumber'] as number });
  }
  const excluded = (raw['excluded'] as unknown[]).map(decodeSessionRef);
  if (excluded.some((e) => e === undefined)) return undefined;
  return { id: raw['id'], displayName: raw['displayName'], links, excluded: excluded as DriverPerson['excluded'], overrides: {} };
}

/**
 * Every person of `<dataDir>/drivers/*.json`, read only: a file is never rewritten (today's `loadPersons` rewrites one
 * holding an old link; `drivers/` stays as it is until Plan 3). `skipped`: the files that are no person.
 */
export function readPersonFiles(dataDir: string): { persons: DriverPerson[]; skipped: string[] } {
  const dir = driversDir(dataDir);
  if (!existsSync(dir)) return { persons: [], skipped: [] };
  const persons: DriverPerson[] = [];
  const skipped: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('.')).sort()) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch {
      raw = undefined;
    }
    const person = decodePersonFile(raw, file);
    if (person === undefined) skipped.push(join(dir, file));
    else persons.push(person);
  }
  return { persons, skipped };
}

/** The old id → profile id map `applySeatLinks` keeps; `{}` without one. */
export function readSeatLinksMap(dataDir: string): Record<PersonId, ProfileId> {
  const path = seatLinksMapPath(dataDir);
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, 'utf8')) as Record<PersonId, ProfileId>;
}

/** Writes `text` to `path` (temp + rename) unless the file holds it already. */
function writeIfChanged(path: string, text: string): void {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return;
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

/**
 * Writes plan `m`: each created person profile (its display name, its exclusions), the map, then per session its
 * correction file with the plan's roles added beside the roles it holds (a role it holds is kept: the user's own
 * correction wins, C62c). Throws, before writing, for a correction without its car or a created profile's file on disk.
 */
export function applySeatLinks(dataDir: string, m: SeatLinkMigration): void {
  for (const c of m.corrections) if (c.car === undefined) throw new Error(`the correction of ${sessionKey(c.session)} seat ${seatName(c.seat)} names no car: nothing written`);
  for (const p of m.persons) if (p.created && existsSync(profilePath(dataDir, p.profile))) throw new Error(`the profile ${p.profile} exists already: nothing written`);

  for (const p of m.persons) {
    if (!p.created) continue;
    const profile: Profile = {
      id: p.profile, type: 'driver', name: m.names[p.profile] ?? p.from, createdBy: 'user', values: {}, overrides: {},
      excluded: m.exclusions.filter((e) => e.profile === p.profile).map((e) => ({ sessionUid: e.session.sessionUid, weekendId: e.session.weekendId })),
    };
    writeProfileFile(dataDir, profile);
  }

  const map = { ...readSeatLinksMap(dataDir) };
  for (const p of m.persons) map[p.from] = p.profile;
  const sorted = Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  writeIfChanged(seatLinksMapPath(dataDir), `${JSON.stringify(sorted, null, 2)}\n`);

  const bySession = new Map<string, SeatLinkMigration['corrections']>();
  for (const c of m.corrections) bySession.set(sessionKey(c.session), [...(bySession.get(sessionKey(c.session)) ?? []), c]);
  for (const planned of bySession.values()) {
    const session = (planned[0] as SeatLinkMigration['corrections'][number]).session;
    const held: AssociationCorrection = readCorrection(dataDir, session) ?? { session, roles: [] };
    const roles = [...held.roles];
    for (const c of planned) {
      const car = c.car as CarId;
      if (roles.some((r) => r.role.kind === 'humanDriver' && r.role.car === car)) continue;
      roles.push({ role: { kind: 'humanDriver', car }, profile: c.profile, seat: c.seat, committedAt: c.committedAt });
    }
    if (roles.length > held.roles.length) writeCorrection(dataDir, { session: held.session, roles });
  }
}

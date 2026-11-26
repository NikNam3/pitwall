// The profile store (C3, C32, C54, C62a, C62b, C73): the bridge's owner of the profiles in
// `<data dir>/profiles/<type>/<id>.json` (user data) and of the per-session statistics cache. It creates every profile a
// session can name once (no copies; the population profiles and driver defaults included), each by one idempotent
// `ensure`; resolves each value and spread (override, else learned, else declared default); saves a learned value in
// the one profile that holds its entry; flags values stale without dropping them; and loads around a broken file
// without touching it (it resolves to declared defaults and rejects every change until the user fixes it).
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { ProfileAction, ProfilesPreviewRun } from '@pitwall/contracts';
import { profileKindOf, type EntryDeclaration, type EntryKey, type LearnHyper, type Profile, type ProfileId, type ProfileValue, type RatingsFile, type SessionRef, type ValueRef, type ZeroPoint } from '@pitwall/domain';
import type { Logger } from '../log.ts';
import type { AssociationAction } from './association/routing.ts';
import { ACTUAL_COMPOUNDS, declaredValue, defaultName, F1_TEAM_IDS, holds, POPULATION_IDS, type TrackFiles } from './defaults.ts';
import { findProfileFiles, profilePath, profilesDir, typeOfId, writeProfileFile } from './files.ts';
import { isStaleValue, resolveProfile, type ResolvedValue } from './resolve.ts';
import { SqliteStatsCache, type StatsCache } from './stats-cache.ts';
import { actionProblem, overrideKeys, slugOf, validateProfileFile } from './validate.ts';

export type { ResolvedValue } from './resolve.ts';

export type ProfileStoreDeps = {
  entries: readonly EntryDeclaration[];
  tracks: TrackFiles;
  ratings: RatingsFile;
  /** Every track, team and AI driver id the stored sessions name (the weekend repository's `cars` and `sessions` rows). */
  stored: () => { trackIds: number[]; teamIds: number[]; aiDriverIds: number[] };
  /** The zero points in force (F8's `ZERO_POINTS`): a learned value whose `against` names another one, or another reference-set version, is stale. */
  zeroPoints?: readonly ZeroPoint[];
  /** Where a broken profile file is reported, once. */
  log?: Logger;
  /**
   * A test's crash point in `saveRun`'s roll-forward journal (M7; review C6, G4): called after each step; a throw from it
   * stops the save there as a crash would (the save catches nothing, cleans nothing up), and the next `open` recovers.
   */
  saveSteps?: (step: SaveStep) => void;
};

/**
 * `saveRun`'s steps (M7; review C6, G4): the run's profile files staged in `profiles/.run-<fingerprint>/`; the journal
 * `profiles/.commit-<fingerprint>.json` listing them written and fsynced; each file renamed into `profiles/` (`renamed`:
 * how many so far); the journal and the staging folder deleted.
 */
export type SaveStep = { step: 'staged' } | { step: 'journaled' } | { step: 'renamed'; count: number } | { step: 'done' };

/** The newest saved run (M7): its fingerprint, hyperparameters and game version, what staleness compares with (math §9.3; R22, R25a). */
export type LastRun = { fingerprint: string; hyper: LearnHyper; gameVersion: string | null; sessions: SessionRef[]; savedAt: string };

/** The learning route (M7's `LearnService`): `apply` hands it every valid `profiles.learn.preview`; without one it answers `notYet`. */
export type LearnRoute = (action: Extract<ProfileAction, { kind: 'profiles.learn.preview' }>) => { ok: true } | { ok: false; reason: string };

/** A session's slots as its start names them: the profiles `ensureFor` makes sure exist. */
export type SessionProfiles = { trackId: number; teamIds: readonly number[]; aiDriverIds: readonly number[]; compounds: readonly number[] };

const OK = { ok: true } as const;
const NOT_YET = { ok: false, reason: 'notYet' } as const;

/** The newest saved run's file (M7): beside `profiles/`, never inside it (only profile folders live there). */
const lastRunPath = (dataDir: string): string => join(dataDir, 'profiles-last-run.json');
const stagingDir = (dataDir: string, fingerprint: string): string => join(profilesDir(dataDir), `.run-${fingerprint}`);
const journalPath = (dataDir: string, fingerprint: string): string => join(profilesDir(dataDir), `.commit-${fingerprint}.json`);

/** `saveRun`'s journal: the staged files (relative to the staging folder and to `profiles/`) and the run it records. */
type Journal = { fingerprint: string; files: string[]; lastRun: LastRun };

/** Writes `text` to `path` whole: a temporary file, fsynced, then renamed. */
function writeDurable(path: string, text: string): void {
  const temporary = `${path}.tmp`;
  const fd = openSync(temporary, 'w');
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
}

type LearnedSource = Extract<ProfileValue['source'], { kind: 'learned' }>;

const emptyProfile =(id: ProfileId, name: string, createdBy: Profile['createdBy']): Profile => ({
  id, type: typeOfId(id) as Profile['type'], name, createdBy, values: {}, overrides: {}, excluded: [],
});

const sameSession = (a: { sessionUid: string; weekendId: string }, b: { sessionUid: string; weekendId: string }): boolean =>
  a.sessionUid === b.sessionUid && a.weekendId === b.weekendId;

export class ProfileStore {
  readonly #dataDir: string;
  readonly #deps: ProfileStoreDeps;
  readonly #cache: SqliteStatsCache;
  /** Every profile by id, as its file holds it; a broken file's profile is an empty one, never written. */
  readonly #profiles = new Map<ProfileId, Profile>();
  /** The profiles whose file is broken: they resolve to declared defaults and take no change (Review focus 1). */
  readonly #broken = new Set<ProfileId>();
  readonly #listeners = new Set<(ids: ProfileId[]) => void>();
  /** The association actions' route (`routeAssociations`); none: they answer `notYet`. */
  #associationRoute: ((action: AssociationAction) => { ok: true } | { ok: false; reason: string }) | undefined;
  /** The learning route (`routeLearning`); none: both learning actions answer `notYet`. */
  #learnRoute: LearnRoute | undefined;
  /** Counts every change of the store (any profile written): a held preview of an older count is stale. */
  #generation = 0;
  /** The held preview (`holdPreview`) and the store's change count when it was held. */
  #held: { run: ProfilesPreviewRun; generation: number } | undefined;
  #lastRun: LastRun | null = null;
  #closed = false;

  readonly stats: StatsCache;

  private constructor(dataDir: string, deps: ProfileStoreDeps) {
    this.#dataDir = dataDir;
    this.#deps = deps;
    mkdirSync(profilesDir(dataDir), { recursive: true });
    this.#cache = new SqliteStatsCache(dataDir);
    this.stats = this.#cache;
  }

  /**
   * Loads every profile file (a broken one reported once and left untouched) and creates every default profile not on
   * disk yet: every track with a track file or seen in storage, the F1 teams and every team seen in storage, the actual
   * compounds, every AI driver in the ratings file or seen in storage, the four population profiles and driver defaults.
   */
  static open(dataDir: string, deps: ProfileStoreDeps): ProfileStore {
    const store = new ProfileStore(dataDir, deps);
    try {
      store.#recover();
      store.#load();
      store.#lastRun = store.#readLastRun();
      const stored = deps.stored();
      store.#ensure([
        ...[...deps.tracks.ids(), ...stored.trackIds].map((id) => `track:${id}`),
        ...[...F1_TEAM_IDS, ...stored.teamIds].map((id) => `car:${id}`),
        ...ACTUAL_COMPOUNDS.map((id) => `tyre:${id}`),
        ...[...Object.keys(deps.ratings.drivers).map(Number), ...stored.aiDriverIds].map((id) => `driver:ai:${id}`),
        ...POPULATION_IDS,
      ]);
      return store;
    } catch (error) {
      store.close();
      throw error;
    }
  }

  /** Every profile in id order. */
  list(): Profile[] {
    return [...this.#profiles.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((p) => structuredClone(p));
  }

  /** Every declared entry. */
  entries(): readonly EntryDeclaration[] {
    return this.#deps.entries;
  }

  /** Every value of every entry profile `id` holds, resolved (C62a); throws for an id no profile has. */
  resolved(id: ProfileId): Record<EntryKey, ResolvedValue> {
    this.#profile(id);
    return resolveProfile(id, { entries: this.#deps.entries, zeroPoints: this.#deps.zeroPoints, declared: (entry, of) => declaredValue(entry, of, this.#deps), profile: (of) => this.#profile(of) });
  }

  /** Entry `key`'s declared default in profile `id` (C62a, C62b); undefined where no entry of that key is held there. */
  declared(id: ProfileId, key: EntryKey): ProfileValue | undefined {
    const entry = this.#deps.entries.find((e) => e.key === key);
    return entry === undefined || !holds(entry, id) ? undefined : declaredValue(entry, id, this.#deps);
  }

  /** Every profile's resolved values, without what they came from: what a run snapshot is built from. */
  resolvedAll(): Record<ProfileId, Record<EntryKey, ProfileValue>> {
    const all: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
    for (const id of this.#profiles.keys()) {
      all[id] = Object.fromEntries(Object.entries(this.resolved(id)).map(([key, { resolvedFrom: _from, ...value }]) => [key, value]));
    }
    return all;
  }

  /** How many of profile `id`'s learned values are stale (flagged, or learned against other zero points). */
  staleCount(id: ProfileId): number {
    return Object.values(this.#profile(id).values).filter((v) => isStaleValue(v, this.#deps.zeroPoints)).length;
  }

  /**
   * Applies one profile uiAction (C73): an invalid one is rejected with a reason and changes nothing; a valid
   * association action goes to its route (`routeAssociations`; `notYet` without one); a learning action answers `notYet`.
   */
  apply(action: ProfileAction): { ok: true } | { ok: false; reason: string } {
    const problem = actionProblem(action, { entries: this.#deps.entries, exists: (id) => this.#profiles.has(id), broken: (id) => this.#broken.has(id) });
    if (problem !== undefined) return { ok: false, reason: problem };
    switch (action.kind) {
      case 'profiles.learn.preview':
        return this.#learnRoute?.(action) ?? NOT_YET;
      case 'profiles.learn.save': {
        if (this.#learnRoute === undefined) return NOT_YET;
        try {
          this.saveRun(action.preview);
          return OK;
        } catch (error) {
          return { ok: false, reason: error instanceof Error ? error.message : String(error) };
        }
      }
      case 'profiles.association.set':
      case 'profiles.association.correct':
        return this.#associationRoute?.(action) ?? NOT_YET;
      case 'profiles.person.create': {
        const slug = slugOf(action.name);
        let id = `driver:person:${slug}`;
        for (let n = 2; this.#profiles.has(id); n++) id = `driver:person:${slug}-${n}`;
        this.#write(emptyProfile(id, action.name.trim(), 'user'));
        break;
      }
      case 'profiles.override.set': {
        const profile = this.#profile(action.profile);
        const override = { ...(action.value !== undefined && { value: action.value }), ...(action.total !== undefined && { total: action.total }), note: action.note };
        // a per-setting entry's shared key sets every copy too (Q6 A); a copy key sets that copy only
        const overrides = { ...profile.overrides };
        for (const key of overrideKeys(this.#deps.entries, action.profile, action.key)) overrides[key] = { ...override };
        this.#write({ ...profile, overrides });
        break;
      }
      case 'profiles.override.clear': {
        const profile = this.#profile(action.profile);
        // the inverse of set (Q7): the shared key clears every copy too; a copy key that copy only
        const keys = overrideKeys(this.#deps.entries, action.profile, action.key).filter((k) => Object.hasOwn(profile.overrides, k));
        if (keys.length === 0) return OK;
        const overrides = Object.fromEntries(Object.entries(profile.overrides).filter(([k]) => !keys.includes(k)));
        this.#write({ ...profile, overrides });
        break;
      }
      case 'profiles.exclude': {
        const profile = this.#profile(action.profile);
        if (profile.excluded.some((s) => sameSession(s, action.session))) return OK;
        this.#write({ ...profile, excluded: [...profile.excluded, { sessionUid: action.session.sessionUid, weekendId: action.session.weekendId }] });
        break;
      }
      case 'profiles.include': {
        const profile = this.#profile(action.profile);
        if (!profile.excluded.some((s) => sameSession(s, action.session))) return OK;
        this.#write({ ...profile, excluded: profile.excluded.filter((s) => !sameSession(s, action.session)) });
        break;
      }
      default:
        return NOT_YET;
    }
    return OK;
  }

  /**
   * Saves learned values into profile `id` (M7): every key must be one the profile holds (a population entry only in its
   * holder, an each-entry in its own profile), every value well-formed and within range; else it throws and saves nothing.
   */
  saveLearned(id: ProfileId, values: Record<EntryKey, ProfileValue>): void {
    const profile = this.#profile(id);
    if (this.#broken.has(id)) throw new Error(`the file of ${id} is broken: nothing saved`);
    const next: Profile = { ...profile, values: { ...profile.values, ...values } };
    const checked = validateProfileFile(next, id, this.#deps.entries);
    if (!checked.ok) throw new Error(`learned values not saved in ${id}: ${checked.errors.join('; ')}`);
    this.#write(next);
  }

  /** Flags every learned value whose used-value fingerprints include a changed one stale (math §9.3); never drops it. Returns how many it flagged. */
  markStale(changedFingerprints: ReadonlySet<string>): number {
    return this.#flagStale((source) => Object.values(source.used).some((fp) => changedFingerprints.has(fp)));
  }

  /**
   * Flags every learned value resting on stored session `ref` (its `source.sessions` names it) stale (math §9.3: its
   * association corrected); never drops it. Returns how many it flagged.
   */
  markStaleFrom(ref: SessionRef): number {
    return this.#flagStale((source) => source.sessions.some((s) => sameSession(s.ref, ref)));
  }

  /**
   * The association actions' route (C62c, C76; M6's `AssociationRouting.apply`): `apply` hands it every valid
   * `profiles.association.set|correct` and answers with its answer; without one they answer `notYet`.
   */
  routeAssociations(route: (action: AssociationAction) => { ok: true } | { ok: false; reason: string }): void {
    this.#associationRoute = route;
  }

  /**
   * The learning route (M7): `apply` hands it every valid `profiles.learn.preview` and answers with its answer; without
   * one the action answers `notYet`.
   */
  routeLearning(route: LearnRoute): void {
    this.#learnRoute = route;
  }

  /**
   * Holds a learning preview (M7; R37) that a `saveRun` may name by its fingerprint: its `profiles[*].next` values. It
   * stays saveable until the next change of the store (any profile written, a stale flag included); then a save of it is
   * refused as stale. A newer preview replaces it.
   */
  holdPreview(run: ProfilesPreviewRun): void {
    this.#held = { run: structuredClone(run), generation: this.#generation };
  }

  /**
   * Saves every profile of the held preview `preview` all or none (R33, R37), by a roll-forward journal (review C6, G4):
   * stage the run's profile files in `profiles/.run-<fingerprint>/`; write `profiles/.commit-<fingerprint>.json` listing
   * them, fsync; rename file by file into `profiles/`; delete the journal and the staging folder. Only the run's profile
   * files are touched. Records the run as the newest (`lastRun`). Throws, saving nothing, when no held preview has that
   * fingerprint, when it is stale (a store change since), or when any of its values is invalid or its profile's file broken.
   */
  saveRun(preview: string): void {
    const held = this.#held;
    if (held === undefined || held.run.fingerprint !== preview) throw new Error(`no learning preview ${preview} held: nothing saved`);
    if (held.generation !== this.#generation) throw new Error(`the learning preview ${preview} is stale (the profiles changed since): nothing saved; learn again`);
    const run = held.run;
    // every profile of the run checked first: one that cannot take its values saves nothing (R33)
    const next: Profile[] = [];
    for (const [id, p] of Object.entries(run.profiles)) {
      if (Object.keys(p.next).length === 0) continue;
      if (this.#broken.has(id)) throw new Error(`the file of ${id} is broken: nothing saved`);
      const base = this.#profiles.get(id) ?? emptyProfile(id, defaultName(id, this.#deps), 'pitwall');
      const profile: Profile = { ...base, values: { ...base.values, ...p.next } };
      const checked = validateProfileFile(profile, id, this.#deps.entries);
      if (!checked.ok) throw new Error(`learned values of ${id} not valid: ${checked.errors.join('; ')}; nothing saved`);
      next.push(profile);
    }
    const sessions = run.sessions.used.map((s) => ({ sessionUid: s.sessionUid, weekendId: s.weekendId }));
    const lastRun: LastRun = { fingerprint: run.fingerprint, hyper: run.hyper, gameVersion: gameVersionOf(run), sessions, savedAt: new Date().toISOString() };

    // 1. stage the run's profile files
    const staging = stagingDir(this.#dataDir, run.fingerprint);
    rmSync(staging, { recursive: true, force: true });
    const files: string[] = [];
    for (const profile of next) {
      const rel = relative(profilesDir(this.#dataDir), profilePath(this.#dataDir, profile.id));
      mkdirSync(dirname(join(staging, rel)), { recursive: true });
      writeFileSync(join(staging, rel), `${JSON.stringify(profile, null, 2)}\n`);
      files.push(rel);
    }
    this.#deps.saveSteps?.({ step: 'staged' });
    // 2. the journal, fsynced: from here on the save rolls forward
    const journal: Journal = { fingerprint: run.fingerprint, files, lastRun };
    writeDurable(journalPath(this.#dataDir, run.fingerprint), JSON.stringify(journal));
    this.#deps.saveSteps?.({ step: 'journaled' });
    // 3., 4. file by file into `profiles/`, then the journal and the staging folder deleted
    this.#rollForward(journal);
    for (const profile of next) this.#profiles.set(profile.id, profile);
    this.#lastRun = lastRun;
    this.#held = undefined;
    this.#generation++;
    this.#notify(next.map((p) => p.id));
  }

  /** The newest saved run (M7), kept across restarts; null before the first save. */
  lastRun(): LastRun | null {
    return this.#lastRun === null ? null : structuredClone(this.#lastRun);
  }

  /**
   * Flags each learned value of `refs` not stale yet (M7: what the learning's staleness found, math §9.3); never drops
   * one. Returns how many it flagged.
   */
  markStaleValues(refs: ReadonlySet<ValueRef>): number {
    if (refs.size === 0) return 0;
    let flagged = 0;
    const changed: ProfileId[] = [];
    for (const profile of this.#profiles.values()) {
      if (this.#broken.has(profile.id)) continue;
      const values = { ...profile.values };
      let any = false;
      for (const [key, value] of Object.entries(values)) {
        if (value.stale || value.source.kind !== 'learned' || !refs.has(`${profile.id}|${key}`)) continue;
        values[key] = { ...value, stale: true };
        any = true;
        flagged++;
      }
      if (any) {
        this.#write({ ...profile, values }, false);
        changed.push(profile.id);
      }
    }
    if (changed.length > 0) this.#notify(changed);
    return flagged;
  }

  /** Steps 3 and 4 of a save (also the recovery of a journal found at open): each staged file still there renamed in, then the run recorded, the journal and the staging folder deleted. */
  #rollForward(journal: Journal): void {
    const staging = stagingDir(this.#dataDir, journal.fingerprint);
    let count = 0;
    for (const rel of journal.files) {
      const from = join(staging, rel);
      if (existsSync(from)) {
        const to = join(profilesDir(this.#dataDir), rel);
        mkdirSync(dirname(to), { recursive: true });
        renameSync(from, to);
      }
      this.#deps.saveSteps?.({ step: 'renamed', count: ++count });
    }
    writeDurable(lastRunPath(this.#dataDir), `${JSON.stringify(journal.lastRun, null, 2)}\n`);
    rmSync(journalPath(this.#dataDir, journal.fingerprint), { force: true });
    rmSync(staging, { recursive: true, force: true });
    this.#deps.saveSteps?.({ step: 'done' });
  }

  /** At open (review C6, G4): a save whose journal is present is finished; a staging folder without one, and a half-written journal, discarded. */
  #recover(): void {
    const dir = profilesDir(this.#dataDir);
    const names = readdirSync(dir);
    for (const name of names) {
      const match = /^\.commit-(.+)\.json$/.exec(name);
      if (match === null) continue;
      let journal: Journal;
      try {
        journal = JSON.parse(readFileSync(join(dir, name), 'utf8')) as Journal;
      } catch (error) {
        this.#deps.log?.warn({ path: join(dir, name), err: error }, 'an unreadable learning journal: discarded');
        rmSync(join(dir, name), { force: true });
        continue;
      }
      this.#rollForward(journal);
    }
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.run-') || (name.startsWith('.commit-') && name.endsWith('.tmp'))) rmSync(join(dir, name), { recursive: true, force: true });
    }
  }

  #readLastRun(): LastRun | null {
    const path = lastRunPath(this.#dataDir);
    if (!existsSync(path)) return null;
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as LastRun;
    } catch (error) {
      this.#deps.log?.warn({ path, err: error }, 'the newest learning run\'s record is unreadable: none kept');
      return null;
    }
  }

  /** Flags every learned value not stale yet whose source `rests` says so; never drops one. Returns how many it flagged. */
  #flagStale(rests: (source: LearnedSource) => boolean): number {
    let flagged = 0;
    const changed: ProfileId[] = [];
    for (const profile of this.#profiles.values()) {
      if (this.#broken.has(profile.id)) continue;
      const values = { ...profile.values };
      let any = false;
      for (const [key, value] of Object.entries(values)) {
        if (value.stale || value.source.kind !== 'learned' || !rests(value.source)) continue;
        values[key] = { ...value, stale: true };
        any = true;
        flagged++;
      }
      if (any) {
        this.#write({ ...profile, values }, false);
        changed.push(profile.id);
      }
    }
    if (changed.length > 0) this.#notify(changed);
    return flagged;
  }

  /** Creates any missing profile a session's slots name (track, teams, AI drivers, compounds); returns the ids it created. */
  ensureFor(session: SessionProfiles): ProfileId[] {
    const created = this.#ensure([
      `track:${session.trackId}`,
      ...session.teamIds.map((id) => `car:${id}`),
      ...session.aiDriverIds.map((id) => `driver:ai:${id}`),
      ...session.compounds.map((id) => `tyre:${id}`),
    ]);
    if (created.length > 0) this.#notify(created);
    return created;
  }

  /** Calls `listener` with the changed profiles' ids after every change; returns the unsubscribe. */
  onChange(listener: (ids: ProfileId[]) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#listeners.clear();
    this.#cache.close();
  }

  #profile(id: ProfileId): Profile {
    const profile = this.#profiles.get(id);
    if (profile === undefined) throw new Error(`no profile ${id}`);
    return profile;
  }

  /** Reads every profile file; a broken one is reported once, kept untouched and stands as an empty profile. */
  #load(): void {
    for (const file of findProfileFiles(this.#dataDir)) {
      if (!isProfileId(file.id)) {
        this.#deps.log?.warn({ path: file.path }, `${file.path} names no profile: ignored`);
        continue;
      }
      let errors: string[];
      try {
        const checked = validateProfileFile(JSON.parse(file.text), file.id, this.#deps.entries);
        if (checked.ok) {
          this.#profiles.set(file.id, checked.profile);
          continue;
        }
        errors = checked.errors;
      } catch (error) {
        errors = [error instanceof Error ? error.message : String(error)];
      }
      this.#deps.log?.warn({ path: file.path, errors }, `profile file ${file.path} is broken: it is left untouched, its profile resolves to declared defaults and takes no change until it is fixed`);
      this.#broken.add(file.id);
      this.#profiles.set(file.id, emptyProfile(file.id, defaultName(file.id, this.#deps), 'pitwall'));
    }
  }


  /** Creates each of `ids` that no profile has yet (one idempotent path for the open and a session start); returns the created. */
  #ensure(ids: readonly ProfileId[]): ProfileId[] {
    const created: ProfileId[] = [];
    for (const id of new Set(ids)) {
      if (this.#profiles.has(id)) continue;
      this.#write(emptyProfile(id, defaultName(id, this.#deps), 'pitwall'), false);
      created.push(id);
    }
    return created;
  }

  /** Writes `profile` to its file and keeps it; tells the listeners unless `notify` is false. */
  #write(profile: Profile, notify = true): void {
    if (this.#broken.has(profile.id)) throw new Error(`the file of ${profile.id} is broken: not written`);
    writeProfileFile(this.#dataDir, profile);
    this.#profiles.set(profile.id, profile);
    this.#generation++;
    if (notify) this.#notify([profile.id]);
  }

  #notify(ids: ProfileId[]): void {
    for (const listener of [...this.#listeners]) listener(ids);
  }
}

/** A learning run's game version: what its learned values record (the run's newest session's, R22); null without one. */
function gameVersionOf(run: ProfilesPreviewRun): string | null {
  for (const p of Object.values(run.profiles)) {
    for (const v of Object.values(p.next)) if (v.source.kind === 'learned') return v.source.gameVersion;
  }
  return null;
}

/** Whether `id` is of a profile form (`profileKindOf` throws for any other). */
function isProfileId(id: ProfileId): boolean {
  try {
    profileKindOf(id);
    return true;
  } catch {
    return false;
  }
}

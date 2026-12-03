// The profile store (race-model Task M4; C3, C32, C54, C62a, C62b, C73, C84): the bridge's owner of the profiles in
// `<data dir>/profiles/<type>/<id>.json`. It creates every default profile once (no copies), the population profiles
// and driver defaults included, and any profile a session names at its start; saves a learned value in the one profile
// that holds its entry; flags values stale without dropping them; loads around a broken file without touching it; and
// publishes `profiles.list` and `profiles.values`. Every test owns a fresh temporary data dir (C84).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProfilesList, ProfilesValues, TopicName } from '@pitwall/contracts';
import { known, type ProfileValue } from '@pitwall/domain';
import type { ValueFor } from '../../src/hub/topic-hub.ts';
import { createLogger } from '../../src/log.ts';
import { publishProfiles } from '../../src/profiles/publish.ts';
import {
  CAR_OFFSET, DEFAULTS_ONLY, ENTRIES, EXPECTED_IDS, LANE, LANE_TAU, NO_FILE_TRACK, STOP, STOP_TAU, ZANDVOORT_LANE_MS,
  learned, opener, profileFiles, profileJson, profilePath, readProfileFile, tempDataDir,
} from './support.ts';

const stores = opener();
afterEach(() => stores.closeAll());

const ids = (store: { list(): { id: string }[] }): string[] => store.list().map((p) => p.id).sort();

describe('open: the default profiles', () => {
  it('open creates each default once, the four population profiles and driver defaults included; a second open creates none', () => {
    const dir = tempDataDir();
    const first = stores.open(dir);
    expect(ids(first)).toEqual([...EXPECTED_IDS].sort());
    expect(new Set(ids(first)).size).toBe(first.list().length);
    for (const id of EXPECTED_IDS) expect(existsSync(profilePath(dir, id)), id).toBe(true);
    for (const id of ['track:population', 'car:population', 'tyre:population', 'driver:ai-population', 'driver:defaults']) {
      const profile = first.list().find((p) => p.id === id);
      expect(profile?.createdBy).toBe('pitwall');
      expect(profile?.type).toBe(id.split(':')[0]);
    }
    expect(first.apply({ kind: 'profiles.override.set', profile: 'car:0', key: CAR_OFFSET.key, value: 0.002, note: 'kept' })).toEqual({ ok: true });
    first.close();

    const before = profileFiles(dir);
    const second = stores.open(dir);
    expect(ids(second)).toEqual([...EXPECTED_IDS].sort());
    expect(profileFiles(dir)).toEqual(before);
    expect(second.resolved('car:0')[CAR_OFFSET.key]?.value).toEqual(known(0.002, 0));
  });

  it('a team id beyond 0–9 seen in storage gets a car profile on open', () => {
    const store = stores.open(tempDataDir(), { stored: () => ({ trackIds: [], teamIds: [104, 41], aiDriverIds: [] }) });
    expect(ids(store)).toContain('car:104');
    expect(ids(store)).toContain('car:41');
    expect(store.list().find((p) => p.id === 'car:104')?.type).toBe('car');
  });

  it('every profile the store creates is created by pitwall; persons only by the user', () => {
    const store = stores.open(tempDataDir());
    expect(store.list().every((p) => p.createdBy === 'pitwall')).toBe(true);
    expect(ids(store).some((id) => id.startsWith('driver:person:'))).toBe(false);
  });
});

describe('ensureFor: a session start names a profile never seen', () => {
  it('ensureFor creates a profile for a team, track or AI driver never seen, once; a second call creates none', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    const changed = vi.fn();
    store.onChange(changed);
    const session = { trackId: 77, teamIds: [0, 120], aiDriverIds: [3, 200], compounds: [16, 23] };
    const created = store.ensureFor(session);
    expect([...created].sort()).toEqual(['car:120', 'driver:ai:200', 'track:77', 'tyre:23']);
    for (const id of created) expect(existsSync(profilePath(dir, id)), id).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect([...(changed.mock.calls[0]?.[0] as string[])].sort()).toEqual([...created].sort());

    expect(store.ensureFor(session)).toEqual([]);
    expect(ids(store).filter((id) => id === 'car:120')).toHaveLength(1);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('an id that open already created from storage is not created again by ensureFor', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    expect(ids(store)).toContain('car:104');
    expect(store.apply({ kind: 'profiles.override.set', profile: 'car:104', key: CAR_OFFSET.key, value: 0.01, note: 'My Team' })).toEqual({ ok: true });
    const before = readFileSync(profilePath(dir, 'car:104'), 'utf8');
    expect(store.ensureFor({ trackId: NO_FILE_TRACK, teamIds: [104], aiDriverIds: [150], compounds: [18] })).toEqual([]);
    expect(readFileSync(profilePath(dir, 'car:104'), 'utf8')).toBe(before);
    expect(store.resolved('car:104')[CAR_OFFSET.key]?.value).toEqual(known(0.01, 0));
  });
});

describe('where a value is saved', () => {
  it('a population entry resolves and is saved only in its holder', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    expect(store.resolved('track:population')[LANE_TAU.key]).toBeDefined();
    for (const id of ['track:26', 'track:10', 'track:99']) expect(store.resolved(id)[LANE_TAU.key], id).toBeUndefined();
    expect(store.resolved('driver:ai-population')[STOP_TAU.key]).toBeDefined();
    // driver:defaults holds it too: holds() reads `holders` (R61, review K9; race model Plan 2 P1); no driver below does
    expect(store.resolved('driver:defaults')[STOP_TAU.key]).toBeDefined();
    for (const id of ['driver:ai:0', 'driver:ai:3']) expect(store.resolved(id)[STOP_TAU.key], id).toBeUndefined();

    const tau = learned(1200, 300);
    store.saveLearned('track:population', { [LANE_TAU.key]: tau });
    expect(store.resolved('track:population')[LANE_TAU.key]).toEqual({ ...tau, resolvedFrom: 'learned' });
    expect(readProfileFile(dir, 'track:population').values[LANE_TAU.key]).toEqual(tau);
    expect(readProfileFile(dir, 'track:26').values[LANE_TAU.key]).toBeUndefined();
    expect(() => store.saveLearned('track:26', { [LANE_TAU.key]: tau })).toThrow();
    expect(readProfileFile(dir, 'track:26').values[LANE_TAU.key]).toBeUndefined();
  });

  it('a population entry of driver defaults and one of the AI driver population are saved separately, and saving one leaves the other unchanged', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    const aiBefore = store.resolved('driver:ai-population')[STOP_TAU.key];
    const human = learned(700, 400);
    store.saveLearned('driver:defaults', { [DEFAULTS_ONLY.key]: human });
    expect(store.resolved('driver:defaults')[DEFAULTS_ONLY.key]).toEqual({ ...human, resolvedFrom: 'learned' });
    expect(store.resolved('driver:ai-population')[STOP_TAU.key]).toEqual(aiBefore);
    expect(readProfileFile(dir, 'driver:ai-population').values).toEqual({});

    const ai = learned(150, 60);
    store.saveLearned('driver:ai-population', { [STOP_TAU.key]: ai });
    expect(store.resolved('driver:ai-population')[STOP_TAU.key]).toEqual({ ...ai, resolvedFrom: 'learned' });
    expect(store.resolved('driver:defaults')[DEFAULTS_ONLY.key]).toEqual({ ...human, resolvedFrom: 'learned' });
    expect(readProfileFile(dir, 'driver:defaults').values).toEqual({ [DEFAULTS_ONLY.key]: human });
    expect(readProfileFile(dir, 'driver:ai-population').values).toEqual({ [STOP_TAU.key]: ai });
  });

  it('an each-entry is saved in its own profile only', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    const lane = learned(18_000, 400);
    store.saveLearned('track:26', { [LANE.key]: lane });
    expect(store.resolved('track:26')[LANE.key]).toEqual({ ...lane, resolvedFrom: 'learned' });
    expect(store.resolved('track:10')[LANE.key]?.resolvedFrom).toBe('declared');
    expect(store.resolved('track:population')[LANE.key]?.resolvedFrom).toBe('declared');
    expect(readProfileFile(dir, 'track:10').values).toEqual({});
    expect(readProfileFile(dir, 'track:population').values).toEqual({});
    expect(() => store.saveLearned('car:0', { [LANE.key]: lane })).toThrow();
    expect(readProfileFile(dir, 'car:0').values).toEqual({});
  });

  it('a learned value survives a reopen', () => {
    const dir = tempDataDir();
    const lane = learned(18_000, 400);
    stores.open(dir).saveLearned('track:26', { [LANE.key]: lane });
    stores.closeAll();
    expect(stores.open(dir).resolved('track:26')[LANE.key]).toEqual({ ...lane, resolvedFrom: 'learned' });
  });
});

describe('persons', () => {
  it('person.create makes `driver:person:<slug>`, a second with the same name gets `-2`', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    expect(store.apply({ kind: 'profiles.person.create', name: 'DR' })).toEqual({ ok: true });
    expect(store.apply({ kind: 'profiles.person.create', name: 'DR' })).toEqual({ ok: true });
    const persons = store.list().filter((p) => p.id.startsWith('driver:person:'));
    expect(persons.map((p) => p.id).sort()).toEqual(['driver:person:dr', 'driver:person:dr-2']);
    for (const person of persons) {
      expect(person).toMatchObject({ type: 'driver', name: 'DR', createdBy: 'user' });
      expect(existsSync(profilePath(dir, person.id))).toBe(true);
    }
    expect(store.resolved('driver:person:dr')[STOP.key]?.resolvedFrom).toBe('declared');
    stores.closeAll();
    expect(ids(stores.open(dir))).toContain('driver:person:dr-2');
  });
});

describe('a broken file (Review focus 1)', () => {
  const BROKEN = {
    'bad JSON': '{ "id": "track:26", ',
    'an unknown key': JSON.stringify(profileJson('track:26', { 'no-such.entry': learned(1, 1) })),
    'a value outside its range': JSON.stringify(profileJson('track:26', { [LANE.key]: learned(999_999, 1) })),
  };

  it.each(Object.entries(BROKEN))('a broken file (%s): other profiles load, the file stays untouched, the profile resolves to declared defaults', (_case, text) => {
    const dir = tempDataDir();
    const broken = profilePath(dir, 'track:26');
    mkdirSync(dirname(broken), { recursive: true });
    writeFileSync(broken, text);
    const good = learned(19_000, 500);
    writeFileSync(profilePath(dir, 'track:10'), JSON.stringify(profileJson('track:10', { [LANE.key]: good })));
    const lines: string[] = [];
    const log = createLogger({ level: 'warn', destination: { write: (line: string) => void lines.push(line) } });

    const store = stores.open(dir, { log });
    expect(ids(store)).toEqual([...EXPECTED_IDS].sort());
    expect(store.resolved('track:10')[LANE.key]).toEqual({ ...good, resolvedFrom: 'learned' });
    expect(store.resolved('track:26')[LANE.key]).toMatchObject({ value: known(ZANDVOORT_LANE_MS, 0), resolvedFrom: 'declared' });
    expect(store.resolved('track:26')[LANE.key]?.total).toBe(1500);
    expect(readFileSync(broken, 'utf8')).toBe(text);

    const rejected = store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, value: 18_000, note: 'over a broken file' });
    expect(rejected.ok).toBe(false);
    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:10', key: LANE.key, value: 18_000, note: 'elsewhere' })).toEqual({ ok: true });
    expect(store.ensureFor({ trackId: 26, teamIds: [], aiDriverIds: [], compounds: [] })).toEqual([]);
    store.close();
    expect(readFileSync(broken, 'utf8')).toBe(text);
    expect(lines.filter((line) => line.includes(broken))).toHaveLength(1);
  });
});

describe('stale values (math §9.3)', () => {
  it('markStale flags only values whose read fingerprints changed', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    const a = learned(18_000, 400, { used: { [`track:population|${LANE_TAU.key}`]: 'fp-a' } });
    const b = learned(19_000, 400, { used: { [`track:population|${LANE_TAU.key}`]: 'fp-b' } });
    store.saveLearned('track:26', { [LANE.key]: a });
    store.saveLearned('track:10', { [LANE.key]: b });
    const changed = vi.fn();
    store.onChange(changed);

    expect(store.markStale(new Set(['fp-a']))).toBe(1);
    expect(store.resolved('track:26')[LANE.key]).toEqual({ ...a, stale: true, resolvedFrom: 'learned' });
    expect(store.resolved('track:10')[LANE.key]).toEqual({ ...b, resolvedFrom: 'learned' });
    expect(changed).toHaveBeenCalledWith(['track:26']);
    expect(store.markStale(new Set(['fp-a']))).toBe(0);
    expect(store.markStale(new Set(['fp-unknown']))).toBe(0);
    stores.closeAll();
    const reopened = stores.open(dir);
    expect(reopened.resolved('track:26')[LANE.key]?.stale).toBe(true);
    expect(reopened.resolved('track:26')[LANE.key]?.value).toEqual(known(18_000, 0));
    expect(reopened.resolved('track:10')[LANE.key]?.stale).toBe(false);
  });

  it('a value learned against another reference-set version is flagged stale (its against differs from the zero points in force)', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    store.saveLearned('car:3', { [CAR_OFFSET.key]: learned(0.004, 0.001, { against: 'car-sum-0@f1-25-teams-2024' }) });
    store.saveLearned('car:4', { [CAR_OFFSET.key]: learned(-0.002, 0.001, { against: 'car-sum-0@f1-25-teams' }) });
    stores.closeAll();
    const reopened = stores.open(dir);
    expect(reopened.resolved('car:3')[CAR_OFFSET.key]).toMatchObject({ value: known(0.004, 0), stale: true, resolvedFrom: 'learned' });
    expect(reopened.resolved('car:4')[CAR_OFFSET.key]).toMatchObject({ value: known(-0.002, 0), stale: false, resolvedFrom: 'learned' });
  });
});

describe('resolvedAll', () => {
  it('holds every profile with the values resolved gives', () => {
    const store = stores.open(tempDataDir());
    store.saveLearned('track:26', { [LANE.key]: learned(18_000, 400) });
    const all = store.resolvedAll();
    expect(Object.keys(all).sort()).toEqual([...EXPECTED_IDS].sort());
    for (const id of Object.keys(all)) {
      const resolved = store.resolved(id);
      expect(Object.keys(all[id] ?? {}).sort(), id).toEqual(Object.keys(resolved).sort());
      for (const [key, value] of Object.entries(all[id] ?? {})) {
        expect(value.value, `${id} ${key}`).toEqual(resolved[key]?.value);
        expect(value.total, `${id} ${key}`).toBe(resolved[key]?.total);
      }
    }
  });
});

describe('publishing (C54, C55)', () => {
  it('publishes profiles.list and profiles.values at once and on every change', () => {
    const store = stores.open(tempDataDir());
    const published = new Map<TopicName, ValueFor[]>();
    const hub = { publishGlobal: (topic: TopicName, valueFor: ValueFor) => void published.set(topic, [...(published.get(topic) ?? []), valueFor]) };
    const stop = publishProfiles(store, hub);
    const latest = <T,>(topic: TopicName): T => {
      const all = published.get(topic) ?? [];
      const last = all[all.length - 1];
      if (last === undefined) throw new Error(`${topic} not published`);
      return last({}) as T;
    };

    const list = latest<ProfilesList>('profiles.list');
    expect(list.profiles.map((p) => p.id).sort()).toEqual([...EXPECTED_IDS].sort());
    expect(list.profiles.every((p) => p.stale === 0)).toBe(true);
    const values = latest<ProfilesValues>('profiles.values');
    expect(values.entries).toEqual(ENTRIES);
    expect(values.byProfile['track:26']?.[LANE.key]).toMatchObject({ value: known(ZANDVOORT_LANE_MS, 0), resolvedFrom: 'declared' });

    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, value: 18_500, note: 'measured' })).toEqual({ ok: true });
    expect(latest<ProfilesValues>('profiles.values').byProfile['track:26']?.[LANE.key]).toMatchObject({ value: known(18_500, 0), resolvedFrom: 'override' });

    store.saveLearned('track:10', { [LANE.key]: learned(19_000, 400, { used: { 'track:10|x': 'fp' } }) });
    store.markStale(new Set(['fp']));
    expect(latest<ProfilesList>('profiles.list').profiles.find((p) => p.id === 'track:10')?.stale).toBe(1);

    expect(store.apply({ kind: 'profiles.person.create', name: 'Asymetrisch' })).toEqual({ ok: true });
    expect(latest<ProfilesList>('profiles.list').profiles.map((p) => p.id)).toContain('driver:person:asymetrisch');

    stop();
    const count = (published.get('profiles.list') ?? []).length;
    store.saveLearned('track:26', { [LANE.key]: learned(18_000, 400) });
    expect((published.get('profiles.list') ?? []).length).toBe(count);
  });
});

describe('the profile file', () => {
  it('holds learned values only; overrides and exclusions in their own fields', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    const session = { sessionUid: '1', weekendId: '2' };
    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, total: 900, note: 'n' })).toEqual({ ok: true });
    expect(store.apply({ kind: 'profiles.exclude', profile: 'track:26', session })).toEqual({ ok: true });
    expect(store.apply({ kind: 'profiles.exclude', profile: 'track:26', session })).toEqual({ ok: true });
    const file = readProfileFile(dir, 'track:26');
    expect(file).toMatchObject({ id: 'track:26', type: 'track', values: {}, overrides: { [LANE.key]: { total: 900, note: 'n' } }, excluded: [session] });
    expect(store.apply({ kind: 'profiles.include', profile: 'track:26', session })).toEqual({ ok: true });
    expect(readProfileFile(dir, 'track:26').excluded).toEqual([]);
    const value: ProfileValue | undefined = file.values[LANE.key];
    expect(value).toBeUndefined();
  });
});

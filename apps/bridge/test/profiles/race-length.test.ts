// Race model Plan 2 P1 (C62a, C86; R61, R68, R74, R76; review K1, K9, L9, M10, N3, N4, N5): the per-setting values the
// entry generator declares (`<key>#<rl>`, their own τs, `<key>.raceLengthBetween` on the population) are held, validate
// and resolve like every declared entry, over the real catalogue. Resolution of every key, per-setting keys included, is
// C62a's three-way rule: override, else learned, else the key's declared default; a parent is never used by resolution
// (P1 review fix 1). A `<key>#<rl>` neither learned nor overridden is its declared default, which the generator made
// R76's at declaration time (the pooled declared value ± √(spread² + declared raceLengthBetween²)): it follows neither a
// learned pooled value nor a learned raceLengthBetween (learning saves R76's value after learning, M7a). The same in the
// store, in the check's `resolvedOf` and so in the run snapshot (`resolvedAll`). `holds()` reads `holders`: a driver
// entry's τ between spread and race-length spread are held by both driver populations. Every test owns a fresh
// temporary data dir (C84).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_ENTRIES, ZERO_POINTS } from '@pitwall/analysis';
import { known, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { holds } from '../../src/profiles/defaults.ts';
import { resolvedOf } from '../../src/profiles/check/resolved.ts';
import { validateProfileFile } from '../../src/profiles/validate.ts';
import { learned, opener, profileJson, profilePath, RATINGS, STOP_TAU, tempDataDir, trackFiles } from './support.ts';

const stores = opener();
afterEach(() => stores.closeAll());

const real = () => stores.open(tempDataDir(), { entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS });
const entry = (key: EntryKey) => {
  const e = ALL_ENTRIES.find((x) => x.key === key);
  if (e === undefined) throw new Error(`the catalogue declares no ${key}`);
  return e;
};
/** The declared default spread of `<key>.raceLengthBetween`. */
const declaredBetween = (key: EntryKey): number => {
  const d = entry(`${key}.raceLengthBetween`).declared;
  if (!('value' in d) || !d.value.known) throw new Error(`no declared ${key}.raceLengthBetween`);
  return d.value.value;
};
/** What a fresh store (nothing learned, nothing overridden) resolves `key` of `id` to: its declared default there. */
const declaredOf = (id: ProfileId, key: EntryKey) => {
  const fresh = stores.open(tempDataDir(), { entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS });
  if (id.startsWith('driver:person:')) fresh.apply({ kind: 'profiles.person.create', name: 'DR' });
  const v = fresh.resolved(id)[key];
  if (v === undefined) throw new Error(`${id} holds no ${key}`);
  return v;
};

describe('holds() reads holders (R61, review K9, N3)', () => {
  it('a driver population entry with holders is held by each of them and by no driver below', () => {
    expect(holds(STOP_TAU, 'driver:ai-population')).toBe(true);
    expect(holds(STOP_TAU, 'driver:defaults')).toBe(true);
    for (const id of ['driver:ai:0', 'driver:person:dr']) expect(holds(STOP_TAU, id), id).toBe(false);
  });

  it("over the catalogue: a driver entry's raceLengthBetween and every τ tauBetween held by both driver populations resolve in both", () => {
    const store = real();
    const ai = store.resolved('driver:ai-population');
    const defaults = store.resolved('driver:defaults');
    expect(ai['driver-pace.raceMode.raceLengthBetween']).toBeDefined();
    expect(defaults['driver-pace.raceMode.raceLengthBetween']).toBeDefined();
    for (const e of ALL_ENTRIES.filter((x) => x.holders !== undefined)) {
      for (const id of e.holders ?? []) expect(store.resolved(id)[e.key], `${id} ${e.key}`).toBeDefined();
    }
  });
});

describe('generated <key>#<rl> entries validate (review K1, N5)', () => {
  const ok = (id: ProfileId, values: Record<EntryKey, ProfileValue>) => validateProfileFile(JSON.parse(JSON.stringify(profileJson(id, values))), id, ALL_ENTRIES).ok;

  it('a track holds fuel.base#<rl> and, kind 1, their own τs; its population their raceLengthBetween', () => {
    expect(ok('track:26', { 'fuel.base#short': learned(1.7, 0.1), 'fuel.base#short.tauRound': learned(0.05, 0.02), 'fuel.base#short.tauSession': learned(0.03, 0.01) })).toBe(true);
    expect(ok('track:population', { 'fuel.base.raceLengthBetween': learned(0.1, 0.05) })).toBe(true);
  });

  it('a driver holds driver-pace.raceMode#<rl>; both driver populations its raceLengthBetween', () => {
    expect(ok('driver:ai:0', { 'driver-pace.raceMode#long': learned(0.01, 0.005) })).toBe(true);
    expect(ok('driver:person:dr', { 'driver-pace.raceMode#long': learned(0.01, 0.005) })).toBe(true);
    expect(ok('driver:ai-population', { 'driver-pace.raceMode.raceLengthBetween': learned(0.004, 0.002) })).toBe(true);
    expect(ok('driver:defaults', { 'driver-pace.raceMode.raceLengthBetween': learned(0.004, 0.002) })).toBe(true);
  });

  it("rejects a raceLengthBetween outside its population, a setting that is none of the six, and a per-setting key of another type", () => {
    expect(ok('track:26', { 'fuel.base.raceLengthBetween': learned(0.1, 0.05) })).toBe(false);
    expect(ok('driver:ai:0', { 'driver-pace.raceMode.raceLengthBetween': learned(0.004, 0.002) })).toBe(false);
    expect(ok('track:26', { 'fuel.base#unknown': learned(1.7, 0.1) })).toBe(false);
    expect(ok('car:0', { 'fuel.base#short': learned(1.7, 0.1) })).toBe(false);
  });
});

describe('every <key>#<rl> resolves override, else learned, else its declared default; resolution reads no parent (C62a; P1 review fix 1)', () => {
  it("nothing learned: its declared default, R76's value at declaration time: the pooled declared value ± √(spread² + declared raceLengthBetween²)", () => {
    const store = real();
    const track = store.resolved('track:26');
    const pooled = track['fuel.base'];
    const got = track['fuel.base#short'];
    expect(got?.resolvedFrom).toBe('declared');
    expect(got?.source.kind).toBe('declared');
    expect(got?.value).toEqual(pooled?.value);
    expect(got?.total).toBeCloseTo(Math.hypot(pooled?.total ?? NaN, declaredBetween('fuel.base')), 6);
  });

  it('a learned pooled value: an unlearned setting keeps its declared default, it never follows its parent', () => {
    const store = real();
    const before = declaredOf('track:26', 'fuel.base#long');
    store.saveLearned('track:26', { 'fuel.base': learned(1.6, 0.05) });
    const track = store.resolved('track:26');
    expect(track['fuel.base']?.value).toEqual(known(1.6, 0));
    expect(track['fuel.base#long']).toEqual(before);
    expect(track['fuel.base#long']?.resolvedFrom).toBe('declared');
  });

  it('a learned population raceLengthBetween changes no unlearned setting', () => {
    const store = real();
    const before = declaredOf('track:26', 'fuel.base#short');
    store.saveLearned('track:26', { 'fuel.base': learned(1.6, 0.05) });
    store.saveLearned('track:population', { 'fuel.base.raceLengthBetween': learned(0.3, 0.1) });
    expect(store.resolved('track:26')['fuel.base#short']).toEqual(before);
  });

  it('an overridden pooled value reaches a setting only as the store writes it to the copy (Q6 A; override-copies.test.ts), never through its parent', () => {
    // ported for M9b: the store now fans a shared override out to every copy, so the copy resolves from its own
    // override; resolution still reads no parent: a pooled override in the file alone (as an old file holds it) changes
    // no unlearned setting
    const store = real();
    const before = declaredOf('track:26', 'fuel.base#medium');
    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: 'fuel.base', value: 2.4, note: 'n' })).toEqual({ ok: true });
    expect(store.resolved('track:26')['fuel.base#medium']).toMatchObject({ value: known(2.4, 0), resolvedFrom: 'override' });
    const dir = tempDataDir();
    const file = profileJson('track:26');
    mkdirSync(dirname(profilePath(dir, 'track:26')), { recursive: true });
    writeFileSync(profilePath(dir, 'track:26'), JSON.stringify({ ...file, overrides: { 'fuel.base': { value: 2.4, note: 'n' } } }));
    const old = stores.open(dir, { entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS });
    expect(old.resolved('track:26')['fuel.base']?.value).toEqual(known(2.4, 0));
    expect(old.resolved('track:26')['fuel.base#medium']).toEqual(before);
  });

  it('a learned setting resolves as itself; an overridden one as its override', () => {
    const store = real();
    const own = learned(1.9, 0.02);
    store.saveLearned('track:26', { 'fuel.base': learned(1.6, 0.05), 'fuel.base#short': own });
    expect(store.resolved('track:26')['fuel.base#short']).toEqual({ ...own, resolvedFrom: 'learned' });
    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: 'fuel.base#long', value: 2.2, note: 'n' })).toEqual({ ok: true });
    expect(store.resolved('track:26')['fuel.base#long']).toMatchObject({ value: known(2.2, 0), resolvedFrom: 'override' });
  });

  it("a driver's unlearned setting keeps its declared default whatever its population's learned raceLengthBetween: an AI driver's and a person's (review N3, N4)", () => {
    const store = real();
    expect(store.apply({ kind: 'profiles.person.create', name: 'DR' })).toEqual({ ok: true });
    const before = { ai: declaredOf('driver:ai:0', 'driver-pace.raceMode#short'), person: declaredOf('driver:person:dr', 'driver-pace.raceMode#short') };
    store.saveLearned('driver:ai-population', { 'driver-pace.raceMode.raceLengthBetween': learned(0.002, 0.001) });
    store.saveLearned('driver:defaults', { 'driver-pace.raceMode.raceLengthBetween': learned(0.008, 0.002) });
    expect(store.resolved('driver:ai:0')['driver-pace.raceMode#short']).toEqual(before.ai);
    expect(store.resolved('driver:person:dr')['driver-pace.raceMode#short']).toEqual(before.person);
    expect(before.ai.resolvedFrom).toBe('declared');
  });

  it('the resolver has no per-setting branch: it reads no parent, no raceLengthBetween and no valueAt', () => {
    const source = readFileSync(new URL('../../src/profiles/resolve.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/valueAt|raceLengthBetween|RACE_LENGTHS|profileAbove/);
  });

  it('the check\'s resolvedOf resolves it the same as the store (one rule)', () => {
    // the check sees a learned pooled value and a learned raceLengthBetween; its unlearned settings stay declared
    const profiles = new Map<ProfileId, ReturnType<typeof profileJson>>([
      ['track:26', profileJson('track:26', { 'fuel.base': learned(1.6, 0.05) })],
      ['track:population', profileJson('track:population', { 'fuel.base.raceLengthBetween': learned(0.3, 0.1) })],
    ]);
    const ids = ['track:26', 'driver:ai:0', 'track:population', 'driver:ai-population', 'driver:defaults'];
    const checked = resolvedOf(ids, profiles, { entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, tracks: trackFiles(), ratings: RATINGS });
    expect(checked['track:26']?.['fuel.base']?.value).toEqual(known(1.6, 0));
    const fresh = real();
    for (const [id, key] of [['track:26', 'fuel.base#short'], ['driver:ai:0', 'driver-pace.raceMode#medium']] as const) {
      expect(checked[id]?.[key]?.value, `${id} ${key}`).toEqual(fresh.resolved(id)[key]?.value);
      expect(checked[id]?.[key]?.total, `${id} ${key}`).toBeCloseTo(fresh.resolved(id)[key]?.total ?? NaN, 12);
      expect(checked[id]?.[key]?.resolvedFrom, `${id} ${key}`).toBe('declared');
    }
    expect(entry('fuel.base#short').kind).toBe(1);
  });

  it('they reach the run snapshot: resolvedAll holds every per-setting key a profile holds, resolved by the same rule', () => {
    const store = real();
    const all = store.resolvedAll();
    const track = store.resolved('track:26');
    for (const rl of ['veryShort', 'short', 'medium', 'mediumLong', 'long', 'full']) {
      const key = `fuel.base#${rl}`;
      expect(all['track:26']?.[key]?.value, key).toEqual(track[key]?.value);
      expect(all['track:26']?.[key]?.total, key).toBe(track[key]?.total);
    }
    expect(all['track:population']?.['fuel.base.raceLengthBetween']).toBeDefined();
  });
});

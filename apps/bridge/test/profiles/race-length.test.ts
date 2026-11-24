// Race model Plan 2 P1 (C62a, C86; R61, R68, R74, R76; review K1, K9, L9, M10, N3, N4, N5): the per-setting values the
// entry generator declares (`<key>#<rl>`, their own τs, `<key>.raceLengthBetween` on the population) are held, validate
// and resolve like every declared entry, over the real catalogue. An absent `<key>#<rl>` is an unlearned value like any
// other (R76): its parent, the pooled `<key>` as this profile resolves it, ± its spread, the `raceLengthBetween` of the
// role's own population (an AI driver's the AI driver population's, a person's driver defaults'): the rule `valueAt`
// applies, the same in the store, in the check's `resolvedOf` and so in the run snapshot (`resolvedAll`). A learned or
// overridden `<key>#<rl>` resolves as itself. `holds()` reads `holders`: a driver entry's τ between spread and race-
// length spread are held by both driver populations. Every test owns a fresh temporary data dir (C84).
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_ENTRIES, ZERO_POINTS } from '@pitwall/analysis';
import { known, valueAt, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { holds } from '../../src/profiles/defaults.ts';
import { resolvedOf } from '../../src/profiles/check/resolved.ts';
import { validateProfileFile } from '../../src/profiles/validate.ts';
import { learned, opener, profileJson, RATINGS, STOP_TAU, tempDataDir, trackFiles } from './support.ts';

const stores = opener();
afterEach(() => stores.closeAll());

const real = () => stores.open(tempDataDir(), { entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS });
const entry = (key: EntryKey) => {
  const e = ALL_ENTRIES.find((x) => x.key === key);
  if (e === undefined) throw new Error(`the catalogue declares no ${key}`);
  return e;
};
const between = (values: Record<EntryKey, ProfileValue>, key: EntryKey): number => {
  const v = values[`${key}.raceLengthBetween`]?.value;
  if (v === undefined || !v.known) throw new Error(`no known ${key}.raceLengthBetween`);
  return v.value;
};
/** What `valueAt` gives a profile holding only its pooled value: R76's rule, the one every resolver shares. */
const r76 = (pooled: ProfileValue | undefined, key: EntryKey, rl: 'short' | 'long', b: number): ProfileValue => {
  if (pooled === undefined) throw new Error(`no pooled ${key}`);
  return valueAt({ [key]: pooled }, key, rl, b);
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

describe('an absent <key>#<rl> resolves to the pooled value ± raceLengthBetween (R76; review K1, M10)', () => {
  it('nothing learned: the pooled declared default, widened as valueAt widens it', () => {
    const store = real();
    const track = store.resolved('track:26');
    const b = between(store.resolved('track:population'), 'fuel.base');
    const got = track['fuel.base#short'];
    const want = r76(track['fuel.base'], 'fuel.base', 'short', b);
    expect(got?.value).toEqual(want.value);
    expect(got?.total).toBeCloseTo(want.total, 12);
  });

  it('a learned pooled value: the absent setting follows it', () => {
    const store = real();
    store.saveLearned('track:26', { 'fuel.base': learned(1.6, 0.05) });
    const track = store.resolved('track:26');
    const b = between(store.resolved('track:population'), 'fuel.base');
    expect(track['fuel.base#long']?.value).toEqual(known(1.6, 0));
    expect(track['fuel.base#long']?.total).toBeCloseTo(r76(track['fuel.base'], 'fuel.base', 'long', b).total, 12);
  });

  it('a learned population raceLengthBetween widens the absent setting by its value', () => {
    const store = real();
    store.saveLearned('track:26', { 'fuel.base': learned(1.6, 0.05) });
    store.saveLearned('track:population', { 'fuel.base.raceLengthBetween': learned(0.3, 0.1) });
    const track = store.resolved('track:26');
    expect(track['fuel.base#short']?.total).toBeCloseTo(r76(track['fuel.base'], 'fuel.base', 'short', 0.3).total, 12);
  });

  it('a learned setting resolves as itself; an overridden one as its override', () => {
    const store = real();
    const own = learned(1.9, 0.02);
    store.saveLearned('track:26', { 'fuel.base': learned(1.6, 0.05), 'fuel.base#short': own });
    expect(store.resolved('track:26')['fuel.base#short']).toEqual({ ...own, resolvedFrom: 'learned' });
    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: 'fuel.base#long', value: 2.2, note: 'n' })).toEqual({ ok: true });
    expect(store.resolved('track:26')['fuel.base#long']).toMatchObject({ value: known(2.2, 0), resolvedFrom: 'override' });
  });

  it("a driver's absent setting is widened by its own population's raceLengthBetween: an AI driver's the AI population's, a person's driver defaults' (review N3, N4)", () => {
    const store = real();
    expect(store.apply({ kind: 'profiles.person.create', name: 'DR' })).toEqual({ ok: true });
    store.saveLearned('driver:ai-population', { 'driver-pace.raceMode.raceLengthBetween': learned(0.002, 0.001) });
    store.saveLearned('driver:defaults', { 'driver-pace.raceMode.raceLengthBetween': learned(0.008, 0.002) });
    for (const [id, b] of [['driver:ai:0', 0.002], ['driver:person:dr', 0.008]] as const) {
      const values = store.resolved(id);
      expect(values['driver-pace.raceMode#short']?.total, id).toBeCloseTo(r76(values['driver-pace.raceMode'], 'driver-pace.raceMode', 'short', b).total, 12);
    }
  });

  it('the check\'s resolvedOf resolves it the same as the store (one rule)', () => {
    const store = real();
    const ids = ['track:26', 'driver:ai:0', 'track:population', 'driver:ai-population', 'driver:defaults'];
    const checked = resolvedOf(ids, new Map(), { entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, tracks: trackFiles(), ratings: RATINGS });
    for (const [id, key] of [['track:26', 'fuel.base#short'], ['driver:ai:0', 'driver-pace.raceMode#medium']] as const) {
      expect(checked[id]?.[key]?.value, `${id} ${key}`).toEqual(store.resolved(id)[key]?.value);
      expect(checked[id]?.[key]?.total, `${id} ${key}`).toBeCloseTo(store.resolved(id)[key]?.total ?? NaN, 12);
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

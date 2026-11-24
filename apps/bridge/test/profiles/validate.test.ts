// Validation (race-model Task M4; C3, C62a, C62c, C73): a profile file is checked against its id and the declared
// entries before the store uses it; every profile uiAction's values are checked before the store answers, an invalid
// one rejected with a reason and changing nothing; valid `learn.*` and `association.*` actions answer `notYet` until
// Plan 2. Every test owns a fresh temporary data dir (C84).
import { afterEach, describe, expect, it } from 'vitest';
import type { ProfileAction } from '@pitwall/contracts';
import { carId, known, LEARN_HYPER_DEFAULTS, type FeedId, type Profile, type ProfileValue, type ValueRef } from '@pitwall/domain';
import { validateProfileFile } from '../../src/profiles/validate.ts';
import {
  CAR_OFFSET, ENTRIES, LANE, LANE_TAU, SESSION_A, STOP, STOP_TAU,
  learned, opener, profileFiles, profileJson, tempDataDir,
} from './support.ts';

/** `value` with its learned source's fields replaced (a malformed source as a file may hold one). */
const withSource = (value: ProfileValue, over: Record<string, unknown>): ProfileValue => ({ ...value, source: { ...value.source, ...over } as ProfileValue['source'] });

const stores = opener();
afterEach(() => stores.closeAll());

const FEED = 'feed-0' as FeedId;
const NOT_YET = { ok: false, reason: 'notYet' };

describe('validateProfileFile', () => {
  it('accepts a well-formed profile of held keys within range', () => {
    const json = profileJson('track:26', { [LANE.key]: learned(18_000, 400) });
    json.overrides = { [LANE.key]: { total: 900, note: 'n' } };
    json.excluded = [SESSION_A];
    expect(validateProfileFile(JSON.parse(JSON.stringify(json)), 'track:26', ENTRIES)).toEqual({ ok: true, profile: json });
  });

  const rejected: [string, unknown, string][] = [
    ['not an object', 'track:26', 'track:26'],
    ['another id', profileJson('track:10'), 'track:26'],
    ['another type', { ...profileJson('track:26'), type: 'car' }, 'track:26'],
    ['an unknown key', profileJson('track:26', { 'no-such.entry': learned(1, 1) }), 'track:26'],
    ['a key of another type', profileJson('track:26', { [CAR_OFFSET.key]: learned(0, 0.01) }), 'track:26'],
    ['a population key outside its holder', profileJson('track:26', { [LANE_TAU.key]: learned(1000, 100) }), 'track:26'],
    ['a value above its range', profileJson('track:26', { [LANE.key]: learned(60_001, 1) }), 'track:26'],
    ['a value below its range', profileJson('driver:ai:0', { [STOP.key]: learned(999, 1) }), 'driver:ai:0'],
    ['a negative spread', profileJson('track:26', { [LANE.key]: learned(18_000, -1) }), 'track:26'],
    ['an override outside its range', { ...profileJson('track:26'), overrides: { [LANE.key]: { value: -5, note: 'n' } } }, 'track:26'],
    ['an override of an unknown key', { ...profileJson('track:26'), overrides: { 'no-such.entry': { value: 1, note: 'n' } } }, 'track:26'],
    ['an excluded session without a weekend id', { ...profileJson('track:26'), excluded: [{ sessionUid: '1' }] }, 'track:26'],
    // math §8.1, §9.2: sensitivities, covariances and used values by `ValueRef` (`<profile>|<key>`); the pipeline's hyperparameters (R25a)
    ['sensitivities by a bare key', profileJson('track:26', { [LANE.key]: { ...learned(18_000, 400), sensitivities: { [CAR_OFFSET.key]: 0.3 } } }), 'track:26'],
    ['a block covariance by a bare key', profileJson('track:26', { [LANE.key]: { ...learned(18_000, 400), block: { id: 'b', covariance: { [CAR_OFFSET.key]: 0.1 } } } }), 'track:26'],
    ['used values by a bare key', profileJson('track:26', { [LANE.key]: learned(18_000, 400, { used: { [CAR_OFFSET.key]: 'fp' } as Record<ValueRef, string> }) }), 'track:26'],
    ['a learned source without its hyperparameters', profileJson('track:26', { [LANE.key]: withSource(learned(18_000, 400), { hyper: undefined }) }), 'track:26'],
    ['a learned session without its statistic', profileJson('track:26', { [LANE.key]: withSource(learned(18_000, 400), { sessions: [SESSION_A] }) }), 'track:26'],
  ];
  it.each(rejected)('rejects %s', (_case, json, id) => {
    const result = validateProfileFile(json, id, ENTRIES);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.length).toBeGreaterThan(0);
  });

  it('accepts a learned value with sensitivities, a block and used values by ValueRef, and one with no data of its own (R63)', () => {
    const value: ProfileValue = {
      ...learned(18_000, 400, { used: { 'car:0|car-pace.offset': 'fp' } }),
      sensitivities: { 'car:0|car-pace.offset': 0.3 },
      block: { id: 'b', covariance: { 'track:26|pit-loss.laneMs.green': 160_000 } },
    };
    expect(validateProfileFile(profileJson('track:26', { [LANE.key]: value }), 'track:26', ENTRIES).ok).toBe(true);
    expect(validateProfileFile(profileJson('track:26', { [LANE.key]: withSource(value, { noData: true }) }), 'track:26', ENTRIES).ok).toBe(true);
  });

  it('accepts a learned value that is unknown with a reason (C3)', () => {
    const json = profileJson('driver:ai-population', { [STOP_TAU.key]: { ...learned(0, 0), value: { known: false, reason: 'insufficientData' } } });
    expect(validateProfileFile(json, 'driver:ai-population', ENTRIES).ok).toBe(true);
  });
});

/** Applies `action` and checks the profile files did not change. */
function rejects(action: ProfileAction): void {
  const dir = tempDataDir();
  const store = stores.open(dir);
  const before = profileFiles(dir);
  const listed = store.list().length;
  const result = store.apply(action);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.reason).not.toBe('notYet');
    expect(result.reason.length).toBeGreaterThan(0);
  }
  expect(profileFiles(dir)).toEqual(before);
  expect(store.list()).toHaveLength(listed);
}

describe('apply validates every action (C73)', () => {
  it('an override outside the range is rejected', () => {
    rejects({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, value: 60_001, note: 'n' });
    rejects({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, value: -1, note: 'n' });
    rejects({ kind: 'profiles.override.set', profile: 'car:0', key: CAR_OFFSET.key, value: 0.06, note: 'n' });
    rejects({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, total: -1, note: 'n' });
    rejects({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, value: Number.NaN, note: 'n' });
  });

  it('an override at the bounds of the range is accepted', () => {
    const store = stores.open(tempDataDir());
    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, value: 60_000, note: 'n' })).toEqual({ ok: true });
    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:10', key: LANE.key, value: 0, total: 0, note: 'n' })).toEqual({ ok: true });
    expect(store.resolved('track:10')[LANE.key]).toMatchObject({ value: known(0, 0), total: 0 });
  });

  it('an override of an unknown profile, of a key the profile does not hold, or of nothing is rejected', () => {
    rejects({ kind: 'profiles.override.set', profile: 'track:12345', key: LANE.key, value: 18_000, note: 'n' });
    rejects({ kind: 'profiles.override.set', profile: 'not-a-profile', key: LANE.key, value: 18_000, note: 'n' });
    rejects({ kind: 'profiles.override.set', profile: 'track:26', key: 'no-such.entry', value: 1, note: 'n' });
    rejects({ kind: 'profiles.override.set', profile: 'car:0', key: LANE.key, value: 18_000, note: 'n' });
    rejects({ kind: 'profiles.override.set', profile: 'track:26', key: LANE_TAU.key, value: 1000, note: 'n' });
    rejects({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, note: 'neither value nor total' });
    rejects({ kind: 'profiles.override.clear', profile: 'track:12345', key: LANE.key });
    rejects({ kind: 'profiles.override.clear', profile: 'track:26', key: 'no-such.entry' });
  });

  it('a person without a usable name is rejected', () => {
    rejects({ kind: 'profiles.person.create', name: '' });
    rejects({ kind: 'profiles.person.create', name: '   ' });
    rejects({ kind: 'profiles.person.create', name: '!!!' });
  });

  it('an exclusion of an unknown profile or of a malformed session is rejected', () => {
    rejects({ kind: 'profiles.exclude', profile: 'track:12345', session: SESSION_A });
    rejects({ kind: 'profiles.include', profile: 'track:12345', session: SESSION_A });
    rejects({ kind: 'profiles.exclude', profile: 'track:26', session: { sessionUid: '', weekendId: '548397152' } });
  });

  it('valid learn.* and association.* actions answer notYet until Plan 2, and change nothing', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    expect(store.apply({ kind: 'profiles.person.create', name: 'DR' })).toEqual({ ok: true });
    const before = profileFiles(dir);
    const valid: ProfileAction[] = [
      { kind: 'profiles.learn.preview', sessions: [SESSION_A], hyper: LEARN_HYPER_DEFAULTS },
      { kind: 'profiles.learn.preview', sessions: [SESSION_A, { sessionUid: '1', weekendId: '548397152' }], hyper: { halfLifeAiDays: 200, halfLifeHumanDays: 60, nu: 5 } },
      { kind: 'profiles.learn.save', preview: 'abc' },
      { kind: 'profiles.association.set', feedId: FEED, role: { kind: 'humanDriver', car: carId(0) }, profile: 'driver:person:dr' },
      { kind: 'profiles.association.set', feedId: FEED, role: { kind: 'humanDriver', car: carId(0) }, profile: null },
      { kind: 'profiles.association.set', feedId: FEED, role: { kind: 'track' }, profile: 'track:26' },
      { kind: 'profiles.association.set', feedId: FEED, role: { kind: 'car', car: carId(3) }, profile: 'car:104' },
      { kind: 'profiles.association.set', feedId: FEED, role: { kind: 'tyre', compound: 18 }, profile: 'tyre:18' },
      { kind: 'profiles.association.set', feedId: FEED, role: { kind: 'aiDriver', car: carId(3) }, profile: 'driver:ai:3' },
      { kind: 'profiles.association.correct', session: SESSION_A, role: { kind: 'track' }, profile: 'track:10' },
      { kind: 'profiles.association.correct', session: SESSION_A, role: { kind: 'humanDriver', car: carId(1) }, profile: null },
    ];
    for (const action of valid) expect(store.apply(action), JSON.stringify(action)).toEqual(NOT_YET);
    expect(profileFiles(dir)).toEqual(before);
  });

  it('a track role naming no profile is rejected (one profile per track id), as is an unknown profile id', () => {
    rejects({ kind: 'profiles.association.set', feedId: FEED, role: { kind: 'track' }, profile: null });
    rejects({ kind: 'profiles.association.correct', session: SESSION_A, role: { kind: 'track' }, profile: null });
    rejects({ kind: 'profiles.association.set', feedId: FEED, role: { kind: 'humanDriver', car: carId(0) }, profile: 'driver:person:nobody' });
    rejects({ kind: 'profiles.association.set', feedId: FEED, role: { kind: 'car', car: carId(0) }, profile: 'car:12345' });
    rejects({ kind: 'profiles.association.correct', session: SESSION_A, role: { kind: 'aiDriver', car: carId(0) }, profile: 'not-a-profile' });
  });

  it('a role naming a profile of another kind is rejected', () => {
    rejects({ kind: 'profiles.association.set', feedId: FEED, role: { kind: 'track' }, profile: 'car:0' });
    rejects({ kind: 'profiles.association.set', feedId: FEED, role: { kind: 'car', car: carId(0) }, profile: 'car:population' });
    rejects({ kind: 'profiles.association.set', feedId: FEED, role: { kind: 'humanDriver', car: carId(0) }, profile: 'driver:defaults' });
    rejects({ kind: 'profiles.association.set', feedId: FEED, role: { kind: 'aiDriver', car: carId(0) }, profile: 'driver:ai-population' });
  });

  it('a learning preview without sessions or with a malformed session is rejected (one run fits every profile, R33)', () => {
    rejects({ kind: 'profiles.learn.preview', sessions: [], hyper: LEARN_HYPER_DEFAULTS });
    rejects({ kind: 'profiles.learn.preview', sessions: [{ sessionUid: '1' } as unknown as typeof SESSION_A], hyper: LEARN_HYPER_DEFAULTS });
    rejects({ kind: 'profiles.learn.save', preview: '' });
  });

  it('the profile list is the profiles, not their files', () => {
    const store = stores.open(tempDataDir());
    const profile: Profile | undefined = store.list().find((p) => p.id === 'track:26');
    expect(profile).toMatchObject({ id: 'track:26', type: 'track', createdBy: 'pitwall', values: {}, overrides: {}, excluded: [] });
  });
});

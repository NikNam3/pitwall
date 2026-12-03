// Resolution (race-model Task M4; C3, C62a, C62b): per value and per spread independently, override, else learned, else
// the declared default; a file-based default from each thing's own file (a track's track file, an AI driver's ratings),
// `unknown('notApplicable')` where its file lacks it; never a parent's value (C43: parents enter only through the
// owning estimator). Every test owns a fresh temporary data dir (C84).
import { afterEach, describe, expect, it } from 'vitest';
import { known, unknown } from '@pitwall/domain';
import {
  CAR_OFFSET, FRESH, LANE, NO_FILE_TRACK, OTHER_LANE_MS, OTHER_TRACK, PACE_RATING, STOP, ZANDVOORT, ZANDVOORT_LANE_MS,
  learned, opener, tempDataDir,
} from './support.ts';

const stores = opener();
afterEach(() => stores.closeAll());

describe('the declared default', () => {
  it('an unlearned value resolves to its declared default with its spread', () => {
    const store = stores.open(tempDataDir());
    for (const id of ['car:0', 'car:104', 'car:population']) {
      expect(store.resolved(id)[CAR_OFFSET.key], id).toMatchObject({ value: known(0, 0), total: 0.0125, stale: false, resolvedFrom: 'declared', source: { kind: 'declared' } });
    }
    expect(store.resolved('tyre:18')[FRESH.key]).toMatchObject({ value: known(0, 0), total: 0.025, resolvedFrom: 'declared' });
  });

  it('an unlearned value resolves to its declared default, never to its parent\'s value (C62a), for an AI driver and for a person alike', () => {
    const store = stores.open(tempDataDir());
    expect(store.apply({ kind: 'profiles.person.create', name: 'DR' })).toEqual({ ok: true });
    store.saveLearned('driver:ai-population', { [STOP.key]: learned(3_000, 50) });
    store.saveLearned('driver:defaults', { [STOP.key]: learned(2_500, 100) });
    for (const id of ['driver:ai:0', 'driver:ai:150', 'driver:person:dr']) {
      expect(store.resolved(id)[STOP.key], id).toMatchObject({ value: known(3320, 0), total: 1000, resolvedFrom: 'declared', source: { kind: 'declared' } });
    }
    expect(store.resolved('driver:ai-population')[STOP.key]?.value).toEqual(known(3_000, 0));
    expect(store.resolved('driver:defaults')[STOP.key]?.value).toEqual(known(2_500, 0));
  });
});

describe('file-based defaults (C62b)', () => {
  it('a file-based default resolves per thing: two tracks get their own files\' values, a track without a file unknown(\'notApplicable\')', () => {
    const store = stores.open(tempDataDir());
    expect(store.resolved(`track:${ZANDVOORT}`)[LANE.key]).toMatchObject({ value: known(ZANDVOORT_LANE_MS, 0), total: 1500, resolvedFrom: 'declared' });
    expect(store.resolved(`track:${OTHER_TRACK}`)[LANE.key]).toMatchObject({ value: known(OTHER_LANE_MS, 0), total: 1500, resolvedFrom: 'declared' });
    expect(store.resolved(`track:${NO_FILE_TRACK}`)[LANE.key]).toMatchObject({ value: unknown('notApplicable'), resolvedFrom: 'declared' });
  });

  it('a track without a track file gets a profile whose file-based defaults are unknown(\'notApplicable\') (C3)', () => {
    const store = stores.open(tempDataDir());
    store.ensureFor({ trackId: 77, teamIds: [], aiDriverIds: [], compounds: [] });
    for (const id of [`track:${NO_FILE_TRACK}`, 'track:77']) {
      expect(store.list().map((p) => p.id), id).toContain(id);
      const lane = store.resolved(id)[LANE.key];
      expect(lane?.value, id).toEqual(unknown('notApplicable'));
      expect(lane?.total, id).toBe(0);
      expect(lane?.own, id).toBe(0);
    }
  });

  it('a ratings-based default resolves per AI driver from the ratings file', () => {
    const store = stores.open(tempDataDir());
    expect(store.resolved('driver:ai:0')[PACE_RATING.key]).toMatchObject({ value: known(85, 0), total: 0, resolvedFrom: 'declared' });
    expect(store.resolved('driver:ai:3')[PACE_RATING.key]).toMatchObject({ value: known(89, 0), total: 0, resolvedFrom: 'declared' });
  });

  it('unrated AI driver: profile exists, rating values unknown(\'notApplicable\') (Review focus 3)', () => {
    const store = stores.open(tempDataDir());
    store.ensureFor({ trackId: ZANDVOORT, teamIds: [], aiDriverIds: [201], compounds: [] });
    // 150: seen in storage, not in the ratings file; 201: first seen at a session start; 7: listed without a pace rating.
    for (const id of ['driver:ai:150', 'driver:ai:201', 'driver:ai:7']) {
      expect(store.list().map((p) => p.id), id).toContain(id);
      expect(store.resolved(id)[PACE_RATING.key]?.value, id).toEqual(unknown('notApplicable'));
      expect(store.resolved(id)[STOP.key]?.value, id).toEqual(known(3320, 0));
    }
  });
});

describe('override, learned, declared: per value and spread', () => {
  it('override value with learned spread resolves each independently', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    const lane = learned(18_000, 400);
    store.saveLearned('track:26', { [LANE.key]: lane });
    store.saveLearned('track:10', { [LANE.key]: learned(19_000, 450) });

    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, value: 20_000, note: 'measured by hand' })).toEqual({ ok: true });
    expect(store.resolved('track:26')[LANE.key]).toMatchObject({ value: known(20_000, 0), total: 400, resolvedFrom: 'override' });

    expect(store.apply({ kind: 'profiles.override.set', profile: 'track:10', key: LANE.key, total: 2_000, note: 'unsure' })).toEqual({ ok: true });
    expect(store.resolved('track:10')[LANE.key]).toMatchObject({ value: known(19_000, 0), total: 2_000, resolvedFrom: 'override' });

    // An override over a declared default: the declared spread stays.
    expect(store.apply({ kind: 'profiles.override.set', profile: 'car:2', key: CAR_OFFSET.key, value: 0.003, note: 'n' })).toEqual({ ok: true });
    expect(store.resolved('car:2')[CAR_OFFSET.key]).toMatchObject({ value: known(0.003, 0), total: 0.0125, resolvedFrom: 'override' });

    stores.closeAll();
    const reopened = stores.open(dir);
    expect(reopened.resolved('track:26')[LANE.key]).toMatchObject({ value: known(20_000, 0), total: 400, resolvedFrom: 'override' });
    expect(reopened.apply({ kind: 'profiles.override.clear', profile: 'track:26', key: LANE.key })).toEqual({ ok: true });
    expect(reopened.resolved('track:26')[LANE.key]).toEqual({ ...lane, resolvedFrom: 'learned' });
  });

  it('a learned value resolves as saved, spreads, sensitivities and provenance included', () => {
    const store = stores.open(tempDataDir());
    const value = { ...learned(18_000, 400, { used: { [`car:0|${CAR_OFFSET.key}`]: 'fp' } }), sensitivities: { 'track:population|pit-loss.laneMs.green.tauBetween': 0.3 } };
    store.saveLearned('track:26', { [LANE.key]: value });
    expect(store.resolved('track:26')[LANE.key]).toEqual({ ...value, resolvedFrom: 'learned' });
  });
});

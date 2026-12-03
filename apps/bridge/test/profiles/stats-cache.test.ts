// The per-session statistics cache (race-model Task M4; C32, C62a): one statistic per estimator, estimator version,
// session (`SessionRef`), feed read and rules version, in `<data dir>/profile-stats.sqlite`; a cache, rebuilt freely.
// Every test owns a fresh temporary data dir (C84).
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { carId, type SessionRef } from '@pitwall/domain';
import { opener, tempDataDir } from './support.ts';

const stores = opener();
afterEach(() => stores.closeAll());

const SESSION: SessionRef = { sessionUid: '4011121896695002375', weekendId: '548397152' };
const OTHER: SessionRef = { sessionUid: '4011121896695002375', weekendId: '1' };
const STAT = { n: 7, mean: 3321.5, m2: 412.25, perCar: [[0, 3], [5, 4]] };

describe('the statistics cache', () => {
  it('the stats cache returns nothing after clear and equal results after a rebuild', () => {
    const dir = tempDataDir();
    const { stats } = stores.open(dir);
    expect(stats.get('pit-stop.stop', 1, SESSION, carId(0), 'rv1')).toBeUndefined();
    stats.put('pit-stop.stop', 1, SESSION, carId(0), 'rv1', STAT);
    const first = stats.get('pit-stop.stop', 1, SESSION, carId(0), 'rv1');
    expect(first).toEqual(STAT);

    stats.clear();
    expect(stats.get('pit-stop.stop', 1, SESSION, carId(0), 'rv1')).toBeUndefined();
    stats.put('pit-stop.stop', 1, SESSION, carId(0), 'rv1', STAT);
    expect(stats.get('pit-stop.stop', 1, SESSION, carId(0), 'rv1')).toEqual(first);
  });

  it('keys on estimator, its version, the session, the feed read and the rules version', () => {
    const { stats } = stores.open(tempDataDir());
    stats.put('pit-stop.stop', 1, SESSION, carId(0), 'rv1', STAT);
    expect(stats.get('pit-loss.lane', 1, SESSION, carId(0), 'rv1')).toBeUndefined();
    expect(stats.get('pit-stop.stop', 2, SESSION, carId(0), 'rv1')).toBeUndefined();
    expect(stats.get('pit-stop.stop', 1, OTHER, carId(0), 'rv1')).toBeUndefined();
    expect(stats.get('pit-stop.stop', 1, SESSION, carId(1), 'rv1')).toBeUndefined();
    expect(stats.get('pit-stop.stop', 1, SESSION, carId(0), 'rv2')).toBeUndefined();
    stats.put('pit-stop.stop', 1, SESSION, carId(0), 'rv1', { n: 8 });
    expect(stats.get('pit-stop.stop', 1, SESSION, carId(0), 'rv1')).toEqual({ n: 8 });
  });

  it('lives in profile-stats.sqlite, survives a reopen, and a deleted cache reopens empty', () => {
    const dir = tempDataDir();
    stores.open(dir).stats.put('pit-stop.stop', 1, SESSION, carId(0), 'rv1', STAT);
    stores.closeAll();
    expect(existsSync(join(dir, 'profile-stats.sqlite'))).toBe(true);
    expect(stores.open(dir).stats.get('pit-stop.stop', 1, SESSION, carId(0), 'rv1')).toEqual(STAT);
    stores.closeAll();

    rmSync(join(dir, 'profile-stats.sqlite'));
    const reopened = stores.open(dir);
    expect(reopened.stats.get('pit-stop.stop', 1, SESSION, carId(0), 'rv1')).toBeUndefined();
    expect(reopened.list().length).toBeGreaterThan(0);
  });
});

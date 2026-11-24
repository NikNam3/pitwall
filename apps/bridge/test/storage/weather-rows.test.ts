// Race model Plan 2 P1 (C24, C27, C28, C60; P0 step 4): the `weather` fact list is stored as generic rows, one per
// record by its list and position, like every list: no table of its own. A synthetic log in an in-memory database (C84,
// never a recording's whole-log fact): it round-trips through the projection, and a void hides the records it covers.
import { describe, expect, it, vi } from 'vitest';
import { known, unknown, type FrameNumber, type Ms, type WeatherRecord } from '@pitwall/domain';
import { openDatabase, type Db } from '../../src/storage/db.ts';
import { logOfRows, logRows } from '../../src/storage/log-rows.ts';
import { StorageWriter } from '../../src/storage/storage-writer.ts';
import { WeekendRepository } from '../../src/storage/weekend-repository.ts';
import { event, factRows, forbidFactRewrites, key, log, projected, session, voidFact } from './records.ts';

const K = key('1');
const weather = (frame: number, w: WeatherRecord['weather'], trackTempC = 31): WeatherRecord => ({
  frame: frame as FrameNumber,
  at: (frame * 100) as Ms,
  weather: w,
  trackTempC: known(trackTempC, frame * 100),
  airTempC: known(24, frame * 100),
});

function setup() {
  const db = openDatabase(':memory:');
  const onError = vi.fn();
  const writer = new StorageWriter(db, { onError, rulesVersion: 'unversioned' });
  writer.upsertSession(session('1'));
  return { db, onError, writer, repo: new WeekendRepository(db) };
}

const tables = (db: Db): unknown[] => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all();

describe('the weather list in storage (C60)', () => {
  it('logRows and logOfRows round-trip weather records, unknown values included', () => {
    const l = log({ weather: [weather(10, known('clear', 1_000)), weather(20, unknown('notReceived')), weather(30, known('lightRain', 3_000), 28)] });
    const rows = logRows(l, () => 0);
    expect(rows.filter((r) => r.list === 'weather').map((r) => [r.seq, r.carId])).toEqual([[0, null], [1, null], [2, null]]);
    expect(logOfRows(rows).weather).toEqual(l.weather);
  });

  it('a weather record is a generic row of list weather; storing it adds no table', () => {
    const { db, writer, onError } = setup();
    const before = tables(db);
    const l = log({ weather: [weather(10, known('overcast', 1_000))] });
    writer.writeLog(K, l);
    expect(onError).not.toHaveBeenCalled();
    expect(factRows(db, K)).toEqual([{ list: 'weather', seq: 0, carId: null, record: l.weather[0] }]);
    expect(tables(db)).toEqual(before);
  });

  it('weather records round-trip through storage to the projection', async () => {
    const { writer, repo } = setup();
    const l = log({ weather: [weather(10, known('clear', 1_000)), weather(20, known('lightRain', 2_000), 29)], events: [event(5)] });
    writer.writeLog(K, l);
    writer.complete(K);
    expect(await repo.projectionOf(K)).toEqual(projected(l));
  });

  it('a void hides the weather records it covers; no row is deleted (C24, C27, C28)', async () => {
    const { db, writer, repo, onError } = setup();
    forbidFactRewrites(db);
    const l = log({ weather: [weather(10, known('clear', 1_000)), weather(20, known('lightRain', 2_000)), weather(30, known('heavyRain', 3_000))] });
    writer.writeLog(K, l);
    // the game rewinds to frame 15: the records of frames 20 and 30 never happened; the replayed frames record frame 20 again
    l.voids.push(voidFact({ weather: [1, 3] }, 15));
    l.weather.push(weather(20, known('overcast', 2_000)));
    writer.writeLog(K, l);
    writer.complete(K);
    expect(onError).not.toHaveBeenCalled();
    expect(factRows(db, K).filter((r) => r.list === 'weather')).toHaveLength(4);
    expect((await repo.projectionOf(K))?.weather).toEqual([weather(10, known('clear', 1_000)), weather(20, known('overcast', 2_000))]);
  });
});

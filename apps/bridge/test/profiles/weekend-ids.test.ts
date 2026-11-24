// `WeekendRepository.weekendIds()` (race model Plan 2 Task M12; M11 follow-up): every stored weekend id once, in place of
// the check's `SELECT DISTINCT` query. An in-memory database (C84).
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/storage/db.ts';
import { StorageWriter } from '../../src/storage/storage-writer.ts';
import { WeekendRepository } from '../../src/storage/weekend-repository.ts';
import { car, keyOf, log, session } from '../storage/records.ts';

describe('WeekendRepository.weekendIds', () => {
  it('weekendIds lists each weekend once, in id order', () => {
    const db = openDatabase(':memory:');
    const writer = new StorageWriter(db, { onError: (e) => { throw e; }, rulesVersion: 'unversioned' });
    const put = (row: ReturnType<typeof session>, complete = true): void => {
      writer.upsertSession(row);
      writer.writeLog(keyOf(row), log());
      if (complete) writer.complete(keyOf(row));
    };
    put(session('1', { weekendId: 'W2' }));
    put(session('2', { weekendId: 'W1' }));
    // one session stored by two feeds, and an incomplete one: each weekend still once
    put(session('3', { weekendId: 'W1', playerCar: car(0) }));
    put(session('3', { weekendId: 'W1', playerCar: car(1) }));
    put(session('4', { weekendId: 'W3' }), false);
    expect(new WeekendRepository(db).weekendIds()).toEqual(['W1', 'W2', 'W3']);
    db.close();
  });

  it('an empty database has none', () => {
    const db = openDatabase(':memory:');
    expect(new WeekendRepository(db).weekendIds()).toEqual([]);
    db.close();
  });
});

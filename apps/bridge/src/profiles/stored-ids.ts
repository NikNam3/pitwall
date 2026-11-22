// What the stored sessions name (C62a): every track id of the `sessions` rows, every team id and game driver id of the
// `cars` rows (F2's `driver_id`; a slot without one stores none), so the profile store creates their profiles on open.
import type { Db } from '../storage/db.ts';

export type StoredIds = { trackIds: number[]; teamIds: number[]; aiDriverIds: number[] };

const column = (db: Db, sql: string): number[] => (db.prepare(sql).pluck().all() as number[]).filter((v) => Number.isInteger(v));

/** Every track, team and driver id the stored sessions name; a stored driver id stands for an AI driver (the game gives a network human none). */
export function storedIds(db: Db): StoredIds {
  return {
    trackIds: column(db, 'SELECT DISTINCT track_id FROM sessions ORDER BY track_id'),
    teamIds: column(db, 'SELECT DISTINCT team_id FROM cars ORDER BY team_id'),
    aiDriverIds: column(db, 'SELECT DISTINCT driver_id FROM cars WHERE driver_id IS NOT NULL ORDER BY driver_id'),
  };
}

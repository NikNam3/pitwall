// A stored session's race-length setting in learning and checks (race model Plan 2 Task M12; R56, R68, R69, R75;
// review L2, M4): a race its own setting (its row's `settings.raceLength`), a practice or qualifying its linked race's.
// Only `readStoredSlices` uses it. Pure.
import type { RaceLength, StoredSessionRef } from '@pitwall/domain';
import type { Round } from '@pitwall/analysis';
import type { StoredSessionRow } from '../storage/db.ts';

/** Every stored row `linkedRaceLength` may read (every feed of every session; a race's setting is its row's `settings.raceLength`). */
export type StoredSessionRows = readonly StoredSessionRow[];
/** The rounds over every stored session (M3's `rounds`). */
export type Rounds = readonly Round[];

/** A race its own setting; a practice or qualifying its linked race's (its round, or the game's weekend link); a sprint and its grand prix share one setting (R75), so a session they both name takes it; where they differ, 'unknown' with dataError set (flagged, teaches no per-setting value); no link → 'unknown'. */
export function linkedRaceLength(_session: StoredSessionRef, _rows: StoredSessionRows, _rounds: Rounds): { raceLength: RaceLength | 'unknown'; dataError?: 'sprintAndRaceDiffer' } {
  throw new Error('M12 implement phase');
}

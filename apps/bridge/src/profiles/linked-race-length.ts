// A stored session's race-length setting in learning and checks (race model Plan 2 Task M12; R56, R68, R69, R75;
// review L2, M4): a race its own setting (its row's `settings.raceLength`), a practice or qualifying its linked race's.
// Only `readStoredSlices` uses it. Pure.
import { RACE_LENGTHS, type RaceLength, type SessionRef, type StoredSessionRef } from '@pitwall/domain';
import type { Round } from '@pitwall/analysis';
import type { StoredSessionRow } from '../storage/db.ts';

/** Every stored row `linkedRaceLength` may read (every feed of every session; a race's setting is its row's `settings.raceLength`). */
export type StoredSessionRows = readonly StoredSessionRow[];
/** The rounds over every stored session (M3's `rounds`). */
export type Rounds = readonly Round[];

const sameRef = (a: SessionRef, b: SessionRef): boolean => a.sessionUid === b.sessionUid && a.weekendId === b.weekendId;
const refKey = (r: SessionRef): string => `${r.sessionUid}/${r.weekendId}`;

/** A row's stored setting; `'unknown'` when it stores none (or none this pitwall knows). */
function settingOf(row: StoredSessionRow): RaceLength | 'unknown' {
  const v = row.settings['raceLength'];
  return typeof v === 'string' && (RACE_LENGTHS as readonly string[]).includes(v) ? (v as RaceLength) : 'unknown';
}

/** A race's own setting: its rows' (one session, every feed), the feed `feedCar`'s first. */
function raceSetting(race: SessionRef, rows: StoredSessionRows, feedCar?: number): RaceLength | 'unknown' {
  const own = rows.filter((r) => sameRef(r, race));
  const row = own.find((r) => r.playerCar === feedCar) ?? own[0];
  return row === undefined ? 'unknown' : settingOf(row);
}

/** A race its own setting; a practice or qualifying its linked race's (its round, or the game's weekend link); a sprint and its grand prix share one setting (R75), so a session they both name takes it; where they differ, 'unknown' with dataError set (flagged, teaches no per-setting value); no link → 'unknown'. */
export function linkedRaceLength(session: StoredSessionRef, rows: StoredSessionRows, rounds: Rounds): { raceLength: RaceLength | 'unknown'; dataError?: 'sprintAndRaceDiffer' } {
  const own = rows.filter((r) => sameRef(r, session));
  if (own.some((r) => r.kind === 'race')) return { raceLength: raceSetting(session, rows, session.feedCar) };

  // Its round's races; a session no round links to a race takes the races of its weekend (the game's weekend link, R69).
  const roundRaces = rounds.find((round) => round.members.some((m) => sameRef(m, session)))?.races ?? [];
  const weekendRaces = [...new Map(rows.filter((r) => r.kind === 'race' && r.weekendId === session.weekendId).map((r) => [refKey(r), { sessionUid: r.sessionUid, weekendId: r.weekendId }])).values()];
  const races = roundRaces.length > 0 ? roundRaces : weekendRaces;
  if (races.length === 0) return { raceLength: 'unknown' };

  const settings = races.map((race) => raceSetting(race, rows));
  const known = [...new Set(settings.filter((s): s is RaceLength => s !== 'unknown'))];
  if (known.length > 1) return { raceLength: 'unknown', dataError: 'sprintAndRaceDiffer' };
  if (known.length === 0 || settings.includes('unknown')) return { raceLength: 'unknown' };
  return { raceLength: known[0] as RaceLength };
}

// What a stored session carries beside its slots and projection (contract change 8; C39, C62, C62c; R56, R69): its
// settings as its own row stores them and the association its slots alone give. Pure; `#storedSession` (and so the
// planning replay's `basisOf`) reads them; M5 then puts in the recorded association.
import {
  actualCompoundFromCode,
  ActualCompound,
  known,
  RACE_LENGTHS,
  unknown,
  type Association,
  type Known,
  type RaceLength,
} from '@pitwall/domain';
import type { DeepReadonly, Projection, StoredSession } from '@pitwall/engine/readers';
import type { SessionRow } from './db.ts';

const numberSetting = (row: SessionRow, name: string): Known<number> => {
  const v = row.settings[name];
  return typeof v === 'number' ? known(v, 0) : unknown('notReceived');
};

const isRaceLength = (v: unknown): v is RaceLength => (RACE_LENGTHS as readonly unknown[]).includes(v);

/**
 * The row's settings: AI difficulty, equal car performance and laps as stored, a setting the row lacks
 * `unknown('notReceived')` (C3); the race-length setting the row's own, so only a race row holds one (R69: a practice
 * or qualifying takes one only from a linked race, which is not the row's), and `view.basis` never depends on what is
 * stored later (C38); a row stored without one 'unknown'.
 */
export function storedSettings(row: SessionRow): StoredSession['settings'] {
  const equal = row.settings['equalCarPerformance'];
  const raceLength = row.settings['raceLength'];
  return {
    aiDifficulty: numberSetting(row, 'aiDifficulty'),
    equalCars: typeof equal === 'boolean' ? known(equal, 0) : unknown('notReceived'),
    totalLaps: numberSetting(row, 'totalLaps'),
    raceLength: row.kind === 'race' && isRaceLength(raceLength) ? raceLength : 'unknown',
  };
}

/** The game's code of each actual compound (`actualCompoundFromCode` inverted). */
const CODE_OF: ReadonlyMap<ActualCompound, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([compound]) => compound !== ActualCompound.unknown),
);

/**
 * The association of a stored session from its slots alone (C62, C62c): the track's profile, each slot's team's (by car
 * id; a slot the row holds no car for none), each actual compound its laps and stints ran (by game code), each AI
 * driver's (the game's driver id; a slot without one none); human frames none, never a person.
 */
export function slotAssociation(row: Pick<SessionRow, 'trackId' | 'cars'>, projection: DeepReadonly<Projection>): Association {
  const slots = Array.from({ length: row.cars.reduce((n, c) => Math.max(n, c.carId + 1), 0) }, (_, i) => row.cars.find((c) => c.carId === i));
  const codes = new Set<number>();
  for (const record of [...projection.stints, ...projection.laps]) {
    const code = CODE_OF.get(record.actualCompound);
    if (code !== undefined) codes.add(code);
  }
  return {
    track: `track:${row.trackId}`,
    car: slots.map((c) => (c === undefined ? null : `car:${c.carKey.teamId}`)),
    tyre: Object.fromEntries([...codes].sort((a, b) => a - b).map((c) => [c, `tyre:${c}`])),
    aiDriver: slots.map((c) => (c === undefined || c.driverId === null ? null : `driver:ai:${c.driverId}`)),
    humanDriver: slots.map(() => null),
  };
}

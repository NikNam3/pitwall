// The pass curve on the profiles (race model Plan 2, task C5; C39, C43, C62a; math §2.8): a pair's curve from the refined
// values of `race-interaction`'s entries over a source of values and the session's roles (`passLevelFrom`, simulator
// switch Task B); the view reader is its wrapper on the view's point values. Task H switches the unit to it (and deletes
// `shrinkEpisodes`).
import { known, unknown, type CarId, type EntryKey, type Known, type ModelRoles, type PassCurve } from '@pitwall/domain';
import { asOfNow, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import { modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../shared/model-values/index.ts';
import { driverProfileOf } from '../shared/race-model/roles.ts';
import { configOf, defaultCurve } from './bands.ts';

/** The two cars of a pass: the follower attacks the car directly ahead of it, the leader. */
export type PassPair = { follower: CarId; leader: CarId };

const DIFFICULTY: EntryKey = 'race-interaction.passDifficulty';
const RACECRAFT: EntryKey = 'race-interaction.racecraft';

/** The track's pass difficulty (`race-interaction.passDifficulty`), at the race's setting where the entry has one (R68). */
export function passDifficultyFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>): Known<number> {
  return m.read(roles.track, DIFFICULTY, roles.raceLength);
}

/** Car `car`'s racecraft (`race-interaction.racecraft` of its driver role now, C62c); unknown without a driver profile (C3). */
function racecraftFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<number> {
  const driver = driverProfileOf(roles, car);
  return driver === null ? unknown('notApplicable') : m.read(driver, RACECRAFT, roles.raceLength);
}

/**
 * The track's pass difficulty and car `car`'s racecraft (the role `roles` names now) from a source of values (simulator
 * switch Task B; math §2.8): a pass's level is `−passDifficulty + racecraft(follower)`. Unknown when either is (C3).
 */
export function passLevelFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<{ passDifficulty: number; racecraft: number }> {
  const passDifficulty = passDifficultyFrom(m, roles);
  if (!passDifficulty.known) return passDifficulty;
  const racecraft = racecraftFrom(m, roles, car);
  if (!racecraft.known) return racecraft;
  return known({ passDifficulty: passDifficulty.value, racecraft: racecraft.value }, 0);
}

/**
 * The pair's pass curve: level = −passDifficulty (the track's) + racecraft (the follower's driver role now, as `rolesOf`
 * names it, R55; the leader's does not enter), `passLevelFrom` on the view's point values (C43); slope, cap, wet and DRS
 * factors the pooled fit's, from the effective config (C47), its level never used. The refined values carry their
 * levels: no level term of its own. Unknown when the refined output is unknown or a role's profile holds no value (C3).
 */
export function passCurveFromProfiles(view: EngineView, pair: PassPair): Known<PassCurve> {
  if (!view.profiles.known) return unknown('notApplicable');
  const asOf = asOfNow(view);
  const roles = rolesOf(asOf);
  if (!roles.known) return roles;
  const points = pointValuesOf(asOf, roles.value, 'live');
  if (!points.known) return points;
  const level = passLevelFrom(modelValuesOf(points.value), roles.value, pair.follower);
  if (!level.known) return level;
  return known({ ...defaultCurve(configOf(view.config)), level: -level.value.passDifficulty + level.value.racecraft }, 0);
}

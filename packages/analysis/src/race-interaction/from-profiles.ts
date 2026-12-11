// The pass curve on the profiles (race model Plan 2, task C5; C39, C43, C62a; math §2.8): a pair's curve from the refined
// values of `race-interaction`'s entries over a source of values and the session's roles (`passLevelFrom`, simulator
// switch Task B); the view reader is its wrapper on the view's point values, the curve `battle` and the simulator read
// (Task H).
import { known, unknown, type CarId, type EntryKey, type Known, type ModelRoles, type PassCurve } from '@pitwall/domain';
import { asOfNow, type AsOfView, type CalculatorId, type DeepReadonly, type Dependency, type EngineView } from '@pitwall/engine/readers';
import { modelReads, modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../shared/model-values/index.ts';
import { driverProfileOf } from '../shared/race-model/roles.ts';
import { refinedId } from '../shared/refine/index.ts';
import { configOf, defaultCurve } from './bands.ts';
import { RACE_INTERACTION_ESTIMATORS } from './estimators.ts';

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

/** The refined outputs the pass curve's values come from: `race-interaction`'s estimators' (`refined:<id>`), the only ones it reads (C41). */
const PASS_CURVE_REFINED: readonly CalculatorId[] = RACE_INTERACTION_ESTIMATORS.map((e) => refinedId(e.id));

/**
 * What a reader of the pass curve declares (C41): its refined outputs, and the tags the profiles and the roles need
 * (`modelReads`' own: the decisions, the session's setting, the sets, the car-driver spans).
 */
export const PASS_CURVE_READS: readonly Dependency[] = [
  ...PASS_CURVE_REFINED.map((calculator) => ({ calculator })),
  ...modelReads.filter((d) => typeof d !== 'object'),
];

/**
 * `view` whose outputs are only the pass curve's refined outputs (`PASS_CURVE_REFINED`): the point values the one
 * source (`pointValuesOf`) takes from them hold every value the curve reads, and no other unit's output is read (C41).
 */
function withOwnOutputs(view: AsOfView): AsOfView {
  const outputs = new Map<CalculatorId, unknown>();
  for (const id of PASS_CURVE_REFINED) if (view.outputs.has(id)) outputs.set(id, view.outputs.get(id));
  // the rest of the view read through `view` itself (its getters stay lazy, C41)
  return Object.create(view, { outputs: { value: outputs, enumerable: true } }) as AsOfView;
}

/**
 * Every pair's pass curve on `view`, the roles and point values read once: level = −passDifficulty (the track's) +
 * racecraft (the follower's driver role now, as `rolesOf` names it, R55; the leader's does not enter), `passLevelFrom`
 * on the view's point values (C43); slope, cap, wet and DRS factors the pooled fit's, from the effective config (C47),
 * its level never used. The refined values carry their levels: no level term of its own. Unknown when the refined output
 * is unknown or a role's profile holds no value (C3).
 */
export function passCurvesOf(view: EngineView): (pair: PassPair) => Known<PassCurve> {
  if (!view.profiles.known) return () => unknown('notApplicable');
  const asOf = asOfNow(view);
  const roles = rolesOf(asOf);
  if (!roles.known) return () => roles;
  const points = pointValuesOf(withOwnOutputs(asOf), roles.value, 'live');
  if (!points.known) return () => points;
  const m = modelValuesOf(points.value);
  const fixed = defaultCurve(configOf(view.config));
  return (pair) => {
    const level = passLevelFrom(m, roles.value, pair.follower);
    if (!level.known) return level;
    return known({ ...fixed, level: -level.value.passDifficulty + level.value.racecraft }, 0);
  };
}

/** The pair's pass curve (`passCurvesOf`'s for the one pair). */
export function passCurveFromProfiles(view: EngineView, pair: PassPair): Known<PassCurve> {
  return passCurvesOf(view)(pair);
}

// The pass curve on the profiles (race model Plan 2, task C5; C39, C43, C62a; math §2.8): a pair's curve from the refined
// values of `race-interaction`'s entries (its `race-interaction-refined` aggregate). The unit does not call it yet; Plan 3
// does (and deletes `shrinkEpisodes`).
import { known, unknown, type CarId, type EntryKey, type Known, type ModelRoles, type PassCurve, type ProfileId, type ProfilesView, type ProfileValue } from '@pitwall/domain';
import { driverRoleNow, profileFor, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import type { ModelValues } from '../shared/model-values/index.ts';
import { configOf, defaultCurve } from './bands.ts';
import { RACE_INTERACTION_REFINED, type RaceInteractionRefined } from './refined.ts';

/** The two cars of a pass: the follower attacks the car directly ahead of it, the leader. */
export type PassPair = { follower: CarId; leader: CarId };

const DIFFICULTY: EntryKey = 'race-interaction.passDifficulty';
const RACECRAFT: EntryKey = 'race-interaction.racecraft';
/** What an unassigned human role reads (C62c). */
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

type Refined = DeepReadonly<RaceInteractionRefined>;

/**
 * The profile of `car`'s driver role now: the role of its open car-driver span (`driverRoleNow`, C17, C39), named by the
 * association (`profileFor`, C62c); an unassigned human role reads `driver:defaults`. `undefined` without an open span or
 * a profile for the role.
 */
function driverProfileNow(view: EngineView, profiles: DeepReadonly<ProfilesView>, car: CarId): ProfileId | undefined {
  const role = driverRoleNow(view, car);
  if (role === 'ai') return profileFor(profiles, { kind: 'aiDriver', car }) ?? undefined;
  if (role === 'human') return profileFor(profiles, { kind: 'humanDriver', car }) ?? DRIVER_DEFAULTS;
  return undefined;
}

/** The refined value of `key` in `profile`; unknown where the profile holds none (C3). */
function refinedValue(refined: Refined, profile: ProfileId | undefined, key: EntryKey): Known<number> {
  if (profile === undefined) return unknown('notApplicable');
  const value: DeepReadonly<ProfileValue> | undefined = refined.byProfile[profile]?.[key];
  return value === undefined ? unknown('insufficientData') : value.value;
}

/**
 * The track's pass difficulty and car `car`'s racecraft (the role `roles` names now) from a source of values (simulator
 * switch Task B; math §2.8). Type-only stub of the test phase.
 */
export declare function passLevelFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<{ passDifficulty: number; racecraft: number }>;

/**
 * The pair's pass curve: level = −passDifficulty (the track's) + racecraft (the follower's driver role now; the leader's
 * does not enter); slope, cap, wet and DRS factors the pooled fit's, from the effective config (C47), its level never
 * used. The refined values carry their levels: no level term of its own. Unknown when the refined output is unknown or
 * a role's profile holds no value (C3).
 */
export function passCurveFromProfiles(view: EngineView, pair: PassPair): Known<PassCurve> {
  const output = view.outputs.get(RACE_INTERACTION_REFINED) as Known<Refined> | undefined;
  if (output === undefined || !output.known) return unknown('notApplicable');
  if (!view.profiles.known) return unknown('notApplicable');
  const refined = output.value;
  const difficulty = refinedValue(refined, profileFor(view.profiles.value, { kind: 'track' }) ?? undefined, DIFFICULTY);
  if (!difficulty.known) return difficulty;
  const racecraft = refinedValue(refined, driverProfileNow(view, view.profiles.value, pair.follower), RACECRAFT);
  if (!racecraft.known) return racecraft;
  return known({ ...defaultCurve(configOf(view.config)), level: -difficulty.value + racecraft.value }, Math.max(difficulty.at, racecraft.at));
}

// `driver-noise`'s path on the race model's profiles (race model Plan 2 C6; math §2.7): a car's imperfection (its
// small-mistake distribution's scale and shape, its big-mistake rate and size, its retirement rate per lap) from the
// refined values of `imperfection` and `incident-rates` (their unit aggregates, C43), for the car's driver role through
// `profileFor` (C39). The unit does not call it yet; Plan 3 switches it.
import { known, unknown, valueAt, type CarId, type CarImperfection, type CarModel, type EntryKey, type Known, type ModelRoles, type ProfileId, type ProfileValue, type RaceLength } from '@pitwall/domain';
import { driverRoleNow, profileFor, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import type { ModelValues } from '../shared/model-values/index.ts';
import { IMPERFECTION_REFINED, type ImperfectionRefined } from '../imperfection/refined.ts';
import { INCIDENT_RATES_REFINED, type IncidentRatesRefined } from '../incident-rates/refined.ts';

/** The profile an unassigned human role reads (C62c). */
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

type Values = DeepReadonly<Record<EntryKey, ProfileValue>>;
type Refined = Known<DeepReadonly<{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }>>;

/**
 * Car `car`'s imperfection for its driver role now, from `imperfection-refined` and `incident-rates-refined`, the rates at
 * this session's race-length setting (`valueAt`; 'unknown' reads the pooled keys, R68). Every refined value already
 * carries its levels: nothing is added, nothing shrunk.
 */
export function imperfectionFromProfiles(view: EngineView, car: CarId): Known<CarImperfection> {
  if (!view.profiles.known) return view.profiles;
  const profile = driverProfileNow(view, car);
  if (profile === undefined) return unknown('notApplicable');

  const imperfection = profileValues(view.outputs.get(IMPERFECTION_REFINED) as Known<DeepReadonly<ImperfectionRefined>> | undefined, profile);
  const incidents = profileValues(view.outputs.get(INCIDENT_RATES_REFINED) as Known<DeepReadonly<IncidentRatesRefined>> | undefined, profile);
  const rl: RaceLength | 'unknown' = view.live.session.settings.raceLength;

  const pooled = (values: Values | undefined, key: EntryKey): Known<number> => (values === undefined ? unknown('notApplicable') : read(values, key, 'unknown'));
  const atSetting = (values: Values | undefined, key: EntryKey): Known<number> => (values === undefined ? unknown('notApplicable') : read(values, key, rl));

  return known(
    {
      scale: pooled(imperfection, 'imperfection.scale'),
      shape: pooled(imperfection, 'imperfection.shape'),
      bigRatePerLap: atSetting(incidents, 'incident-rates.bigMistake'),
      // No entry declares the size's log spread yet (supervisor ruling Q1 (a)).
      bigSize: { medianMs: pooled(incidents, 'incident-rates.bigMistakeSize'), sigmaLog: unknown('notApplicable') },
      retireRatePerLap: atSetting(incidents, 'incident-rates.retirement'),
    },
    view.live.sessionTime,
  );
}

/**
 * Car `car`'s imperfection for the role `roles` names now, from a source of values (simulator switch Task B; math §2.7,
 * R91): the gamma's scale and shape, `meanMs` its mean E[ε] at them, the big-mistake rate and size, the retirement rate.
 * Type-only stub of the test phase.
 */
export declare function imperfectionFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<CarModel['imperfection']>;

/**
 * The profile car `car`'s driver role now names: the role of its open car-driver span (`driverRoleNow`, C39), its
 * profile by the association (`profileFor`); an unassigned human reads driver defaults (C62c). `undefined`: no role
 * now, or an AI role the association names no profile for.
 */
function driverProfileNow(view: EngineView, car: CarId): ProfileId | undefined {
  if (!view.profiles.known) return undefined;
  const role = driverRoleNow(view, car);
  if (role === 'ai') return profileFor(view.profiles.value, { kind: 'aiDriver', car }) ?? undefined;
  if (role === 'human') return profileFor(view.profiles.value, { kind: 'humanDriver', car }) ?? DRIVER_DEFAULTS;
  return undefined;
}

/** A refined aggregate's values of `profile`; `undefined` when the aggregate is missing or unknown, or does not hold it. */
function profileValues(output: Refined | undefined, profile: ProfileId): Values | undefined {
  if (output === undefined || !output.known) return undefined;
  const byProfile = output.value.byProfile;
  return Object.hasOwn(byProfile, profile) ? byProfile[profile] : undefined;
}

/** One refined value at setting `rl`: unknown stays unknown (C3); a negative one (outside every entry's range) is no value. */
function read(values: Values, key: EntryKey, rl: RaceLength | 'unknown'): Known<number> {
  const v = valueAt(values as Readonly<Record<EntryKey, ProfileValue>>, key, rl).value;
  if (!v.known) return v;
  return v.value >= 0 ? v : unknown('notApplicable');
}

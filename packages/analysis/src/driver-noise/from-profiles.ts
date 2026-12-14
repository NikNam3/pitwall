// `driver-noise`'s path on the race model's profiles (race model Plan 2 C6; math §2.7; R91): a car's imperfection (its
// small-mistake distribution's scale and shape and mean, its big-mistake rate and size, its retirement rate per lap) from
// the refined values of `imperfection` and `incident-rates` (C43) over a source of values and the session's roles
// (`imperfectionFrom`, simulator switch Task B); the view reader is its wrapper on the view's point values.
import { known, unknown, type CarId, type CarImperfection, type CarModel, type EntryKey, type Known, type ModelRoles } from '@pitwall/domain';
import { asOfNow, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import { modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../shared/model-values/index.ts';
import { driverProfileOf } from '../shared/race-model/roles.ts';

/** The imperfection's values, each known or not on its own (C3). */
type Fields = { scale: Known<number>; shape: Known<number>; bigRatePerLap: Known<number>; bigSizeMs: Known<number>; retireRatePerLap: Known<number> };

/**
 * The imperfection's values of car `car`'s driver role now (the role `roles` names, C62c, R55), each on its own: the
 * imperfection's scale and shape, the incident rates' big-mistake rate and size and retirement rate, each at the race's
 * setting where its entry has one (R68); a negative value (outside every entry's range) is no value; a value that is
 * not finite (Infinity, NaN) is no usable value (`insufficientData`, C3: a value is a number or unknown). Unknown as a
 * whole only without a driver profile.
 */
function fieldsFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<Fields> {
  const profile = driverProfileOf(roles, car);
  if (profile === null) return unknown('notApplicable');
  const read = (key: EntryKey): Known<number> => {
    const v = m.read(profile, key, roles.raceLength);
    if (!v.known) return v;
    if (!Number.isFinite(v.value)) return unknown('insufficientData');
    return v.value >= 0 ? v : unknown('notApplicable');
  };
  return known(
    {
      scale: read('imperfection.scale'),
      shape: read('imperfection.shape'),
      bigRatePerLap: read('incident-rates.bigMistake'),
      bigSizeMs: read('incident-rates.bigMistakeSize'),
      retireRatePerLap: read('incident-rates.retirement'),
    },
    0,
  );
}

/**
 * Car `car`'s imperfection for the role `roles` names now, from a source of values (simulator switch Task B; math §2.7,
 * R91): the gamma's scale and shape, `meanMs` its mean E[ε] = scale · shape (the family is the gamma, the imperfection
 * estimator's), the big-mistake rate and size (drawn at the size, no spread: no entry declares its log spread, R92), the
 * retirement rate per lap. Unknown when any of them is (C3), and `insufficientData` when the mean is not finite (finite
 * scale and shape whose product overflows: no usable value either, C3).
 */
export function imperfectionFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<CarModel['imperfection']> {
  const f = fieldsFrom(m, roles, car);
  if (!f.known) return f;
  const { scale, shape, bigRatePerLap, bigSizeMs, retireRatePerLap } = f.value;
  for (const v of [scale, shape, bigRatePerLap, bigSizeMs, retireRatePerLap]) if (!v.known) return v;
  const n = (v: Known<number>): number => (v as { value: number }).value;
  const meanMs = n(scale) * n(shape);
  if (!Number.isFinite(meanMs)) return unknown('insufficientData');
  return known({ scale: n(scale), shape: n(shape), meanMs, bigRatePerLap: n(bigRatePerLap), bigSizeMs: n(bigSizeMs), retireRatePerLap: n(retireRatePerLap) }, 0);
}

/**
 * Car `car`'s imperfection for its driver role now (the role `rolesOf` names, R55), from the view's point values of
 * `imperfection` and `incident-rates` (`pointValuesOf`, C43), the rates at this session's race-length setting (R68). Every
 * refined value already carries its levels: nothing is added, nothing shrunk.
 */
export function imperfectionFromProfiles(view: EngineView, car: CarId): Known<CarImperfection> {
  if (!view.profiles.known) return view.profiles;
  const asOf = asOfNow(view);
  const roles = rolesOf(asOf);
  if (!roles.known) return roles;
  const points = pointValuesOf(asOf, roles.value, 'live');
  if (!points.known) return points;
  const f = fieldsFrom(modelValuesOf(points.value), roles.value, car);
  if (!f.known) return f;
  const { scale, shape, bigRatePerLap, bigSizeMs, retireRatePerLap } = f.value;
  // No entry declares the size's log spread yet (supervisor ruling Q1 (a)).
  return known({ scale, shape, bigRatePerLap, bigSize: { medianMs: bigSizeMs, sigmaLog: unknown('notApplicable') }, retireRatePerLap }, view.live.sessionTime);
}

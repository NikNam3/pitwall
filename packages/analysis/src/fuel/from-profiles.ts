// `fuel` on the race model's profiles (simulator switch Task B; math §2.3; user A12 a): a car's burn per lap over a source
// of values, for its driver role (C39, C62c). The DP and the Monte Carlo both read it through the race model (A12 a).
import { known, unknown, type CarId, type CarModel, type EntryKey, type Known, type ModelRoles } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { ModelValues } from '../shared/model-values/index.ts';
import { driverProfileOf } from '../shared/race-model/roles.ts';

/**
 * Car `car`'s burn: the track's `fuel.base` × its driver role's `fuel.burnFactor` (kg per green lap); the track's `fuel.sc`
 * and `fuel.vsc` as the neutralised factors; each at the race's setting where its entry has one (R68). Unknown when a
 * value or the driver profile is (C3).
 */
export function burnFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<CarModel['burn']> {
  const driver = driverProfileOf(roles, car);
  if (driver === null) return unknown('notApplicable');
  const rl = roles.raceLength;
  const track = (key: EntryKey): Known<number> => m.read(roles.track, key, rl);
  const base = track('fuel.base');
  if (!base.known) return base;
  const factor = m.read(driver, 'fuel.burnFactor', rl);
  if (!factor.known) return factor;
  const sc = track('fuel.sc');
  if (!sc.known) return sc;
  const vsc = track('fuel.vsc');
  if (!vsc.known) return vsc;
  return known({ kgPerLap: base.value * factor.value, scFactor: sc.value, vscFactor: vsc.value }, 0);
}

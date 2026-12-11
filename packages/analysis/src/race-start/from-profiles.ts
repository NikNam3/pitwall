// `race-start` on the race model's profiles (simulator switch Task B; R82; math §2.1): a car's standing-start values over
// a source of values, for its driver role (C39, C62c).
import { known, unknown, type CarId, type Known, type ModelRoles, type ProfileId, type RaceStartValues } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { ModelValues } from '../shared/model-values/index.ts';
import { driverProfileOf } from '../shared/race-model/roles.ts';

/** The population profile holding the grid slope (`race-start.gridSlopeMs`, a population entry; C62a). */
const TRACK_POPULATION: ProfileId = 'track:population';

/**
 * Car `car`'s start values: the track's `race-start.lap1Ms` and `.lap2Ms`, the track population's `.gridSlopeMs`, its
 * driver role's `.driverMs`, each at the race's setting where its entry has one (R68). Unknown when a value or the driver
 * profile is (C3).
 */
export function raceStartFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<RaceStartValues> {
  const driver = driverProfileOf(roles, car);
  if (driver === null) return unknown('notApplicable');
  const rl = roles.raceLength;
  const lap1Ms = m.read(roles.track, 'race-start.lap1Ms', rl);
  if (!lap1Ms.known) return lap1Ms;
  const gridSlopeMs = m.read(TRACK_POPULATION, 'race-start.gridSlopeMs', rl);
  if (!gridSlopeMs.known) return gridSlopeMs;
  const lap2Ms = m.read(roles.track, 'race-start.lap2Ms', rl);
  if (!lap2Ms.known) return lap2Ms;
  const driverMs = m.read(driver, 'race-start.driverMs', rl);
  if (!driverMs.known) return driverMs;
  return known({ lap1Ms: lap1Ms.value, gridSlopeMs: gridSlopeMs.value, lap2Ms: lap2Ms.value, driverMs: driverMs.value }, 0);
}

// `race-start` on the race model's profiles (simulator switch Task B; R82; math §2.1): a car's standing-start values over
// a source of values, for its driver role. Type-only stub of the test phase: the implement phase replaces the
// declaration below with its body.
import type { CarId, Known, ModelRoles, RaceStartValues } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { ModelValues } from '../shared/model-values/index.ts';

/** Car `car`'s start values: the track's `race-start.lap1Ms` and `.lap2Ms`, the track population's `.gridSlopeMs`, its driver role's `.driverMs`. */
export declare function raceStartFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<RaceStartValues>;

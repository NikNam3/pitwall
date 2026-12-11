// `fuel` on the race model's profiles (simulator switch Task B; math §2.3; user A12 a): a car's burn per lap over a source
// of values, for its driver role. Type-only stub of the test phase: the implement phase replaces the declaration below
// with its body.
import type { CarId, CarModel, Known, ModelRoles } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { ModelValues } from '../shared/model-values/index.ts';

/** Car `car`'s burn: the track's `fuel.base` × its driver role's `fuel.burnFactor`; the track's `fuel.sc` and `fuel.vsc` as the neutralised factors. */
export declare function burnFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<CarModel['burn']>;

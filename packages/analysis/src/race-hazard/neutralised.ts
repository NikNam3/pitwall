// The neutralised lap's values over a source (simulator switch Task B; R83, R88; math §2.1; C43): `T` at the race's
// session value (the track's refined `session-levels.base`) and the track's four `race-hazard` pace entries. Type-only
// stub of the test phase: the implement phase replaces the declaration below with its body.
import type { Known, ModelRoles, NeutralisedValues } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { ModelValues } from '../shared/model-values/index.ts';

/** The race's neutralised-lap values: T and `race-hazard.scPaceFactor`, `.scDeltaFactor`, `.scQueueGapMs`, `.vscPaceFactor` of the track. */
export declare function neutralisedFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>): Known<NeutralisedValues>;

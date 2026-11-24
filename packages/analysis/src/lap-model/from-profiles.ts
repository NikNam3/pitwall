// `lap-model` on the profiles (race model Plan 2 Task C1; design §1, §8; math §2.1 stored form): a car's lap values from
// the refined outputs (`<unit>-refined`, C43), read per role through `profileFor` (C39), and a lap through L1's one
// formula. Every refined value already carries its levels (M8: refined T = this session's T + W + E; refined C_c, p_d
// their own levels), so no level term is added here. The unit does not call these yet; Plan 3 switches it.
// Test phase: type-only stubs (C82); the implement phase fills them.
import type { CarId, Known, Ms } from '@pitwall/domain';
import type { DeepReadonly, EngineView } from '@pitwall/engine/readers';
import type { LapState, LapValues } from '../shared/lap-formula/index.ts';

/** A driver role (C62c): which of a car's driver profiles a frame belongs to (`driverRoleAt`). */
export type DriverRole = 'ai' | 'human';

/** A set's own tyre values: its compound's fresh offset (fraction of T) and its warm-up on laps 1 and 2 (ms). */
export type SetValues = Pick<LapValues, 'freshOffset' | 'warmupMs'>;

/**
 * Car `car`'s lap values for driver role `role` on its fitted compound, from the refined outputs of `session-levels`,
 * `car-pace`, `driver-pace`, `tyre-pace`, `tyre-warmup` and `track-evolution`, at this session's race-length setting
 * (`valueAt`; 'unknown' reads the pooled keys). `fieldLevel` is 0: refined T carries the field's levels.
 */
export function lapValuesOf(_view: DeepReadonly<EngineView>, _car: CarId, _role: DriverRole): Known<LapValues> {
  throw new Error('lapValuesOf: not implemented (C1 implement phase)');
}

/** L1's `lapFormulaMs` on `lapValuesOf(view, car, role)`. */
export function lapTimeOnProfiles(_view: DeepReadonly<EngineView>, _car: CarId, _role: DriverRole, _s: LapState): Known<Ms> {
  throw new Error('lapTimeOnProfiles: not implemented (C1 implement phase)');
}

/**
 * The out-lap's tyre part outside the pit-exit stretch (design §8: the lane loss covers the stretch): the new set's
 * warm-up lap 1 and its fresh offset (× T) over the part of the lap after `stretchEndFraction` (the stretch's end as a
 * fraction of the lap from the timing line). For C2's stop cost.
 */
export function outLapRemainderMs(_v: Pick<LapValues, 'baseMs'>, _set: SetValues, _stretchEndFraction: number): Ms {
  throw new Error('outLapRemainderMs: not implemented (C1 implement phase)');
}

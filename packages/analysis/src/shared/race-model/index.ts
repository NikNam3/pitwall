// The race model's one builder (simulator switch Task B; math §2.1–§2.8, §12; R82, R83, R87, R90–R93; C43, C50, C51):
// `raceModelOf` turns a source of values (`ModelValues`: the point values, or one race's chained draw over them) and the
// session's roles into the plain `RaceModel` the simulators read, per car and compound availability (review A8); the
// one owner of the stint limit (`lapsToLimitFrom`, review B8). Type-only stub of the test phase: the implement phase
// replaces every declaration below with its body.
import type { Known, ModelContext, ModelRoles, NoiseCompound, RaceModel } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { ModelValues } from '../model-values/index.ts';

/**
 * Laps until the worst corner of a set of `compound` on car `car` reaches `ctx.limitPct` (R90; review B8): each corner's
 * rate the model's mean rate × the corner's share (`model.cars[car].cornerShare[compound]`), from `wearNowPct`.
 */
export declare function lapsToLimitFrom(model: DeepReadonly<RaceModel>, ctx: DeepReadonly<ModelContext>, car: number, compound: NoiseCompound, wearNowPct: number): number;

/** The race model from `m` and `roles` (C43: point and drawn alike); unknown only when a race-level value is (review A8). */
export declare function raceModelOf(m: ModelValues, roles: DeepReadonly<ModelRoles>, ctx: DeepReadonly<ModelContext>): Known<RaceModel>;

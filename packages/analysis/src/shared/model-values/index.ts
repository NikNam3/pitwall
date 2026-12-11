// The race model's one source of values (simulator switch Task A; math §12; R92, R93; C39, C43, C50, C51): per role
// profile and entry key the value at the race's setting, over plain data. Type-only stub of the test phase: the
// implement phase replaces every declaration below with its body.
import type { EntryKey, Known, ModelRoles, PointValues, ProfileId, RaceLength, ValueRef } from '@pitwall/domain';
import type { AsOfView, CalculatorId, DeepReadonly, Dependency, Estimator } from '@pitwall/engine/readers';

/** A source of values: profile `profile`'s value of `key` at setting `rl` (`<key>#<rl>` for a per-setting entry, else the pooled key). */
export type ModelValues = { read(profile: ProfileId, key: EntryKey, rl: RaceLength | 'unknown'): Known<number> };

/** The `*-refined` aggregates the race model reads. */
export declare const MODEL_REFINED: readonly CalculatorId[];

/** The units' estimator lists, concatenated: `chainedInput`'s argument. */
export declare const MODEL_ESTIMATORS: readonly Estimator<unknown>[];

/** Every ref the builder reads, from the per-estimator `refined:<id>` outputs' `live` or `next`. */
export declare function pointValuesOf(view: DeepReadonly<AsOfView>, roles: ModelRoles, target: 'live' | 'next'): Known<PointValues>;

/** `valueAt` over plain data. */
export declare function modelValuesOf(points: PointValues): ModelValues;

/** One race's drawn values over the points: a drawn ref wins, every other reads its point. */
export declare function drawnModelValues(points: PointValues, refs: readonly ValueRef[], draw: Float64Array): ModelValues;

/** The profile each role names per car slot (`profileFor`; a car without an open car-driver span by `isHumanDriver`, R55). */
export declare function rolesOf(view: DeepReadonly<AsOfView>): Known<ModelRoles>;

/** What a caller of `pointValuesOf` and `rolesOf` declares (C41). */
export declare const modelReads: Dependency[];

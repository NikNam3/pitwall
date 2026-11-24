// `race-hazard`'s estimators (race model Plan 2 E15; math §2.6, §3.2, §8.2; R43, R61, R62, R68; C62a): the SC and VSC
// hazards as counts over race laps (`rateLevel`, levels on the log-rate) and their durations (robust per session,
// pooled through `perSessionPooled`), each track pulled toward the track population.
//
// Test phase: a type-only stub so the test files typecheck; the implement phase replaces it.
import type { Estimator } from '@pitwall/engine/readers';

/** `race-hazard.sc`, `race-hazard.vsc`, `race-hazard.sc-duration`, `race-hazard.vsc-duration`. */
export declare const RACE_HAZARD_ESTIMATORS: readonly Estimator<unknown>[];

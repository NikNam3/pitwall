// `track-evolution`'s estimator (race model Plan 2 E4; design §8, math §2.1, §3.2; R36, R44, R48, R61, R68, R80; review
// F5; C31, C62a): `fuel-evolution`, the block of a track's fuel effect γ and its evolution, from a session's dry clean
// laps outside warm-up windows against session progress and fuel as within-car contrasts, the tyre part subtracted.
// Type-only stub of the test phase: the implement phase defines it.
import type { Estimator } from '@pitwall/engine/readers';

/** The unit's estimators (C62a). */
export declare const TRACK_EVOLUTION_ESTIMATORS: readonly Estimator<unknown>[];

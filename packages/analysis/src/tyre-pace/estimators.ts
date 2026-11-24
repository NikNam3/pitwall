// `tyre-pace`'s estimators (race model Plan 2 E3; design §8, math §3.2 "Wear within a stint", §7.1, §7.5; R23, R31,
// R36, R57, R61, R68, R80; C31, C62a): `fresh-offset` (the game's `lapDeltaTime` between new sets, against C3),
// `loss-curve` (the game's stated loss against wear %, a table at the knots 3 … 30 %) and `loss-scale` (measured over
// stated loss, per race-length setting). Type-only stub of the test phase: the implement phase defines them.
import type { Estimator } from '@pitwall/engine/readers';

/** The unit's estimators (C62a). */
export declare const TYRE_PACE_ESTIMATORS: readonly Estimator<unknown>[];

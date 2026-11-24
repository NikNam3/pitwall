// `tyre-pace`'s estimators (race model Plan 2 E3; design §8, math §3.2 "Wear within a stint", §7.1, §7.5; R23, R31,
// R36, R57, R61, R68, R80; the user's Q9 A, Q10 B; C31, C62a): `fresh-offset` (the game's `lapDeltaTime` between new
// sets, against C3, and its spread between sessions), `loss-curve` (the game's stated loss against wear %, a table at
// the knots 3 … 30 %, and its spread), `lap-noise` (a clean lap's scatter around its state's prediction) and
// `loss-scale` (measured over stated loss, kind 1, per race-length setting). Type-only stub of the test phase: the
// implement phase defines them.
import type { Estimator } from '@pitwall/engine/readers';

/** The unit's estimators (C62a). */
export declare const TYRE_PACE_ESTIMATORS: readonly Estimator<unknown>[];

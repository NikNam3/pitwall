// `pit-stop`'s estimators (race model Plan 2 E1; design §8, math §2.4, §3.2, §8.1; R41, R41a, R52, R62, R71; C62a):
// `stop-time`, `stop-noise`, `repair` and `release-gap`. Type-only stub of the test phase: the implement phase defines them.
import type { Estimator } from '@pitwall/engine/readers';

/** The unit's estimators, one per entry (C62a). */
export declare const PIT_STOP_ESTIMATORS: readonly Estimator<unknown>[];

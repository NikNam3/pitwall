// `wear-factors`' estimators (race model Plan 2 E12; math §2.2, §3.2, §4.2; design §8; R31, R36, R42, R46, R57, R61,
// R68; C31, C62a, C86). TEST-PHASE STUB: the list the tests read, empty until the implement phase.
import type { Estimator } from '@pitwall/engine/readers';

/** The unit's estimators, one per entry: the tyre factor, the track's overall correction, its correction per slick compound, the driver's factor. */
export const WEAR_FACTORS_ESTIMATORS: readonly Estimator<unknown>[] = [];

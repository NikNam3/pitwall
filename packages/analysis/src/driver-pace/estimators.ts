// `driver-pace`'s estimators (race model Plan 2 E11, then E9; math §5.2, §3.2; design §2, §8; entry keys §3; R42, R44,
// R46, R49, R60, R61, R63, R65; C62a): `driver-pace.offset` (kind 1, a driver role's push pace), every driver alike.
// TEST-PHASE STUB: no estimator yet; the implement phase declares it (E9 adds `difficulty-slope` and `race-mode` to this
// one list).
import type { Estimator } from '@pitwall/engine/readers';

/** Every estimator of `driver-pace`, in chain order. */
export const DRIVER_PACE_ESTIMATORS: readonly Estimator<unknown>[] = [];

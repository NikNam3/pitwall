// `car-pace`'s estimator (race model Plan 2 E7; math §5.2, §6.1; design §8; C62a): `car-pace.offset`, the car block over
// every car profile (Σ C_c = 0 over the ten teams, zero point `car-sum-0`). TEST-PHASE STUB: no estimator yet; the
// implement phase declares it.
import type { Estimator } from '@pitwall/engine/readers';

/** Every estimator of `car-pace`, in chain order. */
export const CAR_PACE_ESTIMATORS: readonly Estimator<unknown>[] = [];

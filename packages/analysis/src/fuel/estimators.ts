// `fuel`'s estimators (race model Plan 2 E14; math §2.3, §3.2; design §8; C62a): `fuel.base` (the field's burn on green
// laps), `fuel.sc-burn` and `fuel.vsc-burn` (the burn on neutralised laps, R62), `fuel.burn-factor` (the driver against
// the leave-one-out field). TEST-PHASE STUB: no estimator yet; the implement phase declares them.
import type { Estimator } from '@pitwall/engine/readers';

/** Every estimator of `fuel`, in chain order. */
export const FUEL_ESTIMATORS: readonly Estimator<unknown>[] = [];

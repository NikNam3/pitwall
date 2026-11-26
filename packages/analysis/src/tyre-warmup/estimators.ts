// `tyre-warmup`'s estimators (race model Plan 2 E10; math §3.2, §7.1; design §8; C62a): `tyre-warmup.lap-1` and
// `tyre-warmup.lap-2`, each compound's cold-tyre loss on a set's first and second lap (kind 1, the field's level per
// compound). TEST-PHASE STUB: no estimator yet; the implement phase declares them.
import type { Estimator } from '@pitwall/engine/readers';

/** Every estimator of `tyre-warmup`, in chain order. */
export const TYRE_WARMUP_ESTIMATORS: readonly Estimator<unknown>[] = [];

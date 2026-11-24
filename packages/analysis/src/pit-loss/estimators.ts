// `pit-loss`'s estimators (race model Plan 2 Task E2; C62a, C86; design §8, math §2.4; R35, R41, R41a, R52, R62, R71):
// `pit-loss.lane-loss-green|vsc|sc` (a track's lane loss per condition, the stretch against the field over routine stops
// only) and `pit-loss.in-lap-share` (the stretch's share before the timing line). A stub until E2's implement phase.
import type { Estimator } from '@pitwall/engine/readers';

/** Every estimator of `pit-loss`: the three lane losses and the in-lap share. */
export const PIT_LOSS_ESTIMATORS: readonly Estimator<unknown>[] = [];

// `stop-cost` (race model Plan 2 Task C2; math §2.4; R41, R41b): a pit stop's cost per car and condition, for the car's
// driver role at the frame. TYPE STUB of the test phase: the implement phase writes the bodies.
import type { Known, Ms, StopCost, StopCosts } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import type { SetValues } from '../lap-model/from-profiles.ts';
import type { LapValues } from '../shared/lap-formula/index.ts';

/** The calculator id. */
export const STOP_COST = 'stop-cost';

/** The calculator's output: per car and condition, the stop's cost terms; `unknown` without profiles (C3). */
export type StopCostOutput = Known<DeepReadonly<StopCosts>>;

export const stopCostCalculator: QuickCalculator<StopCostOutput> = {
  id: STOP_COST,
  kind: 'quick',
  reads: [],
  cadence: 'frame',
  compute: (): StopCostOutput => {
    throw new Error('stop-cost: not implemented (test phase)');
  },
};

/**
 * The double-stack wait (math §2.4, R41): `max(0, first car's box exit + releaseGap − this car's box arrival)` when the
 * team's other car is in the box at this car's arrival (`otherBoxExitMs`), else 0 (`null`: a lone stop).
 */
export function doubleStackWaitMs(_c: DeepReadonly<StopCost>, _arrivalMs: Ms, _otherBoxExitMs: Ms | null): Known<Ms> {
  throw new Error('stop-cost: not implemented (test phase)');
}

/** A stop's cost over its in-lap and out-lap: lane, stationary time, the wait, and the tyre part from C1's lap path only. */
export function stopCostOverLaps(
  _c: DeepReadonly<StopCost>,
  _lap: LapValues,
  _oldSet: SetValues,
  _newSet: SetValues,
  _wait: Ms,
): Known<{ inLapMs: Ms; outLapMs: Ms; totalMs: Ms }> {
  throw new Error('stop-cost: not implemented (test phase)');
}

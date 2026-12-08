// Value type of a pit stop's cost per condition (race model Plan 2 P0; design §8, math §2.4; run5 revision §2.4, R87):
// the lane loss, the stationary time as a mixture of the game's discrete stop levels, the release gap and the in-lap's
// share, for the car's driver role at the frame.
import type { CarId } from '../ids.ts';
import type { Known } from '../known.ts';
import type { Ms } from '../units.ts';

/**
 * One value per stop level, in level order (level 1 < level 2 < level 3). The level count, 3, is a declared structure
 * (R87, like the loss curve's knots), never learned.
 */
export type PerStopLevel<T> = readonly [T, T, T];

/**
 * A stop's stationary time for the stopping car (R87): a categorical draw of one level, with normal jitter around it.
 * `levelMs`: each level's stationary time (`pit-stop.levelMs.<i>` of the track); `probabilities`: the car's driver
 * role's chance of each level (the track's odds + the race's shift + the role's odds, each against level 3), summing
 * to 1; `jitterMs`: a stop's scatter around its level (`pit-stop.levelJitterMs`).
 */
export type StopTimeMixture = { levelMs: PerStopLevel<Ms>; probabilities: PerStopLevel<number>; jitterMs: Ms };

export type StopCost = { laneMs: Known<Ms>; stationary: Known<StopTimeMixture>; releaseGapMs: Known<Ms>; inLapShare: Known<number> };
/** Per car and condition (green, VSC, SC): the car's driver role at the frame. */
export type StopCosts = Record<CarId, Record<'green' | 'vsc' | 'sc', StopCost>>;

// Value type of a pit stop's cost per condition (race model Plan 2 P0; design §8, math §2.4): the lane loss, the
// stationary time, the release gap, the in-lap's share and the spread, for the car's driver role at the frame.
import type { CarId } from '../ids.ts';
import type { Known } from '../known.ts';
import type { Ms } from '../units.ts';

export type StopCost = { laneMs: Known<Ms>; stationaryMs: Known<Ms>; releaseGapMs: Known<Ms>; inLapShare: Known<number>; spreadMs: Known<Ms> };
/** Per car and condition (green, VSC, SC): the car's driver role at the frame. */
export type StopCosts = Record<CarId, Record<'green' | 'vsc' | 'sc', StopCost>>;

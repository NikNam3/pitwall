// Value type of a car's imperfection (race model Plan 2 P0; math §2.7): its small-mistake distribution's scale and
// shape, its big-mistake rate and size, and its retirement rate per lap.
import type { Known } from '../known.ts';
import type { Ms } from '../units.ts';

export type CarImperfection = {
  scale: Known<Ms>;
  shape: Known<number>;
  bigRatePerLap: Known<number>;
  bigSize: { medianMs: Known<Ms>; sigmaLog: Known<number> };
  retireRatePerLap: Known<number>;
};

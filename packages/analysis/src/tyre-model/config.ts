// Defaults of `tyre-model` (SP4.3c spec §5.2; simulator switch Task G): the limit, the loss threshold of the game's
// sets (`degradation`'s game prior), and the measured-rate rule the old drivers store reads (`TYRE_MODEL_PROFILES`, until
// Plan 3b). The rates, the loss per % and the drivers' wear factors are the race model's (math §2.2, §3.2). The carcass
// reference temperatures are `car-bands`' (ruling R20, C43).
import { defineConfig } from '@pitwall/engine/readers';

export const TYRE_MODEL_CONFIG = defineConfig('tyre-model', {
  /** The wear limit no stint is planned or predicted past, in %. Source: the user's hard rule (spec §5.2); the game's own life runs to 70 % (research 22 §1.1). */
  limitPct: 70,
  /** A measured stint factor of the old drivers store needs at least this many rate laps on the set. Source: research 21 §2 (cumulative rate from 3 laps). */
  minGainLaps: 3,
  /** A measured stint factor of the old drivers store needs at least this much wear accrued over its laps at the corner, in %. Source: research 21 §2. */
  minAccruedPct: 5,
  /** Below this wear of the fitted set the game's delta is noise: no reading of the game's loss per %, in %. Source: research 22 §1.6. */
  minWearForLossPct: 8,
});

import {
  RACE_INTERACTION_CONFIG,
  RACE_INTERACTION_ENTRIES,
  RACE_INTERACTION_ESTIMATORS,
  RACE_INTERACTION_LEVEL_CALCULATORS,
  raceInteractionCalculator,
  raceInteractionRefinedCalculator,
  raceInteractionZonesCalculator,
} from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `race-interaction`: per AI-difficulty band its episode and pass counts, DRS, the following gap and the O14 values
 * (SP4.3a spec 5.4), a calculator the forecast reads; no topic of its own; a pair's pass curve is the profiles' (simulator
 * switch Task H: no priors entries any more). The race model's entries (Plan 1 F8), its
 * estimators (Plan 2 E17: the pass difficulty and racecraft), the incremental held-zones calculator both refined
 * calculators read this session from (E17 round 2), per estimator M8's round and refined calculators, and the unit's
 * refined output over them; only consumers read it.
 */
export default defineFeature({
  name: 'race-interaction',
  calculators: [raceInteractionCalculator, raceInteractionZonesCalculator, ...RACE_INTERACTION_LEVEL_CALCULATORS, raceInteractionRefinedCalculator],
  topics: [],
  config: [RACE_INTERACTION_CONFIG],
  entries: RACE_INTERACTION_ENTRIES,
  estimators: RACE_INTERACTION_ESTIMATORS,
});

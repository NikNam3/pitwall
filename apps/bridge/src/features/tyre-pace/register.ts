import { TYRE_PACE_ENTRIES, TYRE_PACE_ESTIMATORS, TYRE_PACE_LEVEL_CALCULATORS, tyrePaceRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `tyre-pace` (race model, Plan 1 F8, Plan 2 E3): a compound's fresh-set offset, the game's loss curve and the learned
 * scale on it, a driver's lap noise. Its entries and estimators (C62a); per estimator M8's round and refined calculator
 * (live tags `laps`); the unit's `tyre-pace-refined`, a calculator no unit reads yet; no topic.
 */
export default defineFeature({
  name: 'tyre-pace',
  calculators: [...TYRE_PACE_LEVEL_CALCULATORS, tyrePaceRefinedCalculator],
  topics: [],
  entries: TYRE_PACE_ENTRIES,
  estimators: TYRE_PACE_ESTIMATORS,
});

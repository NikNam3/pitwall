import { CAR_PACE_CONFIG, CAR_PACE_ENTRIES, CAR_PACE_ESTIMATORS, CAR_PACE_LEVEL_CALCULATORS, carPaceRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `car-pace` (race model, Plan 1 F8, Plan 2 E7): a team's car pace offset (the car block). Its entries and estimator
 * (C62a); M8's round and refined calculator (live tags `laps`, with the stints and weather its statistic reads); the
 * unit's `car-pace-refined`, a calculator no unit reads yet; its config (`fieldWindowMs`, C47); no topic.
 */
export default defineFeature({
  name: 'car-pace',
  calculators: [...CAR_PACE_LEVEL_CALCULATORS, carPaceRefinedCalculator],
  topics: [],
  config: [CAR_PACE_CONFIG],
  entries: CAR_PACE_ENTRIES,
  estimators: CAR_PACE_ESTIMATORS,
});

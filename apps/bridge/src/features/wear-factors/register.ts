import { WEAR_FACTORS_ENTRIES, WEAR_FACTORS_ESTIMATORS, WEAR_FACTORS_LEVEL_CALCULATORS, wearFactorsLiveCalculator, wearFactorsRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `wear-factors` (race model, Plan 1 F8, Plan 2 E12): the wear factors of the compound, the track and the driver, and a
 * driver's lap noise. Its entries and estimators (C62a); its incremental live-statistic calculator `wear-factors-live`
 * (C31); per estimator M8's round and refined calculator (live tags `laps`, `weather`; this session through
 * `wear-factors-live`, `liveFrom`); the unit's `wear-factors-refined`, a calculator no unit reads yet; no topic.
 */
export default defineFeature({
  name: 'wear-factors',
  calculators: [wearFactorsLiveCalculator, ...WEAR_FACTORS_LEVEL_CALCULATORS, wearFactorsRefinedCalculator],
  topics: [],
  entries: WEAR_FACTORS_ENTRIES,
  estimators: WEAR_FACTORS_ESTIMATORS,
});

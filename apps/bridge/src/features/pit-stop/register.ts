import { PIT_STOP_ENTRIES, PIT_STOP_ESTIMATORS, PIT_STOP_LEVEL_CALCULATORS, pitStopRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `pit-stop` (race model, Plan 1 F8, Plan 2 E1): a driver's stop time, σ_stop, repair time and release gap. Its entries and
 * estimators (C62a); per estimator M8's round and refined calculator (live tags `pitStops`, `spans:car-activity-race`);
 * the unit's `pit-stop-refined`, a calculator no unit reads yet; no topic.
 */
export default defineFeature({
  name: 'pit-stop',
  calculators: [...PIT_STOP_LEVEL_CALCULATORS, pitStopRefinedCalculator],
  topics: [],
  entries: PIT_STOP_ENTRIES,
  estimators: PIT_STOP_ESTIMATORS,
});

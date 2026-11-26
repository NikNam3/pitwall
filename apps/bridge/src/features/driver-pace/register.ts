import { DRIVER_PACE_CONFIG, DRIVER_PACE_ENTRIES, DRIVER_PACE_ESTIMATORS, DRIVER_PACE_LEVEL_CALCULATORS, driverPaceRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `driver-pace` (race model, Plan 1 F8, Plan 2 E11, E9): every driver's push pace offset, own AI difficulty slope and race
 * mode. Its entries and estimators `driver-pace.offset`, `.difficulty-slope`, `.race-mode` (C62a); per estimator M8's
 * round and refined calculator (live tags `laps`, with the stints and weather its statistic reads); the unit's
 * `driver-pace-refined`, a calculator no unit reads yet; its
 * config (`fieldWindowMs`, C47); no topic.
 */
export default defineFeature({
  name: 'driver-pace',
  calculators: [...DRIVER_PACE_LEVEL_CALCULATORS, driverPaceRefinedCalculator],
  topics: [],
  config: [DRIVER_PACE_CONFIG],
  entries: DRIVER_PACE_ENTRIES,
  estimators: DRIVER_PACE_ESTIMATORS,
});

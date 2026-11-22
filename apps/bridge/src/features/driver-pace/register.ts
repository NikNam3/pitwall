import { DRIVER_PACE_ENTRIES, driverPaceRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `driver-pace` (race model, Plan 1 F8): every driver's pace offset, own AI difficulty slope and race mode. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'driver-pace',
  calculators: [driverPaceRefinedCalculator],
  topics: [],
  entries: DRIVER_PACE_ENTRIES,
});

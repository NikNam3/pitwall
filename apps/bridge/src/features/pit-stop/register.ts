import { PIT_STOP_ENTRIES, pitStopRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `pit-stop` (race model, Plan 1 F8): a driver's stationary time and a track's stop noise. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'pit-stop',
  calculators: [pitStopRefinedCalculator],
  topics: [],
  entries: PIT_STOP_ENTRIES,
});

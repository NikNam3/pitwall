import { WET_PACE_ENTRIES, wetPaceRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `wet-pace` (race model, Plan 1 F8): a compound's wet slope and a driver's wet value. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'wet-pace',
  calculators: [wetPaceRefinedCalculator],
  topics: [],
  entries: WET_PACE_ENTRIES,
});

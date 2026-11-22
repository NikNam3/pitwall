import { RATING_SLOPE_ENTRIES, ratingSlopeRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `rating-slope` (race model, Plan 1 F8): the lap time per pace-rating point by session kind and its family value. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'rating-slope',
  calculators: [ratingSlopeRefinedCalculator],
  topics: [],
  entries: RATING_SLOPE_ENTRIES,
});

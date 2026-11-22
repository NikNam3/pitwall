import { RATINGS_ENTRIES, ratingsRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `ratings` (race model, Plan 1 F8): the game's driver ratings, never learned. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'ratings',
  calculators: [ratingsRefinedCalculator],
  topics: [],
  entries: RATINGS_ENTRIES,
});

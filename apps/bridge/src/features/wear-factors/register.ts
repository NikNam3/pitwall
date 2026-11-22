import { WEAR_FACTORS_ENTRIES, wearFactorsRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `wear-factors` (race model, Plan 1 F8): the wear factors of the compound, the track and the driver. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'wear-factors',
  calculators: [wearFactorsRefinedCalculator],
  topics: [],
  entries: WEAR_FACTORS_ENTRIES,
});

import { WEAR_TERMS_ENTRIES, wearTermsRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `wear-terms` (race model, Plan 1 F8): a compound's drying, heat and neutralised wear terms. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'wear-terms',
  calculators: [wearTermsRefinedCalculator],
  topics: [],
  entries: WEAR_TERMS_ENTRIES,
});

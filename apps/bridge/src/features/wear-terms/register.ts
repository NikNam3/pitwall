import { WEAR_TERMS_ENTRIES, WEAR_TERMS_ESTIMATORS, WEAR_TERMS_LEVEL_CALCULATORS, wearTermsRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `wear-terms` (race model, Plan 1 F8, Plan 2 E13): a compound's drying, heat and neutralised wear terms. Its entries
 * and estimators (C62a: the SC and VSC factors; drying and heat deferred, R31); per estimator M8's round and refined
 * calculator (live tags `laps`, `weather`); the unit's `wear-terms-refined`, a calculator no unit reads yet; no topic.
 */
export default defineFeature({
  name: 'wear-terms',
  calculators: [...WEAR_TERMS_LEVEL_CALCULATORS, wearTermsRefinedCalculator],
  topics: [],
  entries: WEAR_TERMS_ENTRIES,
  estimators: WEAR_TERMS_ESTIMATORS,
});

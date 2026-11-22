import { IMPERFECTION_ENTRIES, imperfectionRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `imperfection` (race model, Plan 1 F8): a driver's small-mistake distribution. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'imperfection',
  calculators: [imperfectionRefinedCalculator],
  topics: [],
  entries: IMPERFECTION_ENTRIES,
});

import { IMPERFECTION_ENTRIES, IMPERFECTION_ESTIMATORS, IMPERFECTION_LEVEL_CALCULATORS, imperfectionRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `imperfection` (race model Plan 1 F8, Plan 2 E18): a driver's small-mistake distribution. Its entries (C62a), its
 * estimator, M8's round and refined calculators of it (the refined one reads `mistakes`' output, C43), and the unit's
 * refined output over them; no topic. Only consumers read it.
 */
export default defineFeature({
  name: 'imperfection',
  calculators: [...IMPERFECTION_LEVEL_CALCULATORS, imperfectionRefinedCalculator],
  topics: [],
  entries: IMPERFECTION_ENTRIES,
  estimators: IMPERFECTION_ESTIMATORS,
});

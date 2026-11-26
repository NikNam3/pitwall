import { TYRE_WARMUP_ENTRIES, TYRE_WARMUP_ESTIMATORS, TYRE_WARMUP_LEVEL_CALCULATORS, tyreWarmupRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `tyre-warmup` (race model, Plan 1 F8, Plan 2 E10): a set's cold-tyre loss on its first two laps. Its entries and
 * estimators (C62a); per estimator M8's round and refined calculator (live tags `laps`, `miniSectors`, each reading E's
 * session value); the unit's `tyre-warmup-refined`, a calculator no unit reads yet; no topic.
 */
export default defineFeature({
  name: 'tyre-warmup',
  calculators: [...TYRE_WARMUP_LEVEL_CALCULATORS, tyreWarmupRefinedCalculator],
  topics: [],
  entries: TYRE_WARMUP_ENTRIES,
  estimators: TYRE_WARMUP_ESTIMATORS,
});

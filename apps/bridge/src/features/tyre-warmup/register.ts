import { TYRE_WARMUP_ENTRIES, tyreWarmupRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `tyre-warmup` (race model, Plan 1 F8): a set's cold-tyre loss on its first two laps. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'tyre-warmup',
  calculators: [tyreWarmupRefinedCalculator],
  topics: [],
  entries: TYRE_WARMUP_ENTRIES,
});

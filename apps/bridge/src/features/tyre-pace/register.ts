import { TYRE_PACE_ENTRIES, tyrePaceRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `tyre-pace` (race model, Plan 1 F8): a compound's fresh-set offset and pace loss per % of wear. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'tyre-pace',
  calculators: [tyrePaceRefinedCalculator],
  topics: [],
  entries: TYRE_PACE_ENTRIES,
});

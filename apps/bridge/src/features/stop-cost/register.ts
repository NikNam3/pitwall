import { stopCostCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `stop-cost` (race model Plan 2 C2; math §2.4): a pit stop's cost per car and condition, for the car's driver role at
 * the frame, from the refined outputs of `pit-loss` and `pit-stop`. A calculator no unit reads yet; no topic (C42).
 */
export default defineFeature({
  name: 'stop-cost',
  calculators: [stopCostCalculator],
  topics: [],
});

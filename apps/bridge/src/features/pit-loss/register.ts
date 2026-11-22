import { PIT_LOSS_CONFIG, PIT_LOSS_ENTRIES, PIT_LOSS_PRIORS, pitLossCalculator, pitLossRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `pit-loss`: the time a stop costs per condition (spec 4.3), a calculator that `pit-losses` reads; no topic of its own.
 * Its priors entries (`pitLoss.ms.<condition>`) run in the bridge's priors store (C62a).
 */
export default defineFeature({
  name: 'pit-loss',
  calculators: [pitLossCalculator, pitLossRefinedCalculator],
  topics: [],
  config: [PIT_LOSS_CONFIG],
  priors: [PIT_LOSS_PRIORS],
  // the race model's entries and the skeleton of their refined output (Plan 1 F8)
  entries: PIT_LOSS_ENTRIES,
});

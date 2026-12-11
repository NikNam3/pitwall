import { PIT_LOSS_CONFIG, PIT_LOSS_ENTRIES, PIT_LOSS_ESTIMATORS, PIT_LOSS_LEVEL_CALCULATORS, pitLossCalculator, pitLossRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `pit-loss`: the session's observed stops (spec 4.3), a calculator that `pit-losses` reads; no topic of its own and no
 * priors (simulator switch Task F: the loss blend's priors went, `stop-cost` owns a stop's cost, C43). The race model's
 * entries and estimators (Plan 1 F8, Plan 2 E2: the lane loss per condition, the in-lap share); per estimator M8's round
 * and refined calculator (live tags `pitStops`, `miniSectors`); the unit's `pit-loss-refined`, which the lane value's
 * source reads.
 */
export default defineFeature({
  name: 'pit-loss',
  calculators: [pitLossCalculator, ...PIT_LOSS_LEVEL_CALCULATORS, pitLossRefinedCalculator],
  topics: [],
  config: [PIT_LOSS_CONFIG],
  entries: PIT_LOSS_ENTRIES,
  estimators: PIT_LOSS_ESTIMATORS,
});

import {
  PIT_LOSS_CONFIG,
  PIT_LOSS_ENTRIES,
  PIT_LOSS_ESTIMATORS,
  PIT_LOSS_LEVEL_CALCULATORS,
  PIT_LOSS_PRIORS,
  pitLossCalculator,
  pitLossRefinedCalculator,
} from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `pit-loss`: the time a stop costs per condition (spec 4.3), a calculator that `pit-losses` reads; no topic of its own.
 * Its priors entries (`pitLoss.ms.<condition>`) run in the bridge's priors store (C62a). The race model's entries and
 * estimators (Plan 1 F8, Plan 2 E2: the lane loss per condition, the in-lap share); per estimator M8's round and refined
 * calculator (live tags `pitStops`, `miniSectors`); the unit's `pit-loss-refined`, a calculator no unit reads yet.
 */
export default defineFeature({
  name: 'pit-loss',
  calculators: [pitLossCalculator, ...PIT_LOSS_LEVEL_CALCULATORS, pitLossRefinedCalculator],
  topics: [],
  config: [PIT_LOSS_CONFIG],
  priors: [PIT_LOSS_PRIORS],
  entries: PIT_LOSS_ENTRIES,
  estimators: PIT_LOSS_ESTIMATORS,
});

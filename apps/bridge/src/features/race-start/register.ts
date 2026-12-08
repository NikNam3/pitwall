import { defineFeature } from '../feature.ts';

/**
 * `race-start` (race model run5 revision §2.1, R82): the standing start's extra time on race laps 1 and 2; no topic.
 * Supervisor pre-step: registered empty; FIXRUN5's worker adds its entries, estimators, round and refined calculators
 * (as `tyre-warmup`'s feature).
 */
export default defineFeature({
  name: 'race-start',
  calculators: [],
  topics: [],
});

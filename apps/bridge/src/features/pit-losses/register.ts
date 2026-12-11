import { pitLossesCalculator } from '@pitwall/analysis';
import { bindState, defineFeature } from '../feature.ts';

/**
 * `pit-losses`: per condition the player car's stop and this session's observed stops (`pitLosses.track`, spec 5;
 * simulator switch Task F). `pit-loss`, `stop-cost` and `pit-loss-refined` are registered by their own features.
 */
export default defineFeature({
  name: 'pit-losses',
  calculators: [pitLossesCalculator],
  topics: [bindState('pitLosses.track', pitLossesCalculator)],
});

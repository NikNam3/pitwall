import { MISTAKES_CONFIG, mistakesCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `mistakes` (F6): per car the mini-sectors it lost time in against its own reference, by cause; a calculator other
 * units read (no topic, C42), with its config (C47).
 */
export default defineFeature({
  name: 'mistakes',
  calculators: [mistakesCalculator],
  config: [MISTAKES_CONFIG],
  topics: [],
});

import { CAR_PACE_ENTRIES, carPaceRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `car-pace` (race model, Plan 1 F8): a team's car pace offset (the car block). Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'car-pace',
  calculators: [carPaceRefinedCalculator],
  topics: [],
  entries: CAR_PACE_ENTRIES,
});

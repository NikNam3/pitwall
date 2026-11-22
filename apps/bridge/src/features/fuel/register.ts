import { FUEL_ENTRIES, fuelCalculator, fuelRefinedCalculator } from '@pitwall/analysis';
import { bindState, defineFeature, selectCar } from '../feature.ts';

/** `fuel`: fuel, burn and margin per car in the session (`fuel.car`). */
export default defineFeature({
  name: 'fuel',
  calculators: [fuelCalculator, fuelRefinedCalculator],
  topics: [bindState('fuel.car', fuelCalculator, selectCar)],
  // the race model's entries and the skeleton of their refined output (Plan 1 F8)
  entries: FUEL_ENTRIES,
});

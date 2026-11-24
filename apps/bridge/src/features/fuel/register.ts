import { FUEL_CONFIG, FUEL_ENTRIES, FUEL_ESTIMATORS, FUEL_LEVEL_CALCULATORS, fuelCalculator, fuelRefinedCalculator } from '@pitwall/analysis';
import { bindState, defineFeature, selectCar } from '../feature.ts';

/**
 * `fuel`: fuel, burn and margin per car in the session (`fuel.car`). The race model's entries and estimators (Plan 1
 * F8, Plan 2 E14; C62a); per estimator M8's round and refined calculator (live tags `laps`, `weather`); the unit's `fuel-refined`, a
 * calculator no unit reads yet.
 */
export default defineFeature({
  name: 'fuel',
  calculators: [fuelCalculator, ...FUEL_LEVEL_CALCULATORS, fuelRefinedCalculator],
  topics: [bindState('fuel.car', fuelCalculator, selectCar)],
  config: [FUEL_CONFIG],
  entries: FUEL_ENTRIES,
  estimators: FUEL_ESTIMATORS,
});

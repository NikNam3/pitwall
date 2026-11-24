import { INCIDENT_RATES_ENTRIES, INCIDENT_RATES_ESTIMATORS, INCIDENT_RATES_LEVEL_CALCULATORS, incidentRatesRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `incident-rates` (race model Plan 1 F8, Plan 2 E16): a driver's retirement and big-mistake chances and the big
 * mistake's size. Its entries (C62a), its estimators, per estimator M8's round and refined calculators (the big
 * mistakes read `mistakes`' output, C43), and the unit's refined output over them; no topic. Only consumers read it.
 */
export default defineFeature({
  name: 'incident-rates',
  calculators: [...INCIDENT_RATES_LEVEL_CALCULATORS, incidentRatesRefinedCalculator],
  topics: [],
  entries: INCIDENT_RATES_ENTRIES,
  estimators: INCIDENT_RATES_ESTIMATORS,
});

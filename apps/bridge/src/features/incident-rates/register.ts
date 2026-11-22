import { INCIDENT_RATES_ENTRIES, incidentRatesRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `incident-rates` (race model, Plan 1 F8): a driver's retirement and big-mistake chances and the big mistake's size. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'incident-rates',
  calculators: [incidentRatesRefinedCalculator],
  topics: [],
  entries: INCIDENT_RATES_ENTRIES,
});

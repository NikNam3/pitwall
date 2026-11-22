import { RACE_HAZARD_CONFIG, RACE_HAZARD_ENTRIES, raceHazardCalculator, raceHazardRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/** `race-hazard`: the SC and VSC chances per remaining lap (SP4.3b spec §5.2), a calculator the strategy units read; no topic. */
export default defineFeature({
  name: 'race-hazard',
  calculators: [raceHazardCalculator, raceHazardRefinedCalculator],
  topics: [],
  config: [RACE_HAZARD_CONFIG],
  // the race model's entries and the skeleton of their refined output (Plan 1 F8)
  entries: RACE_HAZARD_ENTRIES,
});

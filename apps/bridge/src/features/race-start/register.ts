import { RACE_START_ENTRIES, RACE_START_ESTIMATORS, RACE_START_LEVEL_CALCULATORS, raceStartRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `race-start` (race model run5 revision §2.1, R82): the standing start's extra time on race laps 1 and 2. Its entries
 * and estimators (C62a); per estimator M8's round and refined calculator (live tags the laps and the grid facts, each
 * reading E's and the driver roles' session values, R88); the unit's `race-start-refined`; no topic (C42).
 */
export default defineFeature({
  name: 'race-start',
  calculators: [...RACE_START_LEVEL_CALCULATORS, raceStartRefinedCalculator],
  topics: [],
  entries: RACE_START_ENTRIES,
  estimators: RACE_START_ESTIMATORS,
});

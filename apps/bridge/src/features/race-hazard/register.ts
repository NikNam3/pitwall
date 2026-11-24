import {
  RACE_HAZARD_CONFIG,
  RACE_HAZARD_ENTRIES,
  RACE_HAZARD_ESTIMATORS,
  raceHazardCalculator,
  raceHazardRefinedCalculator,
  raceHazardScDurationNoiseRefined,
  raceHazardScDurationNoiseRound,
  raceHazardScDurationRefined,
  raceHazardScDurationRound,
  raceHazardScRefined,
  raceHazardScRound,
  raceHazardVscDurationNoiseRefined,
  raceHazardVscDurationNoiseRound,
  raceHazardVscDurationRefined,
  raceHazardVscDurationRound,
  raceHazardVscRefined,
  raceHazardVscRound,
} from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/** `race-hazard`: the SC and VSC chances per remaining lap (SP4.3b spec §5.2), a calculator the strategy units read; no topic. */
export default defineFeature({
  name: 'race-hazard',
  calculators: [
    raceHazardCalculator,
    // the race model's refinement (Plan 2 E15, M8): per estimator its round and refined calculators, then the unit's
    raceHazardScRound,
    raceHazardScRefined,
    raceHazardVscRound,
    raceHazardVscRefined,
    raceHazardScDurationRound,
    raceHazardScDurationRefined,
    raceHazardVscDurationRound,
    raceHazardVscDurationRefined,
    raceHazardScDurationNoiseRound,
    raceHazardScDurationNoiseRefined,
    raceHazardVscDurationNoiseRound,
    raceHazardVscDurationNoiseRefined,
    raceHazardRefinedCalculator,
  ],
  topics: [],
  config: [RACE_HAZARD_CONFIG],
  entries: RACE_HAZARD_ENTRIES,
  estimators: RACE_HAZARD_ESTIMATORS,
});

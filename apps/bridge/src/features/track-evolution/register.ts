import { TRACK_EVOLUTION_ENTRIES, TRACK_EVOLUTION_ESTIMATORS, TRACK_EVOLUTION_LEVEL_CALCULATORS, trackEvolutionRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `track-evolution` (race model, Plan 1 F8, Plan 2 E4): a track's fuel effect and evolution (one block). Its entries and
 * estimator (C62a); M8's round and refined calculator of the estimator (live tags `laps`); the unit's
 * `track-evolution-refined`, a calculator no unit reads yet; no topic.
 */
export default defineFeature({
  name: 'track-evolution',
  calculators: [...TRACK_EVOLUTION_LEVEL_CALCULATORS, trackEvolutionRefinedCalculator],
  topics: [],
  entries: TRACK_EVOLUTION_ENTRIES,
  estimators: TRACK_EVOLUTION_ESTIMATORS,
});

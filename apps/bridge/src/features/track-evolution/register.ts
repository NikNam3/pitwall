import { TRACK_EVOLUTION_ENTRIES, trackEvolutionRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `track-evolution` (race model, Plan 1 F8): a track's fuel effect and evolution (one block). Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'track-evolution',
  calculators: [trackEvolutionRefinedCalculator],
  topics: [],
  entries: TRACK_EVOLUTION_ENTRIES,
});

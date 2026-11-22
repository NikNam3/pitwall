import { SESSION_LEVELS_ENTRIES, sessionLevelsRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `session-levels` (race model, Plan 1 F8): the session and round level spreads, each track's base lap and the AI difficulty slope. Its entries (C62a) and the skeleton of their refined output, a calculator
 * no unit reads yet; no topic. Its estimators come with Plan 2.
 */
export default defineFeature({
  name: 'session-levels',
  calculators: [sessionLevelsRefinedCalculator],
  topics: [],
  entries: SESSION_LEVELS_ENTRIES,
});

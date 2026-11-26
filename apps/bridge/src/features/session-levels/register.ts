import { SESSION_LEVELS_ENTRIES, SESSION_LEVELS_ESTIMATORS, SESSION_LEVELS_LEVEL_CALCULATORS, sessionLevelsRefinedCalculator } from '@pitwall/analysis';
import { defineFeature } from '../feature.ts';

/**
 * `session-levels` (race model, Plan 1 F8, Plan 2 E5): the session and round level spreads, each track's base lap and
 * the AI difficulty slope. Its entries and estimators (C62a: E5's `tau-session`; E8's `levels` follows); per estimator
 * M8's round and refined calculator; the unit's `session-levels-refined`, a calculator no unit reads yet; no topic.
 */
export default defineFeature({
  name: 'session-levels',
  calculators: [...SESSION_LEVELS_LEVEL_CALCULATORS, sessionLevelsRefinedCalculator],
  topics: [],
  entries: SESSION_LEVELS_ENTRIES,
  estimators: SESSION_LEVELS_ESTIMATORS,
});

// `session-levels`' estimators (race model Plan 2 E5, then E8): a type-only stub of the test phase; the implement phase
// fills the registry (`session-levels.tau-session`, design §8, math §3).
import type { Estimator } from '@pitwall/engine/readers';

/** The unit's estimators, in chain order (C62a). */
export const SESSION_LEVELS_ESTIMATORS: readonly Estimator<unknown>[] = [];

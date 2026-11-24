// `race-interaction`'s estimators (race model Plan 2 E17; math §2.8, §3.2; R44, R60, R61, R65): a track's pass
// difficulty (the field's passes per braking zone against the pace advantage, a logistic fit per session pooled with
// its levels) and a driver role's racecraft against it. A type-only stub of the test phase: no estimator yet (the
// implement phase builds them).
import type { ChangeTrigger, Estimator, EstimatorId } from '@pitwall/engine/readers';

/** How an estimator's refined calculator reads this session (M8's `refinedCalculator` spec): its live triggers. */
export type RaceInteractionLive = { live: readonly ChangeTrigger[] };

/** The unit's estimators: `race-interaction.pass-difficulty`, `race-interaction.racecraft`. */
export const RACE_INTERACTION_ESTIMATORS: readonly Estimator<unknown>[] = [];

/** Per estimator, its refined calculator's spec. */
export const RACE_INTERACTION_LIVE: Readonly<Record<EstimatorId, RaceInteractionLive>> = {};

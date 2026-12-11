// `pit-loss` (spec 4.3): the session's observed stops (each stop's loss and use, per condition the median stationary
// time and the counted stops), the race model's entries, estimators and refined values of the pit lane, the lane value's
// source (`lane-source.ts`) and the whole stop against the green laps (`whole-stop.ts`). A stop's cost is `stop-cost`'s
// (simulator switch Task F, C43); the old blend's `lossMs` and in-lap share stay until Task Y. A calculator: no topic.
import type { PitLosses } from '@pitwall/domain';

// not `phaseRow`: degradation's carries that name in the package index
export { PIT_LOSS_BEHAVIOUR, type PitLossEffect } from './behaviour.ts';
export { pitLossAsOf } from './as-of.ts';
export * from './config.ts';
export * from './priors.ts';
export { stopLoss, type PitLossConfig, type PitLossOptions } from './loss.ts';

/** The calculator id. */
export const PIT_LOSS = 'pit-loss';

/** The output: per condition the loss with its source, and every car's stops of the session in lap order. */
export type PitLossOutput = PitLosses;
export * from './entries.ts';
export * from './estimators.ts';
export * from './refined.ts';
export { fileStatedNumber } from './file-layer.ts';

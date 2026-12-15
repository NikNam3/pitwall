// `pit-loss` (spec 4.3): the session's observed stops (each stop's loss and use, per condition the median stationary
// time and the counted stops), the race model's entries, estimators and refined values of the pit lane, the lane value's
// source (`lane-source.ts`). A stop's cost is `stop-cost`'s (simulator switch Task F, C43). A calculator: no topic.

// not `phaseRow`: degradation's carries that name in the package index
export { PIT_LOSS_BEHAVIOUR, type PitLossEffect } from './behaviour.ts';
export { pitLossAsOf, type PitLossObserved, type PitLossOutput } from './as-of.ts';
export { PIT_CONDITIONS } from './conditions.ts';
export { stopLoss, type PitLossOptions } from './loss.ts';

/** The calculator id. */
export const PIT_LOSS = 'pit-loss';
export * from './entries.ts';
export * from './estimators.ts';
export * from './refined.ts';

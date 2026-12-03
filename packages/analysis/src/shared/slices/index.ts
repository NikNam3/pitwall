// Slices, rounds and conditions (race model Plan 1 Task M3): what every estimator and learning read a session through.
export { cleanLap, stopCondition, type StopCondition } from './conditions.ts';
export { isDriven, type DriverRole } from './driven.ts';
export { dryLap } from './dry.ts';
export { medianCleanLapMs, medianOf, sessionLapScaleMs } from './lap-scale.ts';
export { membershipSourceOf } from './membership.ts';
export { stopClasses, type DoubleStack, type StopClasses } from './stops.ts';
export { finalBasis, roundIdOf, rounds, type EarlierSession, type Round, type RoundSession } from './rounds.ts';
export { feedOf, sliceOf, type SliceInput } from './slice.ts';

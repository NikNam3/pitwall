// The engine as its readers see it (contract C6): analyses, the bridge's storage, hub, features and publishing, and the
// UI. Only domain-level types and protocol-free helpers; nothing here reaches `frame/frame.ts` or `@pitwall/protocol`
// (depcruise `readers-never-reach-the-game`). The adapter side (frames, `step`, the runner) is the package's main entry.
export type * from './state/engine-state.ts';
export type * from './state/basis-context.ts';
export type { LiveState } from './state/live-state.ts';
export type * from './util/deep-readonly.ts';
export type { FrameMetrics } from './frame/metrics.ts';
export { CalculatorRegistry, RegistryError, type RegistryErrorReason } from './calc/registry.ts';
export { defineConfig, type ConfigKey, type ConfigShape, type ConfigValue } from './calc/config.ts';
export { definePriors, priorsOf, type FallbackCtx, type PriorDecl, type PriorsCtx, type PriorsDecl, type StoredSource } from './calc/priors.ts';
export { defineProfiles, driversOf, type ProfileCtx, type ProfileEntryDecl, type ProfilesDecl, type StoredDriverSession } from './calc/profiles.ts';
export type { BlockObservation, CategoricalObservation, Estimator, EstimatorCtx, EstimatorId, FrameRange, Observation, ProfileValues, ReadValue, SessionSlice } from './calc/estimator-types.ts';
export { asOfEnded, asOfNow, asOfStored, runAsOf, runAsOfSeries, situationAtEnd, type AsOfFold, type AsOfFrame, type AsOfUnit, type AsOfView } from './calc/as-of.ts';
export { defineSimulator, type SimulatorMarker } from './calc/simulator.ts';
export { openSpansOf } from './calc/situation.ts';
export { InsightBook } from './calc/insight-book.ts';
export type { OnCalculatorRun, SchedulerBookkeeping, SchedulerInput, SchedulerOptions, SchedulerResult } from './calc/scheduler.ts';
export type {
  Cadence,
  ChangeTrigger,
  Calculator,
  CalculatorId,
  Dependency,
  EngineView,
  FeedMetricsView,
  IncrementalCalculator,
  InsightChange,
  Job,
  QuickCalculator,
} from './calc/types.ts';
export { isJobTrigger, jobCalculatorId } from './calc/types.ts';
export { createRng, type Rng } from './util/rng.ts';
export { copyPlain } from './util/copy-plain.ts';
export { ALL_CHANGE_TAGS, CHANGE_TAGS, type ChangeTag, type ClockFall, type ClockJump, type LapCorrection, type StepOutput } from './step/types.ts';
export { coverageOf, membershipOf, projectionAsOf, projectionLengths, situationAt, spansOverlapping, type Coverage, type MembershipSource } from './log/projection.ts';
export type { HistoryDelta, LogLengths, Projection, ProjectedList, ProjectionState } from './log/types.ts';
export { unknownLapEnd, type LapEndSamples } from './recorders/lap-samples.ts';
export { CAR_STATUS, carsInSessionOf } from './situations/car-status/in-session.ts';
export type { Situation } from './situations/situation.ts';
// The race model on profiles (C39, C62a, C62c): the estimator registry, the profiles a unit sees, and the one reader
// helper of the driver roles (no other code derives roles from the car-driver spans).
export { chainOrder, defineEstimator } from './calc/estimators.ts';
export { profilesOf, valueOf } from './calc/run-snapshot.ts';
export { driverRoleAt, driverRoleNow, profileFor, roleFramesOf } from './calc/roles.ts';

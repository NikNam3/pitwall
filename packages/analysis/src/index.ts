// The analyses (spec 4–7): one folder per unit; each folder's index exports its calculator id, output type and config.
export * from './alarms/index.ts';
export * from './battle/index.ts';
export { battleCalculator } from './battle/calculator.ts';
export * from './car-bands/index.ts';
export * from './car-bands/calculator.ts';
export * from './circle/index.ts';
export * from './crossover/index.ts';
export { crossoverCalculator } from './crossover/calculator.ts';
export * from './damage/index.ts';
export * from './degradation/index.ts';
export { degradationCalculator, degradationAsOf } from './degradation/calculator.ts';
export { damageCalculator } from './damage/calculator.ts';
export * from './ers/index.ts';
export * from './fuel/index.ts';
export * from './gaps/index.ts';
export { gapsCalculator } from './gaps/calculator.ts';
export { gapsToCar } from './gaps/gaps.ts';
export { gapperLines } from './shared/gapper-lines.ts';
export * from './incidents/index.ts';
export * from './lap-classes/index.ts';
export * from './lap-overview/index.ts';
export { lapOverviewCalculator } from './lap-overview/calculator.ts';
export * from './lap-times/index.ts';
export { lapTimesCalculator } from './lap-times/calculator.ts';
export { boardFor } from './lap-times/lap-times.ts';
export * from './mistakes/index.ts';
export { mistakesCalculator } from './mistakes/calculator.ts';
export { fuelCalculator } from './fuel/calculator.ts';
export * from './pace-delta/index.ts';
export * from './per-lap-rate/index.ts';
export * from './pit-loss/index.ts';
export { pitLossCalculator } from './pit-loss/calculator.ts';
export * from './pit-losses/index.ts';
export { pitLossesCalculator } from './pit-losses/calculator.ts';
export * from './pit-stop-count/index.ts';
export { pitStopCountCalculator } from './pit-stop-count/calculator.ts';
export * from './rain-outlook/index.ts';
export { rainOutlookCalculator } from './rain-outlook/calculator.ts';
export * from './raising-average/index.ts';
export { raisingAverageCalculator } from './raising-average/calculator.ts';
export * from './race-moment/index.ts';
export * from './session-remaining/index.ts';
export * from './stint-analysis/index.ts';
export { stintAnalysisCalculator } from './stint-analysis/calculator.ts';
export * from './talk-window/index.ts';
export { sessionRemainingCalculator } from './session-remaining/calculator.ts';
export { ersCalculator } from './ers/calculator.ts';
export { talkWindowCalculator } from './talk-window/calculator.ts';
export * from './track-positions/index.ts';
export { trackPositionsCalculator } from './track-positions/calculator.ts';
export * from './tyre-life/index.ts';
export { tyreLifeCalculator } from './tyre-life/calculator.ts';
export * from './tyre-model/index.ts';
export * from './tyre-wear/index.ts';
export * from './weather/index.ts';
export { weatherCalculator } from './weather/calculator.ts';
export * from './weekend-pace/index.ts';
export { tyreWearCalculator } from './tyre-wear/calculator.ts';
export { alarmsCalculator } from './alarms/calculator.ts';
export { incidentsCalculator } from './incidents/calculator.ts';
export { raceMomentCalculator } from './race-moment/calculator.ts';
export * from './pit-window/index.ts';
export { pitWindowCalculator } from './pit-window/calculator.ts';
export * from './rejoin/index.ts';
export { rejoinCalculator } from './rejoin/calculator.ts';
export { ghostLinesOf } from './rejoin/ghost-lines.ts';
export * from './rejoin-ghost/index.ts';
export { rejoinGhostCalculator } from './rejoin-ghost/calculator.ts';
export * from './sc-call/index.ts';
export { SIMULATOR as LAP_MODEL_SIMULATOR, lapTimeMs } from './lap-model/index.ts';
export * from './track-wetness/index.ts';
export { trackWetnessCalculator } from './track-wetness/calculator.ts';
export * from './rival-stops/index.ts';
export { rivalStopsCalculator } from './rival-stops/calculator.ts';
export { SIMULATOR as RACE_FORECAST_SIMULATOR, raceForecast } from './race-forecast/index.ts';
export * from './driver-noise/index.ts';
export { driverNoiseCalculator } from './driver-noise/calculator.ts';
export * from './race-interaction/index.ts';
export { raceInteractionCalculator } from './race-interaction/calculator.ts';
export * from './forecast-score/index.ts';
export * from './race-hazard/index.ts';
export {
  SIMULATOR as STRATEGY_DP_SIMULATOR,
  bestWith,
  solveDp,
  solveWorld,
  STRATEGY_DP_CONFIG,
  type DpCarParams,
  type DpFirst,
  type DpInput,
  type DpPlan,
  type DpResult,
  type DpSolution,
  type DpTable,
  type DpUnder,
  type DpWorld,
} from './strategy-dp/index.ts';
export {
  SIMULATOR as RACE_MONTE_CARLO_SIMULATOR,
  fieldPositions,
  raceMonteCarlo,
  scoreAll,
  scoreCalls,
  type CallCandidate,
  type CallInput,
  type CallOutcome,
  type CallResult,
  type FieldInput,
  type FieldResult,
  type McCandidate,
  type McConfig,
  type McInput,
  type McResult,
  type RivalRules,
} from './race-monte-carlo/index.ts';
export * from './strategy-overview/index.ts';
export * from './strategy/index.ts';
export * from './undercut/index.ts';
export * from './pit-sweep/index.ts';
export { FORECAST_FIELD_CONFIG } from './shared/forecast-field/config.ts';
export { FORECAST_UNITS } from './shared/forecast-field/index.ts';
export { wetParamsOf } from './shared/forecast-field/wet-params.ts';
// The race model's one source of values (simulator switch Task A; math §12; R92, R93).
export { drawnModelValues, MODEL_ESTIMATORS, MODEL_REFINED, modelReads, modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from './shared/model-values/index.ts';
export { planningInputFrom } from './shared/strategy-input/index.ts';
// The race model's entry catalogue and the owner units' refined-output skeletons (Plan 1 F8, C62a).
export { ALL_ENTRIES, entryOf, neutralOf, F1_25_TEAMS, ZERO_POINTS, type Neutral, type NeutralValues, type RefinedValues } from './shared/entries/index.ts';
export * from './car-pace/index.ts';
export * from './driver-pace/index.ts';
export * from './imperfection/index.ts';
export * from './incident-rates/index.ts';
export * from './pit-stop/index.ts';
export * from './race-start/index.ts';
export * from './stop-cost/index.ts';
export * from './ratings/index.ts';
export * from './session-levels/index.ts';
export * from './track-evolution/index.ts';
export * from './tyre-pace/index.ts';
export * from './tyre-warmup/index.ts';
export * from './wear-factors/index.ts';
export * from './wear-terms/index.ts';
export * from './wet-pace/index.ts';
export {
  cleanLap,
  dryLap,
  feedOf,
  finalBasis,
  isDriven,
  rounds,
  sliceOf,
  stopClasses,
  stopCondition,
  type DoubleStack,
  type DriverRole,
  type EarlierSession,
  type Round,
  type RoundSession,
  type SliceInput,
  type StopClasses,
  type StopCondition,
} from './shared/slices/index.ts';
export { FIELD_WINDOW_DEFAULT_MS, fieldReference, type LapResidual } from './shared/field-reference/index.ts';
export { fullResidualMs, lapFormulaMs, progressLapsAt, progressLapsIndex, statePartMs, warmupWindow, type LapState, type LapValues, type LossCurveMs } from './shared/lap-formula/index.ts';
// The statistic families, levels, age weights and the chain covariance every estimator builds on (race model Plan 2 M2b,
// review B5).
export * from './shared/estimation/index.ts';
// Refinement through the levels: session values, the round and refined calculators (race model Plan 2 M8, review B5).
export * from './shared/refine/index.ts';
// The refined and round calculators as of a frame (simulator switch Task Q; user B1 a; reviews N3, N4).
export { REFINED_AS_OF, ROUND_AS_OF, refinedAsOfReads } from './shared/refine/as-of.ts';
// The closure check: per window, what happened minus the model's terms (race model Plan 2 X1; R36, R50, R56).
export {
  closure,
  closureSummary,
  WINDOW_KINDS,
  windowsOf,
  type ClosureRow,
  type ClosureSettingCell,
  type ClosureStat,
  type ClosureSummary,
  type ClosureTrackCell,
  type Window,
  type WindowKind,
} from './shared/closure/index.ts';
export { learnedModel, type ClosureModel } from './shared/closure/learned.ts';
// The AI drivers' rating default β_guess · (pace − r_ref), its one owner (R60, R70; C43; B11FIX).
export { aiRatingDefault } from './shared/rating-default.ts';

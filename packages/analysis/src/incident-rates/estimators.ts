// `incident-rates`' estimators (race model Plan 2 E16; math §2.6, §2.7, §3.2; R43, R60, R61): a driver role's retirement
// and big-mistake chances per lap (counts over exposure, levels on the log-rate) and the big mistake's size. A type-only
// stub of the test phase: no estimator yet (the implement phase builds them).
import type { CalculatorId, ChangeTrigger, DeepReadonly, Estimator, EstimatorId, SessionSlice } from '@pitwall/engine/readers';

/** How an estimator's refined calculator reads this session (M8's `refinedCalculator` spec): its live triggers and, for F6's statistics, `liveFrom` `mistakes` (the statistic of its output over this session's slice). */
export type IncidentRatesLive = {
  live: readonly ChangeTrigger[];
  liveFrom?: { unit: CalculatorId; statistic: (output: unknown, slice: DeepReadonly<SessionSlice>) => unknown };
};

/** The unit's estimators: `incident-rates.retirement`, `incident-rates.big-mistake`, `incident-rates.big-mistake-size`. */
export const INCIDENT_RATES_ESTIMATORS: readonly Estimator<unknown>[] = [];

/** Per estimator, its refined calculator's spec. */
export const INCIDENT_RATES_LIVE: Readonly<Record<EstimatorId, IncidentRatesLive>> = {};

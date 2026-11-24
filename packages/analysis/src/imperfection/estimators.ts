// `imperfection`'s estimators (race model Plan 2 E18; math §2.7, §3.2, §8.1; design §8, §11; R60, R61, R62; C31, C43,
// C62a): `imperfection.distribution`, the block of a driver role's small-mistake scale and shape. Type-only stub of the
// test phase: the implement phase defines them.
import type { CalculatorId, ChangeTrigger, DeepReadonly, Estimator, EstimatorId, SessionSlice } from '@pitwall/engine/readers';

/** How an estimator's refined calculator reads this session (M8's `refinedCalculator` spec): its live triggers and `liveFrom` `mistakes`. */
export type ImperfectionLive = {
  live: readonly ChangeTrigger[];
  liveFrom?: { unit: CalculatorId; statistic: (output: unknown, slice: DeepReadonly<SessionSlice>) => unknown };
};

/** The unit's estimators (C62a). */
export declare const IMPERFECTION_ESTIMATORS: readonly Estimator<unknown>[];

/** Per estimator, its refined calculator's spec. */
export declare const IMPERFECTION_LIVE: Readonly<Record<EstimatorId, ImperfectionLive>>;

// Type-only stub (race-model Task M4, test phase): the implement phase writes the statistics cache here.
import type { CarId, SessionRef } from '@pitwall/domain';
import type { EstimatorId } from '@pitwall/engine/readers';

/**
 * The per-session statistics cache (C32, C62a): one statistic per estimator, estimator version, session, feed read and
 * rules version (the estimator's own `S`), in `<data dir>/profile-stats.sqlite`; rebuilt freely.
 */
export type StatsCache = {
  get(estimator: EstimatorId, version: number, session: SessionRef, feedCar: CarId, rulesVersion: string): unknown;
  put(estimator: EstimatorId, version: number, session: SessionRef, feedCar: CarId, rulesVersion: string, stat: unknown): void;
  clear(): void;
};

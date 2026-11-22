// Type-only stub of the test phase (race-model M1): the implement phase replaces it with the estimator registry (C62a,
// C86; math §8.1): `defineEstimator` and the chain order.
import type { Estimator } from './estimator-types.ts';

/** Declares a unit's estimator; throws when it has several entries (a block) without `blockBecause`. */
export declare function defineEstimator<S>(unit: string, e: Omit<Estimator<S>, 'unit'>): Estimator<S>;

/** The estimators in chain order (by `reads`, earlier first); throws on a cycle, naming both ids. */
export declare function chainOrder(es: readonly Estimator<unknown>[]): Estimator<unknown>[];

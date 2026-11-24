// The chain covariance (race-model math §8.1, §12; R18, R39): every total spread is a diagonal of one joint covariance.
import type { ChainedValue, LevelDraw, ValueRef } from '@pitwall/domain';

/**
 * One joint covariance, `A Aᵀ` with `A = (I − S)⁻¹ diag(σ_own)`, blocks inside (ties such as `Σ C_c = 0` kept), over
 * the learned layer; with `levels`, the second layer's level posteriors added given layer 1 (R39). Rows and columns in
 * `refs`' order.
 */
export const chainCovariance = (
  _values: readonly ChainedValue[],
  _levels: readonly LevelDraw[],
  _refs: readonly ValueRef[],
): number[][] => {
  throw new Error('M2b');
};

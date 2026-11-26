// A τ posterior as a stored value, and a no-data profile's τ (race-model math §4.3, R61, C86): the one owner (C43).
// Test-phase stub (TAUFIX): the implement phase fills these in.
import type { ProfileValue } from '@pitwall/domain';
import type { EstimatorCtx } from '@pitwall/engine/readers';
import type { TauPosterior } from './tau.ts';

/** A τ posterior as a stored value: its median ± half its 95 % interval in sds (`(hi − lo) / (2 z₀.₉₇₅)`). */
export const tauValue = (_p: TauPosterior, _ctx: EstimatorCtx): ProfileValue => {
  throw new Error('tauValue: not implemented (TAUFIX test phase)');
};

/**
 * A profile's τ with no data of its own: its population's τ as a log-normal widened by the spread of log τ between
 * profiles (median the population's; log sd √(spread.median² + s_P²), s_P the population's stored spread on the log
 * scale).
 */
export const noDataTau = (_population: TauPosterior, _spread: TauPosterior): TauPosterior => {
  throw new Error('noDataTau: not implemented (TAUFIX test phase)');
};

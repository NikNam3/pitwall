// Two or more hyperparameters (a term's round and session τ; design §6's Chung-type alternative, math §4.3).
import type { TauPrior } from './types.ts';

/**
 * MAP on the log scale with log-normal priors (no boundary at 0), quasi-Newton, spreads from the Hessian. `logLik` takes
 * every τ's log, in `priors`' order. `median`, `lo`, `hi` (2.5 % and 97.5 %) per τ on the τ scale; `cov` the log-τs'
 * covariance (the inverse Hessian). One hyperparameter keeps the grid (`tauPosterior`).
 */
export const penalisedMarginal = (
  _logLik: (logTaus: Float64Array) => number,
  _priors: readonly TauPrior[],
): { median: number[]; lo: number[]; hi: number[]; cov: number[][] } => {
  throw new Error('M2b');
};

// The linear family with its levels' τs learned (race-model math §3, §8.2; E4, E8; M2 ruling Q1: the grid is Plan 2's).
import type { LinearEstimate, LinearStat } from './linear.ts';
import type { TauPosterior } from './tau.ts';
import type { Prior, TauPrior } from './types.ts';

/**
 * `penalisedMarginal` over (τ_S, τ_W), t levels (ν); a τ given as a number is fixed (E8: E5's τ_S, so τ_S has one
 * estimator, review F6; E8's step 2 fixes τ_W too, review J7); one τ learned → the grid, none → neither. A fixed τ's
 * posterior is `null`.
 */
export type LinearTauEstimate = LinearEstimate & { tauSession: TauPosterior | null; tauRound: TauPosterior | null };

export const linearTau = (
  _s: LinearStat,
  _priors: readonly Prior[],
  _tau: { session: number | TauPrior; round: number | TauPrior },
  _sigma: number,
  _nu: number,
): LinearTauEstimate => {
  throw new Error('M2b');
};

// A count level (race-model math §3.2, R43): the level Student-t on the log-rate, its posterior by one-dimensional
// quadrature against each session's Poisson counts.
import type { TauPosterior } from './tau.ts';
import type { TauPrior } from './types.ts';

/**
 * The log-rate's posterior `logMean ± logSd` from the prior and each session's `events` over `exposure` (its age weight
 * `weight`), each session's log-rate deviating by its round and session level (Student-t, ν). A τ given as a number is
 * fixed; one given as a `TauPrior` is learned and its posterior returned (`tauRound`, `tauSession`).
 */
export const rateLevel = (
  _prior: { logMean: number; logSd: number },
  _tau: { round: number | TauPrior; session: number | TauPrior },
  _nu: number,
  _sessions: readonly { events: number; exposure: number; weight: number }[],
): { logMean: number; logSd: number; tauRound?: TauPosterior; tauSession?: TauPosterior } => {
  throw new Error('M2b');
};

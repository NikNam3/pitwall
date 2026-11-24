// Each profile's round and session τ of a kind-1 entry, pulled toward its population's (race-model math §4.3, R61).
import type { ProfileId } from '@pitwall/domain';
import type { TauPosterior } from './tau.ts';
import type { TauPrior } from './types.ts';

export type ProfileTaus = {
  population: { round: TauPosterior; session: TauPosterior };
  /** The spread of log τ between profiles. */
  spread: TauPosterior;
  byProfile: Record<ProfileId, { round: TauPosterior; session: TauPosterior }>;
};

/**
 * Per profile a 41 × 41 grid in (log τ_round, log τ_session) of its levels' marginal likelihood (`logLik`, Student-t,
 * ν); the population's pair and the spread of log τ between profiles by maximising the product of the grid-integrated
 * marginals (weak log-normal priors `parent` and `spread`, no boundary at 0); each profile's posterior on its grid given
 * them. A profile with no sessions (`logLik` ≡ 0) has the population's.
 */
export const profileTaus = (
  _profiles: readonly { id: ProfileId; logLik: (logTauRound: number, logTauSession: number) => number }[],
  _parent: { round: TauPrior; session: TauPrior },
  _spread: TauPrior,
): ProfileTaus => {
  throw new Error('M2b');
};

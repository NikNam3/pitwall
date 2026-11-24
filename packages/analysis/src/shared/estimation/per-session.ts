// Kind-1 entries of the robust and logistic families (design §6: "each levelled value is estimated by the
// pooled-sessions family"; review B3).
import type { PooledEstimate } from './pooled.ts';
import type { TauPosterior } from './tau.ts';
import type { Prior, TauPrior } from './types.ts';

/**
 * The family per session (its estimate ± SE), then pooled with its two τs (t, ν): each session's age weight `weight`
 * enters as the pooled family's `a_i` (math §9.6), `round` names its round.
 */
export const perSessionPooled = <S>(
  _family: { estimate(s: S): { value: number; se: number } },
  _sessions: readonly { s: S; weight: number; round: string }[],
  _prior: Prior,
  _tau: { session: TauPrior; round: TauPrior },
  _nu: number,
): PooledEstimate & { tauRound: TauPosterior } => {
  throw new Error('M2b');
};

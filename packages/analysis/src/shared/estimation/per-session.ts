// Kind-1 entries of the robust and logistic families (design §6: "each levelled value is estimated by the
// pooled-sessions family"; review B3).
import { pooled, type PooledEstimate, type PooledStat } from './pooled.ts';
import type { TauPosterior } from './tau.ts';
import type { Prior, TauPrior } from './types.ts';

/**
 * The family per session (its estimate ± SE), then pooled with its two τs (t, ν): each session's age weight `weight`
 * enters as the pooled family's `a_i` (math §9.6), `round` names its round.
 */
export const perSessionPooled = <S>(
  family: { estimate(s: S): { value: number; se: number } },
  sessions: readonly { s: S; weight: number; round: string }[],
  prior: Prior,
  tau: { session: TauPrior; round: TauPrior },
  nu: number,
): PooledEstimate & { tauRound: TauPosterior } => {
  let stat: PooledStat = pooled.empty;
  for (const session of sessions) {
    const own = family.estimate(session.s);
    stat = pooled.combine(stat, pooled.discount(pooled.of(own.value, own.se * own.se, session.round), session.weight));
  }
  return pooled.estimate(stat, prior, tau, nu);
};

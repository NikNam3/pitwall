// The statistic families and pooling helpers every estimator builds on (race-model math §3, §4.3, §6.1, §8.1, §8.2, §9.6,
// §12).
export type { Mergeable, Prior, TauPrior } from './types.ts';
export { normal, type NormalEstimate, type NormalFamily, type NormalStat, type Sigma } from './normal.ts';
export { rate, type RateEstimate, type RateFamily, type RateStat } from './rate.ts';
export {
  linear,
  type LinearEstimate,
  type LinearFamily,
  type LinearGroup,
  type LinearOptions,
  type LinearRow,
  type LinearStat,
} from './linear.ts';
export { linearTau, type LinearTauEstimate } from './linear-tau.ts';
export { pooled, type PooledEstimate, type PooledFamily, type PooledGroup, type PooledStat } from './pooled.ts';
export { perSessionPooled } from './per-session.ts';
export { erf, HUBER_PROPOSAL_2, huberSpread, pooledHuberSpread } from './huber-scale.ts';
export { robust, type RobustEstimate, type RobustFamily, type RobustStat, type RobustValue } from './robust.ts';
export { logistic, type LogisticFamily, type LogisticLevel, type LogisticRow, type LogisticStat } from './logistic.ts';
export { rateLevel } from './rate-level.ts';
export { tauPosterior, type TauGroup, type TauPosterior } from './tau.ts';
export { pairLogLik } from './pair.ts';
export { penalisedMarginal } from './penalised.ts';
export { profileTau, profileTaus, type ProfileTau, type ProfileTaus } from './profile-taus.ts';
export { noDataTau, noDataTauValue, storedTau, tauValue, type TauValueExtra } from './tau-value.ts';
export { shrink, type Shrunk } from './shrink.ts';
export { tMarginal, tShrink, tUpdate } from './student.ts';
export { levelsShift, sumToZero } from './levels.ts';
export { ageWeight } from './age.ts';
export { chainCovariance } from './chain.ts';
export { raceLengthBetween, settingPool, settingPoolBlock, settingPoolRate } from './setting-pool.ts';

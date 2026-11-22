// The statistic families and pooling helpers every estimator builds on (race-model math §3, §4.3, §6.1, §8.1, §8.2, §9.6).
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
export { pooled, type PooledEstimate, type PooledFamily, type PooledStat } from './pooled.ts';
export { robust, type RobustEstimate, type RobustFamily, type RobustStat, type RobustValue } from './robust.ts';
export { tauPosterior, type TauGroup, type TauPosterior } from './tau.ts';
export { shrink, type Shrunk } from './shrink.ts';
export { driftWeight, levelsShift, sumToZero } from './levels.ts';
export { rubin, type Imputed, type Refit } from './impute.ts';

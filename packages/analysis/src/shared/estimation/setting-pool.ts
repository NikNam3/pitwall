// Values per race-length setting (R68, R74; reviews K2, L5, M2, M7, N3): each setting's value pulled toward the
// pooled value; the parent enters once, on the pooled value.
import type { RaceLength } from '@pitwall/domain';
import type { TauPosterior } from './tau.ts';
import type { Prior, TauPrior } from './types.ts';

/**
 * The pooled value and each setting's from each setting group's data-only likelihood (a flat-prior estimate ± se, never
 * a group posterior), pooled under the given `between` (Student-t, ν); the parent enters once, on the pooled value; no
 * session counts twice.
 */
export const settingPool = (
  _bySetting: readonly { rl: RaceLength; value: number; se: number }[],
  _prior: Prior,
  _between: number,
  _nu: number,
): { pooled: { value: number; sd: number }; bySetting: Record<RaceLength, { value: number; sd: number }> } => {
  throw new Error('M2b');
};

/**
 * The rate form: each setting's per-session counts with that setting's τs (`rateLevel`'s likelihood, never total
 * counts; review M7), integrated on the log-rate (R43), finite for a setting with zero events.
 */
export const settingPoolRate = (
  _bySetting: readonly {
    rl: RaceLength;
    sessions: readonly { events: number; exposure: number; weight: number }[];
    tau: { round: number; session: number };
  }[],
  _prior: { logMean: number; logSd: number },
  _between: number,
  _nu: number,
): {
  pooled: { logMean: number; logSd: number };
  bySetting: Record<RaceLength, { logMean: number; logSd: number }>;
} => {
  throw new Error('M2b');
};

/**
 * Review M2: `<key>.raceLengthBetween`, a population value, learned once over every profile of the key from each
 * profile's data-only setting estimates (grid on log scale, neutral weak prior). Never per profile.
 */
export const raceLengthBetween = (
  _byProfile: readonly (readonly { rl: RaceLength; value: number; se: number }[])[],
  _prior: TauPrior,
  _nu: number,
): TauPosterior => {
  throw new Error('M2b');
};

/** The block form: a vector with its covariance shrunk jointly (E4's fuelEffect and evolution); `between` per element. */
export const settingPoolBlock = (
  _bySetting: readonly { rl: RaceLength; value: number[]; cov: number[][] }[],
  _prior: readonly Prior[],
  _between: readonly number[],
  _nu: number,
): {
  pooled: { value: number[]; cov: number[][] };
  bySetting: Record<RaceLength, { value: number[]; cov: number[][] }>;
} => {
  throw new Error('M2b');
};

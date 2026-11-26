// `imperfection`'s refined values (race model Plan 2 E18 on M8; C43, C62a): its estimator's M8 round calculator (the
// basis, `round:<id>`) and refined calculator (this session, `refined:<id>`, with its spec from `IMPERFECTION_LIVE`),
// and `imperfection-refined`, the one owner of the unit's refined values: M8's unit calculator over the estimator's
// refined output; `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { DISTRIBUTION, IMPERFECTION_ESTIMATORS, IMPERFECTION_LIVE } from './estimators.ts';

/** Per profile, `imperfection`'s refined value of each of its entries. */
export type ImperfectionRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const IMPERFECTION_REFINED = 'imperfection-refined';

const estimator = (id: string): Estimator<unknown> => {
  const e = IMPERFECTION_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`imperfection: no estimator ${id}`);
  return e;
};

const spec = IMPERFECTION_LIVE[DISTRIBUTION];
if (spec === undefined) throw new Error(`imperfection: no refined spec for ${DISTRIBUTION}`);

export const imperfectionDistributionRound: QuickCalculator<Known<DeepReadonly<RoundOutput>>> = roundCalculator(estimator(DISTRIBUTION));
export const imperfectionDistributionRefined: QuickCalculator<Known<DeepReadonly<LiveOutput>>> = refinedCalculator(estimator(DISTRIBUTION), spec);

/** Every round and refined calculator of the unit's estimators, as the feature registers them. */
export const IMPERFECTION_LEVEL_CALCULATORS = [imperfectionDistributionRound, imperfectionDistributionRefined] as const;

export const imperfectionRefinedCalculator: QuickCalculator<Known<DeepReadonly<ImperfectionRefined>>> = unitRefinedCalculator<ImperfectionRefined>(IMPERFECTION_REFINED, IMPERFECTION_ESTIMATORS);

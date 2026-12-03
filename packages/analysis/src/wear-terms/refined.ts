// `wear-terms`' refinement (race model Plan 1 F8, Plan 2 E13 on M8; C41, C43, C62a): per estimator M8's round
// calculator (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session; live tags the estimator
// table's row), and `wear-terms-refined`, the one owner of the unit's refined values: the union of the `refined:<id>`
// outputs (M8's `unitRefinedCalculator`); `unknown` without profiles (C3). Only the kind-1 SC and VSC factors of the
// compounds the roles name move (in logs); their τs, the deferred drying and heat terms and the population pass through.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { WEAR_TERMS_ESTIMATORS } from './estimators.ts';

/** Per profile, `wear-terms`'s refined value of each of its entries. */
export type WearTermsRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const WEAR_TERMS_REFINED = 'wear-terms-refined';

/**
 * The live tags each refined calculator reruns on and reads (C41): the estimator table's row (`laps`) and the weather
 * records `dryLaps` reads (R19); the car-driver spans its role frames come from the refined calculator reads itself.
 */
export const WEAR_TERMS_LIVE: readonly ChangeTrigger[] = ['laps', 'weather'];

const estimator = (id: string): Estimator<unknown> => {
  const e = WEAR_TERMS_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`wear-terms: no estimator ${id}`);
  return e;
};

const round = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));
const refined = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => refinedCalculator(estimator(id), { live: WEAR_TERMS_LIVE });

// each by name: the package's generic tests and registries collect named calculator exports
export const wearTermsNeutralisedScRoundCalculator = round('wear-terms.neutralised-sc');
export const wearTermsNeutralisedScRefinedCalculator = refined('wear-terms.neutralised-sc');
export const wearTermsNeutralisedVscRoundCalculator = round('wear-terms.neutralised-vsc');
export const wearTermsNeutralisedVscRefinedCalculator = refined('wear-terms.neutralised-vsc');

/** Every round and refined calculator of the unit: what its feature registers. */
export const WEAR_TERMS_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  wearTermsNeutralisedScRoundCalculator,
  wearTermsNeutralisedScRefinedCalculator,
  wearTermsNeutralisedVscRoundCalculator,
  wearTermsNeutralisedVscRefinedCalculator,
];

export const wearTermsRefinedCalculator: QuickCalculator<Known<DeepReadonly<WearTermsRefined>>> = unitRefinedCalculator<WearTermsRefined>(WEAR_TERMS_REFINED, WEAR_TERMS_ESTIMATORS);

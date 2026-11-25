// `wear-factors`' refinement (race model Plan 1 F8, Plan 2 E12 on M8; C41, C43, C62a): per estimator M8's round
// calculator (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session), and `wear-factors-refined`,
// the one owner of the unit's refined values: the union of the `refined:<id>` outputs (M8's `unitRefinedCalculator`);
// `unknown` without profiles (C3). Only kind-1 levels move: the lap noise, the field's level per slick compound and the
// driver's factor.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator } from '../shared/refine/index.ts';
import { WEAR_FACTORS_ESTIMATORS } from './estimators.ts';

/** Per profile, `wear-factors`'s refined value of each of its entries. */
export type WearFactorsRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const WEAR_FACTORS_REFINED = 'wear-factors-refined';

/**
 * The live tags each refined calculator reruns on: the estimator table's row (`laps`) plus every projection list and
 * machine its `measure` reads through `liveSlice` (C41): the weather (`dryLap`); the car-driver spans the refined
 * calculator reads itself.
 */
export const WEAR_FACTORS_LIVE: readonly ChangeTrigger[] = ['laps', 'weather'];

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const WEAR_FACTORS_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = WEAR_FACTORS_ESTIMATORS.flatMap((e: Estimator<unknown>) => [
  roundCalculator(e) as QuickCalculator<unknown>,
  refinedCalculator(e, { live: WEAR_FACTORS_LIVE }) as QuickCalculator<unknown>,
]);

export const wearFactorsRefinedCalculator: QuickCalculator<Known<DeepReadonly<WearFactorsRefined>>> = unitRefinedCalculator<WearFactorsRefined>(WEAR_FACTORS_REFINED, WEAR_FACTORS_ESTIMATORS);

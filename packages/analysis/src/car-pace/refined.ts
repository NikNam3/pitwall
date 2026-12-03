// `car-pace`'s refinement (race model Plan 1 F8, Plan 2 E7 on M8; C41, C43, C62a): M8's round calculator
// (`round:car-pace.offset`, the basis) and refined calculator (`refined:car-pace.offset`, this session; live tags the
// estimator table's row), and `car-pace-refined`, the one owner of the unit's refined values: the union of the
// `refined:<id>` output (M8's `unitRefinedCalculator`); `unknown` without profiles (C3). `car-pace.offset` is kind 2
// (no level, R24a, R30): every value passes through as the run snapshot holds it.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { CAR_PACE_ESTIMATORS } from './estimators.ts';

/** Per profile, `car-pace`'s refined value of each of its entries. */
export type CarPaceRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const CAR_PACE_REFINED = 'car-pace-refined';

/** The live tags each refined calculator reruns on (the estimator table's row): the laps. */
export const CAR_PACE_LIVE: readonly ChangeTrigger[] = ['laps'];

/**
 * The projection lists `measure` reads beyond the laps (C41; batch 5's lesson 2): the stints (`warmupWindow`) and the
 * weather (`dryLaps`). The refined calculator declares them with the row's tags, so it also reruns when one is recorded.
 */
const MEASURE_LISTS: readonly ChangeTrigger[] = ['stints', 'weather'];

const estimator = (id: string): Estimator<unknown> => {
  const e = CAR_PACE_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`car-pace: no estimator ${id}`);
  return e;
};

export const carPaceOffsetRoundCalculator: QuickCalculator<Known<DeepReadonly<RoundOutput>>> = roundCalculator(estimator('car-pace.offset'));
export const carPaceOffsetRefinedCalculator: QuickCalculator<Known<DeepReadonly<LiveOutput>>> = refinedCalculator(estimator('car-pace.offset'), { live: [...CAR_PACE_LIVE, ...MEASURE_LISTS] });

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const CAR_PACE_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [carPaceOffsetRoundCalculator, carPaceOffsetRefinedCalculator];

export const carPaceRefinedCalculator: QuickCalculator<Known<DeepReadonly<CarPaceRefined>>> = unitRefinedCalculator<CarPaceRefined>(CAR_PACE_REFINED, CAR_PACE_ESTIMATORS);

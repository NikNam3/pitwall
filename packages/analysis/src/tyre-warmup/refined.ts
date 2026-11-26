// `tyre-warmup`'s refinement (race model Plan 1 F8, Plan 2 E10 on M8; C41, C43, C62a): per estimator M8's round
// calculator (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session; live tags the estimator
// table's row, each reading E's session value, `refined:session-levels.levels`, R40), and `tyre-warmup-refined`, the one
// owner of the unit's refined values: the union of the two `refined:<id>` outputs (M8's `unitRefinedCalculator`);
// `unknown` without profiles (C3). Kind 1: each named slick's lap 1 and lap 2 move; τs, populations, inter and wet pass
// through (R57).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { TYRE_WARMUP_ESTIMATORS } from './estimators.ts';

/** Per profile, `tyre-warmup`'s refined value of each of its entries. */
export type TyreWarmupRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const TYRE_WARMUP_REFINED = 'tyre-warmup-refined';

/**
 * The live tags each refined calculator reruns on: the estimator table's row (the laps, the mini-sector crossings) and
 * what `measure` reads beyond them (C41; batch 5's lesson 2): the stints (`warmupWindow`), the weather (`dryLaps`) and
 * the car-location spans (pit exit, C26).
 */
export const TYRE_WARMUP_LIVE: readonly ChangeTrigger[] = ['laps', 'miniSectors', 'stints', 'weather', 'spans:car-location'];

const estimator = (id: string): Estimator<unknown> => {
  const e = TYRE_WARMUP_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`tyre-warmup: no estimator ${id}`);
  return e;
};
const round = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));
const refined = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => refinedCalculator(estimator(id), { live: TYRE_WARMUP_LIVE });

export const tyreWarmupLap1RoundCalculator = round('tyre-warmup.lap-1');
export const tyreWarmupLap1RefinedCalculator = refined('tyre-warmup.lap-1');
export const tyreWarmupLap2RoundCalculator = round('tyre-warmup.lap-2');
export const tyreWarmupLap2RefinedCalculator = refined('tyre-warmup.lap-2');

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const TYRE_WARMUP_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  tyreWarmupLap1RoundCalculator,
  tyreWarmupLap1RefinedCalculator,
  tyreWarmupLap2RoundCalculator,
  tyreWarmupLap2RefinedCalculator,
];

export const tyreWarmupRefinedCalculator: QuickCalculator<Known<DeepReadonly<TyreWarmupRefined>>> = unitRefinedCalculator<TyreWarmupRefined>(TYRE_WARMUP_REFINED, TYRE_WARMUP_ESTIMATORS);

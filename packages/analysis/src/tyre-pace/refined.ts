// `tyre-pace`'s refinement (race model Plan 1 F8, Plan 2 E3 on M8; C41, C43, C62a): per estimator M8's round calculator
// (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session; live tags the estimator table's row),
// and `tyre-pace-refined`, the one owner of the unit's refined values: the union of the four `refined:<id>` outputs
// (M8's `unitRefinedCalculator`); `unknown` without profiles (C3). Only the kind-1 values move (the loss scale at the
// session's setting, the lap noise); the kind-3 values pass through.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { IDS } from './common.ts';
import { TYRE_PACE_ESTIMATORS } from './estimators.ts';

/** Per profile, `tyre-pace`'s refined value of each of its entries. */
export type TyrePaceRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const TYRE_PACE_REFINED = 'tyre-pace-refined';

/** The live tags each refined calculator reruns on (the estimator table's row): the laps. */
export const TYRE_PACE_LIVE: readonly ChangeTrigger[] = ['laps'];

/**
 * The projection lists `measure` reads beyond the laps (C41; batch 5's lesson 2): the stints (`warmupWindow`) and the
 * weather (`dryLap`). A refined calculator declares them with the row's tags, so it also reruns when one is recorded.
 */
const MEASURE_LISTS: readonly ChangeTrigger[] = ['stints', 'weather'];

const estimator = (id: string): Estimator<unknown> => {
  const e = TYRE_PACE_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`tyre-pace: no estimator ${id}`);
  return e;
};
const round = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));
const refined = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => refinedCalculator(estimator(id), { live: [...TYRE_PACE_LIVE, ...MEASURE_LISTS] });

export const tyrePaceFreshOffsetRoundCalculator = round(IDS.freshOffset);
export const tyrePaceFreshOffsetRefinedCalculator = refined(IDS.freshOffset);
export const tyrePaceLossCurveRoundCalculator = round(IDS.lossCurve);
export const tyrePaceLossCurveRefinedCalculator = refined(IDS.lossCurve);
export const tyrePaceFieldLapNoiseRoundCalculator = round(IDS.fieldLapNoise);
export const tyrePaceFieldLapNoiseRefinedCalculator = refined(IDS.fieldLapNoise);
export const tyrePaceDriverLapNoiseRoundCalculator = round(IDS.driverLapNoise);
export const tyrePaceDriverLapNoiseRefinedCalculator = refined(IDS.driverLapNoise);
export const tyrePaceLossScaleRoundCalculator = round(IDS.lossScale);
export const tyrePaceLossScaleRefinedCalculator = refined(IDS.lossScale);

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const TYRE_PACE_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  tyrePaceFreshOffsetRoundCalculator,
  tyrePaceFreshOffsetRefinedCalculator,
  tyrePaceLossCurveRoundCalculator,
  tyrePaceLossCurveRefinedCalculator,
  tyrePaceFieldLapNoiseRoundCalculator,
  tyrePaceFieldLapNoiseRefinedCalculator,
  tyrePaceDriverLapNoiseRoundCalculator,
  tyrePaceDriverLapNoiseRefinedCalculator,
  tyrePaceLossScaleRoundCalculator,
  tyrePaceLossScaleRefinedCalculator,
];

export const tyrePaceRefinedCalculator: QuickCalculator<Known<DeepReadonly<TyrePaceRefined>>> = unitRefinedCalculator<TyrePaceRefined>(TYRE_PACE_REFINED, TYRE_PACE_ESTIMATORS);

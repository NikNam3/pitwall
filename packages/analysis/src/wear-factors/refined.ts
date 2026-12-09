// `wear-factors`' refinement (race model Plan 1 F8, Plan 2 E12 on M8; C41, C43, C62a): per estimator M8's round
// calculator (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session), and `wear-factors-refined`,
// the one owner of the unit's refined values: the union of the `refined:<id>` outputs (M8's `unitRefinedCalculator`);
// `unknown` without profiles (C3). Only kind-1 levels move: the field's lap noise and the driver's factor against it
// (R84), the field's level per slick compound and the driver's factor; field-swing's τs (D8, kind 3) never do.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { CalculatorId, ChangeTrigger, DeepReadonly, Estimator, QuickCalculator, SessionSlice } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { WEAR_FACTORS_ESTIMATORS } from './estimators.ts';
import { WEAR_FACTORS_LIVE_ID, wearLiveStatistic } from './live.ts';

/** Per profile, `wear-factors`'s refined value of each of its entries. */
export type WearFactorsRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const WEAR_FACTORS_REFINED = 'wear-factors-refined';

/**
 * The live tags each refined calculator reruns on: the estimator table's row (`laps`) plus every projection list and
 * machine its statistic reads through `liveSlice` (C41): the weather (`dryLaps`); the car-driver spans the refined
 * calculator reads itself. This session's laps reach it through `wear-factors-live` (`liveFrom`).
 */
export const WEAR_FACTORS_LIVE: readonly ChangeTrigger[] = ['laps', 'weather'];

/**
 * M8's `refinedCalculator` spec of every estimator of the unit (E12 round 4): its live tags and `liveFrom`, this session's
 * statistic from `wear-factors-live`'s output (C31, C43).
 */
export const WEAR_FACTORS_REFINED_SPEC: { live: readonly ChangeTrigger[]; liveFrom: { unit: CalculatorId; statistic: (output: unknown, slice: DeepReadonly<SessionSlice>) => unknown } } = {
  live: WEAR_FACTORS_LIVE,
  liveFrom: { unit: WEAR_FACTORS_LIVE_ID, statistic: wearLiveStatistic },
};

const estimator = (id: string): Estimator<unknown> => {
  const e = WEAR_FACTORS_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`wear-factors: no estimator ${id}`);
  return e;
};
const round = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));
const refined = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => refinedCalculator(estimator(id), WEAR_FACTORS_REFINED_SPEC);

// one export each, so every registry the package's exports feed finds them (the generic tests, C41, C44)
export const wearFactorsFieldSwingRoundCalculator = round('wear-factors.field-swing');
export const wearFactorsFieldSwingRefinedCalculator = refined('wear-factors.field-swing');
export const wearFactorsFieldLapNoiseRoundCalculator = round('wear-factors.field-lap-noise');
export const wearFactorsFieldLapNoiseRefinedCalculator = refined('wear-factors.field-lap-noise');
export const wearFactorsDriverLapNoiseRoundCalculator = round('wear-factors.driver-lap-noise');
export const wearFactorsDriverLapNoiseRefinedCalculator = refined('wear-factors.driver-lap-noise');
export const wearFactorsTyreRoundCalculator = round('wear-factors.tyre');
export const wearFactorsTyreRefinedCalculator = refined('wear-factors.tyre');
export const wearFactorsTrackCorrectionRoundCalculator = round('wear-factors.track-correction');
export const wearFactorsTrackCorrectionRefinedCalculator = refined('wear-factors.track-correction');
export const wearFactorsTrackCorrection16RoundCalculator = round('wear-factors.track-correction-16');
export const wearFactorsTrackCorrection16RefinedCalculator = refined('wear-factors.track-correction-16');
export const wearFactorsTrackCorrection17RoundCalculator = round('wear-factors.track-correction-17');
export const wearFactorsTrackCorrection17RefinedCalculator = refined('wear-factors.track-correction-17');
export const wearFactorsTrackCorrection18RoundCalculator = round('wear-factors.track-correction-18');
export const wearFactorsTrackCorrection18RefinedCalculator = refined('wear-factors.track-correction-18');
export const wearFactorsTrackCorrection19RoundCalculator = round('wear-factors.track-correction-19');
export const wearFactorsTrackCorrection19RefinedCalculator = refined('wear-factors.track-correction-19');
export const wearFactorsTrackCorrection20RoundCalculator = round('wear-factors.track-correction-20');
export const wearFactorsTrackCorrection20RefinedCalculator = refined('wear-factors.track-correction-20');
export const wearFactorsTrackCorrection21RoundCalculator = round('wear-factors.track-correction-21');
export const wearFactorsTrackCorrection21RefinedCalculator = refined('wear-factors.track-correction-21');
export const wearFactorsTrackCorrection22RoundCalculator = round('wear-factors.track-correction-22');
export const wearFactorsTrackCorrection22RefinedCalculator = refined('wear-factors.track-correction-22');
export const wearFactorsDriverRoundCalculator = round('wear-factors.driver');
export const wearFactorsDriverRefinedCalculator = refined('wear-factors.driver');

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const WEAR_FACTORS_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  wearFactorsFieldSwingRoundCalculator,
  wearFactorsFieldSwingRefinedCalculator,
  wearFactorsFieldLapNoiseRoundCalculator,
  wearFactorsFieldLapNoiseRefinedCalculator,
  wearFactorsDriverLapNoiseRoundCalculator,
  wearFactorsDriverLapNoiseRefinedCalculator,
  wearFactorsTyreRoundCalculator,
  wearFactorsTyreRefinedCalculator,
  wearFactorsTrackCorrectionRoundCalculator,
  wearFactorsTrackCorrectionRefinedCalculator,
  wearFactorsTrackCorrection16RoundCalculator,
  wearFactorsTrackCorrection16RefinedCalculator,
  wearFactorsTrackCorrection17RoundCalculator,
  wearFactorsTrackCorrection17RefinedCalculator,
  wearFactorsTrackCorrection18RoundCalculator,
  wearFactorsTrackCorrection18RefinedCalculator,
  wearFactorsTrackCorrection19RoundCalculator,
  wearFactorsTrackCorrection19RefinedCalculator,
  wearFactorsTrackCorrection20RoundCalculator,
  wearFactorsTrackCorrection20RefinedCalculator,
  wearFactorsTrackCorrection21RoundCalculator,
  wearFactorsTrackCorrection21RefinedCalculator,
  wearFactorsTrackCorrection22RoundCalculator,
  wearFactorsTrackCorrection22RefinedCalculator,
  wearFactorsDriverRoundCalculator,
  wearFactorsDriverRefinedCalculator,
];

export const wearFactorsRefinedCalculator: QuickCalculator<Known<DeepReadonly<WearFactorsRefined>>> = unitRefinedCalculator<WearFactorsRefined>(WEAR_FACTORS_REFINED, WEAR_FACTORS_ESTIMATORS);

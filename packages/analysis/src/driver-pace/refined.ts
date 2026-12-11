// `driver-pace`'s refinement (race model Plan 1 F8, Plan 2 E11 on M8; C41, C43, C62a): M8's round calculator
// (`round:driver-pace.offset`, the basis) and refined calculator (`refined:driver-pace.offset`, this session; live tags
// the estimator table's row), and `driver-pace-refined`, the one owner of the unit's refined values: the union of the
// `refined:<id>` outputs (M8's `unitRefinedCalculator`); `unknown` without profiles (C3). `driver-pace.offset` is kind 1
// (a driver role's term): its session level moves with this session's laps (R24a, R30), its start spread the whole
// term's (R45).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { DRIVER_PACE_ESTIMATORS } from './estimators.ts';

/** Per profile, `driver-pace`'s refined value of each of its entries. */
export type DriverPaceRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const DRIVER_PACE_REFINED = 'driver-pace-refined';

/** The live tags each refined calculator reruns on (the estimator table's row): the laps. */
export const DRIVER_PACE_LIVE: readonly ChangeTrigger[] = ['laps'];

/**
 * The projection lists `measure` reads beyond the laps (C41; batch 5's lesson 2): the stints (`warmupWindow`) and the
 * weather (`dryLaps`). The refined calculator declares them with the row's tags, so it also reruns when one is recorded.
 */
const MEASURE_LISTS: readonly ChangeTrigger[] = ['stints', 'weather'];

const estimator = (id: string): Estimator<unknown> => {
  const e = DRIVER_PACE_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`driver-pace: no estimator ${id}`);
  return e;
};

export const driverPaceOffsetRoundCalculator: QuickCalculator<Known<DeepReadonly<RoundOutput>>> = roundCalculator(estimator('driver-pace.offset'));
export const driverPaceOffsetRefinedCalculator: QuickCalculator<Known<DeepReadonly<LiveOutput>>> = refinedCalculator(estimator('driver-pace.offset'), {
  live: [...DRIVER_PACE_LIVE, ...MEASURE_LISTS],
});

// E9: the difficulty slope and race mode, kind 2 (no level, never refined: their refined values are the snapshot's,
// R24a, R30); their calculators read what the chain hands on (race mode, taught by races only, its levelReads' round
// outputs: review I5) and measure the same lists as the offset.
export const driverPaceDifficultySlopeRoundCalculator: QuickCalculator<Known<DeepReadonly<RoundOutput>>> = roundCalculator(estimator('driver-pace.difficulty-slope'));
export const driverPaceDifficultySlopeRefinedCalculator: QuickCalculator<Known<DeepReadonly<LiveOutput>>> = refinedCalculator(estimator('driver-pace.difficulty-slope'), {
  live: [...DRIVER_PACE_LIVE, ...MEASURE_LISTS],
});
export const driverPaceRaceModeRoundCalculator: QuickCalculator<Known<DeepReadonly<RoundOutput>>> = roundCalculator(estimator('driver-pace.race-mode'));
export const driverPaceRaceModeRefinedCalculator: QuickCalculator<Known<DeepReadonly<LiveOutput>>> = refinedCalculator(estimator('driver-pace.race-mode'), {
  live: [...DRIVER_PACE_LIVE, ...MEASURE_LISTS],
});

// R89: β (`driver-pace.rating-guess`), kind 3 (no level, never refined: its refined value is the snapshot's), measuring
// the offset's lists; first in chain order (the offset and car-pace read it)
export const driverPaceRatingGuessRoundCalculator: QuickCalculator<Known<DeepReadonly<RoundOutput>>> = roundCalculator(estimator('driver-pace.rating-guess'));
export const driverPaceRatingGuessRefinedCalculator: QuickCalculator<Known<DeepReadonly<LiveOutput>>> = refinedCalculator(estimator('driver-pace.rating-guess'), {
  live: [...DRIVER_PACE_LIVE, ...MEASURE_LISTS],
});

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const DRIVER_PACE_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  driverPaceRatingGuessRoundCalculator,
  driverPaceRatingGuessRefinedCalculator,
  driverPaceOffsetRoundCalculator,
  driverPaceOffsetRefinedCalculator,
  driverPaceDifficultySlopeRoundCalculator,
  driverPaceDifficultySlopeRefinedCalculator,
  driverPaceRaceModeRoundCalculator,
  driverPaceRaceModeRefinedCalculator,
];

export const driverPaceRefinedCalculator: QuickCalculator<Known<DeepReadonly<DriverPaceRefined>>> = unitRefinedCalculator<DriverPaceRefined>(DRIVER_PACE_REFINED, DRIVER_PACE_ESTIMATORS);

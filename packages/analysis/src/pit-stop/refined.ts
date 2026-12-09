// `pit-stop`'s refinement (race model Plan 1 F8, Plan 2 E1 on M8; R87; C43, C62a): per estimator M8's round calculator
// (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session; live tags the estimator table's row),
// and `pit-stop-refined`, the one owner of the unit's refined values: the union of the five `refined:<id>` outputs
// (M8's `unitRefinedCalculator`); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { PIT_STOP_ESTIMATORS } from './estimators.ts';

/** Per profile, `pit-stop`'s refined value of each of its entries. */
export type PitStopRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const PIT_STOP_REFINED = 'pit-stop-refined';

/** The live tags each refined calculator reruns on (the estimator table's row): the stops and the box spans. */
export const PIT_STOP_LIVE: readonly ChangeTrigger[] = ['pitStops', 'spans:car-activity-race'];

const estimator = (id: string): Estimator<unknown> => {
  const e = PIT_STOP_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`pit-stop: no estimator ${id}`);
  return e;
};
const round = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));
const refined = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => refinedCalculator(estimator(id), { live: PIT_STOP_LIVE });

export const pitStopStopLevelsRoundCalculator = round('pit-stop.stop-levels');
export const pitStopStopLevelsRefinedCalculator = refined('pit-stop.stop-levels');
export const pitStopStopOddsRoundCalculator = round('pit-stop.stop-odds');
export const pitStopStopOddsRefinedCalculator = refined('pit-stop.stop-odds');
export const pitStopDriverStopOddsRoundCalculator = round('pit-stop.driver-stop-odds');
export const pitStopDriverStopOddsRefinedCalculator = refined('pit-stop.driver-stop-odds');
export const pitStopRepairRoundCalculator = round('pit-stop.repair');
export const pitStopRepairRefinedCalculator = refined('pit-stop.repair');
export const pitStopReleaseGapRoundCalculator = round('pit-stop.release-gap');
export const pitStopReleaseGapRefinedCalculator = refined('pit-stop.release-gap');

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const PIT_STOP_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  pitStopStopLevelsRoundCalculator,
  pitStopStopLevelsRefinedCalculator,
  pitStopStopOddsRoundCalculator,
  pitStopStopOddsRefinedCalculator,
  pitStopDriverStopOddsRoundCalculator,
  pitStopDriverStopOddsRefinedCalculator,
  pitStopRepairRoundCalculator,
  pitStopRepairRefinedCalculator,
  pitStopReleaseGapRoundCalculator,
  pitStopReleaseGapRefinedCalculator,
];

export const pitStopRefinedCalculator: QuickCalculator<Known<DeepReadonly<PitStopRefined>>> = unitRefinedCalculator<PitStopRefined>(PIT_STOP_REFINED, PIT_STOP_ESTIMATORS);

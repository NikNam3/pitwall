// `pit-loss`'s refinement (race model Plan 1 F8, Plan 2 E2 on M8; C41, C43, C62a): per estimator M8's round calculator
// (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session; live tags the estimator table's row:
// the stops and the crossings; the stretch end's, R94, the crossings and the car-location spans), and `pit-loss-refined`,
// the one owner of the unit's refined values: the union of the seven `refined:<id>` outputs (the lane noise's first, run5
// revision §2.4) (M8's `unitRefinedCalculator`); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTag, ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { PIT_LOSS_ESTIMATORS } from './estimators.ts';

/** Per profile, `pit-loss`'s refined value of each of its entries. */
export type PitLossRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const PIT_LOSS_REFINED = 'pit-loss-refined';

/** The live tags each refined calculator reruns on (the estimator table's row): the stops and the crossings. */
export const PIT_LOSS_LIVE: readonly ChangeTrigger[] = ['pitStops', 'miniSectors'];

/**
 * What the live statistic reads beyond its tags (C41): the box-stop spans (a double stack's second car, where a box lies
 * against the line). A stop's record is appended at its pit exit, after its box span closed, so `pitStops` reruns it.
 */
const LIVE_READS: readonly ChangeTag[] = ['spans:car-activity-race'];

const estimator = (id: string): Estimator<unknown> => {
  const e = PIT_LOSS_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`pit-loss: no estimator ${id}`);
  return e;
};
const round = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));
const refined = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => {
  const calc = refinedCalculator(estimator(id), { live: PIT_LOSS_LIVE });
  return { ...calc, reads: [...calc.reads, ...LIVE_READS] };
};

export const pitLossLaneNoiseRoundCalculator = round('pit-loss.lane-noise');
export const pitLossLaneNoiseRefinedCalculator = refined('pit-loss.lane-noise');
export const pitLossLaneGreenRoundCalculator = round('pit-loss.lane-loss-green');
export const pitLossLaneGreenRefinedCalculator = refined('pit-loss.lane-loss-green');
export const pitLossLaneVscRoundCalculator = round('pit-loss.lane-loss-vsc');
export const pitLossLaneVscRefinedCalculator = refined('pit-loss.lane-loss-vsc');
export const pitLossLaneScRoundCalculator = round('pit-loss.lane-loss-sc');
export const pitLossLaneScRefinedCalculator = refined('pit-loss.lane-loss-sc');
export const pitLossInLapShareNoiseRoundCalculator = round('pit-loss.in-lap-share-noise');
export const pitLossInLapShareNoiseRefinedCalculator = refined('pit-loss.in-lap-share-noise');
export const pitLossInLapShareRoundCalculator = round('pit-loss.in-lap-share');
export const pitLossInLapShareRefinedCalculator = refined('pit-loss.in-lap-share');

/** The stretch end's live tags (R94): the crossings and the car-location spans its pit exits are read from. */
export const STRETCH_END_LIVE: readonly ChangeTrigger[] = ['miniSectors', 'spans:car-location'];

export const pitLossStretchEndRoundCalculator = round('pit-loss.stretch-end');
export const pitLossStretchEndRefinedCalculator: QuickCalculator<Known<DeepReadonly<LiveOutput>>> = refinedCalculator(estimator('pit-loss.stretch-end'), { live: STRETCH_END_LIVE });

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const PIT_LOSS_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  pitLossLaneNoiseRoundCalculator,
  pitLossLaneNoiseRefinedCalculator,
  pitLossLaneGreenRoundCalculator,
  pitLossLaneGreenRefinedCalculator,
  pitLossLaneVscRoundCalculator,
  pitLossLaneVscRefinedCalculator,
  pitLossLaneScRoundCalculator,
  pitLossLaneScRefinedCalculator,
  pitLossInLapShareNoiseRoundCalculator,
  pitLossInLapShareNoiseRefinedCalculator,
  pitLossInLapShareRoundCalculator,
  pitLossInLapShareRefinedCalculator,
  pitLossStretchEndRoundCalculator,
  pitLossStretchEndRefinedCalculator,
];

export const pitLossRefinedCalculator: QuickCalculator<Known<DeepReadonly<PitLossRefined>>> = unitRefinedCalculator<PitLossRefined>(PIT_LOSS_REFINED, PIT_LOSS_ESTIMATORS);

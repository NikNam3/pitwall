// `race-hazard-refined` (race model Plan 2 E15; M8; C43, C62a): the one owner of `race-hazard`'s entries' refined values,
// M8's `unitRefinedCalculator` over the unit's ten estimators (the hazards, the durations, their scatters; R83's SC and
// VSC pace and SC queue gap, run5 revision §2.2), each through its round calculator (the basis, rerun on
// the scheduler's `basis` and `profiles` triggers) and its refined calculator (this session, on new laps); `unknown`
// without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator } from '../shared/refine/index.ts';
import { RACE_HAZARD_ESTIMATORS } from './estimators.ts';

/** Per profile, `race-hazard`'s refined value of each of its entries. */
export type RaceHazardRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const RACE_HAZARD_REFINED = 'race-hazard-refined';

const estimator = (id: string): Estimator<unknown> => {
  const e = RACE_HAZARD_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`race-hazard: no estimator ${id}`);
  return e;
};

/** The live tags of the row: a period's count, exposure and duration change only with a lap; its measure reads the race's session-phase spans (C41). */
const LIVE = { live: ['laps', 'spans:session-phase-race'] } as const;

export const raceHazardScRound = roundCalculator(estimator('race-hazard.sc'));
export const raceHazardScRefined = refinedCalculator(estimator('race-hazard.sc'), LIVE);
export const raceHazardVscRound = roundCalculator(estimator('race-hazard.vsc'));
export const raceHazardVscRefined = refinedCalculator(estimator('race-hazard.vsc'), LIVE);
export const raceHazardScDurationRound = roundCalculator(estimator('race-hazard.sc-duration'));
export const raceHazardScDurationRefined = refinedCalculator(estimator('race-hazard.sc-duration'), LIVE);
export const raceHazardVscDurationRound = roundCalculator(estimator('race-hazard.vsc-duration'));
export const raceHazardVscDurationRefined = refinedCalculator(estimator('race-hazard.vsc-duration'), LIVE);
export const raceHazardScDurationNoiseRound = roundCalculator(estimator('race-hazard.sc-duration-noise'));
export const raceHazardScDurationNoiseRefined = refinedCalculator(estimator('race-hazard.sc-duration-noise'), LIVE);
export const raceHazardVscDurationNoiseRound = roundCalculator(estimator('race-hazard.vsc-duration-noise'));
export const raceHazardVscDurationNoiseRefined = refinedCalculator(estimator('race-hazard.vsc-duration-noise'), LIVE);

/**
 * R83's live tags (run5 revision §2.2): the laps (times, positions, neutralised shares), the race's session-phase spans
 * (the neutralisation) and the car-driver spans (`measure`'s AI frames, C41).
 */
const PACE_LIVE = { live: ['laps', 'spans:session-phase-race', 'spans:car-driver'] } as const;

export const raceHazardScPaceRound = roundCalculator(estimator('race-hazard.sc-pace'));
export const raceHazardScPaceRefined = refinedCalculator(estimator('race-hazard.sc-pace'), PACE_LIVE);
export const raceHazardScQueueRound = roundCalculator(estimator('race-hazard.sc-queue'));
export const raceHazardScQueueRefined = refinedCalculator(estimator('race-hazard.sc-queue'), PACE_LIVE);
export const raceHazardScDeltaRound = roundCalculator(estimator('race-hazard.sc-delta'));
export const raceHazardScDeltaRefined = refinedCalculator(estimator('race-hazard.sc-delta'), PACE_LIVE);
export const raceHazardVscPaceRound = roundCalculator(estimator('race-hazard.vsc-pace'));
export const raceHazardVscPaceRefined = refinedCalculator(estimator('race-hazard.vsc-pace'), PACE_LIVE);

export const raceHazardRefinedCalculator: QuickCalculator<Known<DeepReadonly<RaceHazardRefined>>> = unitRefinedCalculator<RaceHazardRefined>(RACE_HAZARD_REFINED, RACE_HAZARD_ESTIMATORS);

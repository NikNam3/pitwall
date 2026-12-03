// `track-evolution`'s refinement (race model Plan 1 F8, Plan 2 E4 on M8; C41, C43, C62a): M8's round calculator
// (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session; live tags the estimator table's row) of
// its one estimator, and `track-evolution-refined`, the one owner of the unit's refined values: the union of the
// `refined:<id>` output (M8's `unitRefinedCalculator`); `unknown` without profiles (C3). Only the kind-1 evolution moves
// (at the session's setting, R68); γ (kind 2, inside the evolution term) and every spread pass through.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator } from '../shared/refine/index.ts';
import { TRACK_EVOLUTION_ESTIMATORS } from './estimators.ts';

/** Per profile, `track-evolution`'s refined value of each of its entries. */
export type TrackEvolutionRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const TRACK_EVOLUTION_REFINED = 'track-evolution-refined';

/** The live tags the refined calculator reruns on (the estimator table's row): the laps. */
export const TRACK_EVOLUTION_LIVE: readonly ChangeTrigger[] = ['laps'];

/**
 * The projection lists `measure` reads beyond the laps (C41; batch 5's lesson 2): the stints (`warmupWindow`) and the
 * weather (`dryLap`). The refined calculator declares them with the row's tags, so it also reruns when one is recorded.
 */
const MEASURE_LISTS: readonly ChangeTrigger[] = ['stints', 'weather'];

const ESTIMATOR = TRACK_EVOLUTION_ESTIMATORS[0] as Estimator<unknown>;

export const trackEvolutionFuelEvolutionRoundCalculator = roundCalculator(ESTIMATOR);
export const trackEvolutionFuelEvolutionRefinedCalculator = refinedCalculator(ESTIMATOR, { live: [...TRACK_EVOLUTION_LIVE, ...MEASURE_LISTS] });

/** The round and refined calculator of the unit's estimator: what its feature registers. */
export const TRACK_EVOLUTION_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [trackEvolutionFuelEvolutionRoundCalculator, trackEvolutionFuelEvolutionRefinedCalculator];

export const trackEvolutionRefinedCalculator: QuickCalculator<Known<DeepReadonly<TrackEvolutionRefined>>> = unitRefinedCalculator<TrackEvolutionRefined>(TRACK_EVOLUTION_REFINED, TRACK_EVOLUTION_ESTIMATORS);

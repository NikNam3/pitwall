// `track-evolution-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `track-evolution`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { TRACK_EVOLUTION_ENTRIES } from './entries.ts';

/** Per profile, `track-evolution`'s refined value of each of its entries. */
export type TrackEvolutionRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const TRACK_EVOLUTION_REFINED = 'track-evolution-refined';

/** The live tags the refined calculator reruns on (the estimator table's row: `laps`). Type-only stub (test phase E4). */
export declare const TRACK_EVOLUTION_LIVE: readonly ChangeTrigger[];

/** The round and refined calculator of the unit's estimator: what its feature registers. Type-only stub (test phase E4). */
export declare const TRACK_EVOLUTION_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[];

export const trackEvolutionRefinedCalculator: QuickCalculator<Known<DeepReadonly<TrackEvolutionRefined>>> = refinedSkeleton<TrackEvolutionRefined>(TRACK_EVOLUTION_REFINED, TRACK_EVOLUTION_ENTRIES);

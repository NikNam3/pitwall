// `track-evolution-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `track-evolution`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { TRACK_EVOLUTION_ENTRIES } from './entries.ts';

/** Per profile, `track-evolution`'s refined value of each of its entries. */
export type TrackEvolutionRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const TRACK_EVOLUTION_REFINED = 'track-evolution-refined';

export const trackEvolutionRefinedCalculator: QuickCalculator<Known<DeepReadonly<TrackEvolutionRefined>>> = refinedSkeleton<TrackEvolutionRefined>(TRACK_EVOLUTION_REFINED, TRACK_EVOLUTION_ENTRIES);

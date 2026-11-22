// `race-interaction-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `race-interaction`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { RACE_INTERACTION_ENTRIES } from './entries.ts';

/** Per profile, `race-interaction`'s refined value of each of its entries. */
export type RaceInteractionRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const RACE_INTERACTION_REFINED = 'race-interaction-refined';

export const raceInteractionRefinedCalculator: QuickCalculator<Known<DeepReadonly<RaceInteractionRefined>>> = refinedSkeleton<RaceInteractionRefined>(RACE_INTERACTION_REFINED, RACE_INTERACTION_ENTRIES);

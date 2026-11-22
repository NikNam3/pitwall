// `wet-pace-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `wet-pace`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { WET_PACE_ENTRIES } from './entries.ts';

/** Per profile, `wet-pace`'s refined value of each of its entries. */
export type WetPaceRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const WET_PACE_REFINED = 'wet-pace-refined';

export const wetPaceRefinedCalculator: QuickCalculator<Known<DeepReadonly<WetPaceRefined>>> = refinedSkeleton<WetPaceRefined>(WET_PACE_REFINED, WET_PACE_ENTRIES);

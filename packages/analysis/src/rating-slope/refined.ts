// `rating-slope-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `rating-slope`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { RATING_SLOPE_ENTRIES } from './entries.ts';

/** Per profile, `rating-slope`'s refined value of each of its entries. */
export type RatingSlopeRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const RATING_SLOPE_REFINED = 'rating-slope-refined';

export const ratingSlopeRefinedCalculator: QuickCalculator<Known<DeepReadonly<RatingSlopeRefined>>> = refinedSkeleton<RatingSlopeRefined>(RATING_SLOPE_REFINED, RATING_SLOPE_ENTRIES);

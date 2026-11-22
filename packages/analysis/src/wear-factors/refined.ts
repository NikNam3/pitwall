// `wear-factors-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `wear-factors`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { WEAR_FACTORS_ENTRIES } from './entries.ts';

/** Per profile, `wear-factors`'s refined value of each of its entries. */
export type WearFactorsRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const WEAR_FACTORS_REFINED = 'wear-factors-refined';

export const wearFactorsRefinedCalculator: QuickCalculator<Known<DeepReadonly<WearFactorsRefined>>> = refinedSkeleton<WearFactorsRefined>(WEAR_FACTORS_REFINED, WEAR_FACTORS_ENTRIES);

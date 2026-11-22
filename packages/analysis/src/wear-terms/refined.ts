// `wear-terms-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `wear-terms`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { WEAR_TERMS_ENTRIES } from './entries.ts';

/** Per profile, `wear-terms`'s refined value of each of its entries. */
export type WearTermsRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const WEAR_TERMS_REFINED = 'wear-terms-refined';

export const wearTermsRefinedCalculator: QuickCalculator<Known<DeepReadonly<WearTermsRefined>>> = refinedSkeleton<WearTermsRefined>(WEAR_TERMS_REFINED, WEAR_TERMS_ENTRIES);

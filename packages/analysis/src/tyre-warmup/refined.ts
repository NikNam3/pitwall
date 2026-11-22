// `tyre-warmup-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `tyre-warmup`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { TYRE_WARMUP_ENTRIES } from './entries.ts';

/** Per profile, `tyre-warmup`'s refined value of each of its entries. */
export type TyreWarmupRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const TYRE_WARMUP_REFINED = 'tyre-warmup-refined';

export const tyreWarmupRefinedCalculator: QuickCalculator<Known<DeepReadonly<TyreWarmupRefined>>> = refinedSkeleton<TyreWarmupRefined>(TYRE_WARMUP_REFINED, TYRE_WARMUP_ENTRIES);

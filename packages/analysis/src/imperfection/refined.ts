// `imperfection-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `imperfection`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { IMPERFECTION_ENTRIES } from './entries.ts';

/** Per profile, `imperfection`'s refined value of each of its entries. */
export type ImperfectionRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const IMPERFECTION_REFINED = 'imperfection-refined';

export const imperfectionRefinedCalculator: QuickCalculator<Known<DeepReadonly<ImperfectionRefined>>> = refinedSkeleton<ImperfectionRefined>(IMPERFECTION_REFINED, IMPERFECTION_ENTRIES);

// `pit-loss-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `pit-loss`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { PIT_LOSS_ENTRIES } from './entries.ts';

/** Per profile, `pit-loss`'s refined value of each of its entries. */
export type PitLossRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const PIT_LOSS_REFINED = 'pit-loss-refined';

export const pitLossRefinedCalculator: QuickCalculator<Known<DeepReadonly<PitLossRefined>>> = refinedSkeleton<PitLossRefined>(PIT_LOSS_REFINED, PIT_LOSS_ENTRIES);

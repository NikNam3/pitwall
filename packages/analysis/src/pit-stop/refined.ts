// `pit-stop-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `pit-stop`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { PIT_STOP_ENTRIES } from './entries.ts';

/** Per profile, `pit-stop`'s refined value of each of its entries. */
export type PitStopRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const PIT_STOP_REFINED = 'pit-stop-refined';

export const pitStopRefinedCalculator: QuickCalculator<Known<DeepReadonly<PitStopRefined>>> = refinedSkeleton<PitStopRefined>(PIT_STOP_REFINED, PIT_STOP_ENTRIES);

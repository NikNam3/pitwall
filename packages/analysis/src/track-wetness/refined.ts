// `track-wetness-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `track-wetness`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { TRACK_WETNESS_ENTRIES } from './entries.ts';

/** Per profile, `track-wetness`'s refined value of each of its entries. */
export type TrackWetnessRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const TRACK_WETNESS_REFINED = 'track-wetness-refined';

export const trackWetnessRefinedCalculator: QuickCalculator<Known<DeepReadonly<TrackWetnessRefined>>> = refinedSkeleton<TrackWetnessRefined>(TRACK_WETNESS_REFINED, TRACK_WETNESS_ENTRIES);

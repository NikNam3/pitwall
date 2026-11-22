// `car-pace-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `car-pace`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { CAR_PACE_ENTRIES } from './entries.ts';

/** Per profile, `car-pace`'s refined value of each of its entries. */
export type CarPaceRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const CAR_PACE_REFINED = 'car-pace-refined';

export const carPaceRefinedCalculator: QuickCalculator<Known<DeepReadonly<CarPaceRefined>>> = refinedSkeleton<CarPaceRefined>(CAR_PACE_REFINED, CAR_PACE_ENTRIES);

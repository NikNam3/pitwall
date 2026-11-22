// `fuel-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `fuel`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { FUEL_ENTRIES } from './entries.ts';

/** Per profile, `fuel`'s refined value of each of its entries. */
export type FuelRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const FUEL_REFINED = 'fuel-refined';

export const fuelRefinedCalculator: QuickCalculator<Known<DeepReadonly<FuelRefined>>> = refinedSkeleton<FuelRefined>(FUEL_REFINED, FUEL_ENTRIES);

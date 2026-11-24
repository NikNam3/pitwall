// `tyre-pace-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `tyre-pace`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { TYRE_PACE_ENTRIES } from './entries.ts';

/** Per profile, `tyre-pace`'s refined value of each of its entries. */
export type TyrePaceRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const TYRE_PACE_REFINED = 'tyre-pace-refined';

/** The live tags each refined calculator reruns on (the estimator table's row: `laps`). Type-only stub (test phase E3). */
export declare const TYRE_PACE_LIVE: readonly ChangeTrigger[];

/** Every round and refined calculator of the unit, in chain order: what its feature registers. Type-only stub (test phase E3). */
export declare const TYRE_PACE_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[];

export const tyrePaceRefinedCalculator: QuickCalculator<Known<DeepReadonly<TyrePaceRefined>>> = refinedSkeleton<TyrePaceRefined>(TYRE_PACE_REFINED, TYRE_PACE_ENTRIES);

// `tyre-warmup-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `tyre-warmup`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3). TEST-PHASE STUBS (E10): `TYRE_WARMUP_LIVE` and
// `TYRE_WARMUP_LEVEL_CALCULATORS` are empty; the implement phase gives them M8's round and refined calculators.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { TYRE_WARMUP_ENTRIES } from './entries.ts';

/** Per profile, `tyre-warmup`'s refined value of each of its entries. */
export type TyreWarmupRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const TYRE_WARMUP_REFINED = 'tyre-warmup-refined';

/** The live tags each refined calculator reruns on (the estimator table's row). TEST-PHASE STUB. */
export const TYRE_WARMUP_LIVE: readonly ChangeTrigger[] = [];

/** Every round and refined calculator of the unit, in chain order: what its feature registers. TEST-PHASE STUB. */
export const TYRE_WARMUP_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [];

export const tyreWarmupRefinedCalculator: QuickCalculator<Known<DeepReadonly<TyreWarmupRefined>>> = refinedSkeleton<TyreWarmupRefined>(TYRE_WARMUP_REFINED, TYRE_WARMUP_ENTRIES);

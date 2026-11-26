// `car-pace-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `car-pace`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3). TEST-PHASE STUBS (E7): `CAR_PACE_LIVE` and
// `CAR_PACE_LEVEL_CALCULATORS` are empty; the implement phase gives them M8's round and refined calculators.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { CAR_PACE_ENTRIES } from './entries.ts';

/** Per profile, `car-pace`'s refined value of each of its entries. */
export type CarPaceRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const CAR_PACE_REFINED = 'car-pace-refined';

/** The live tags each refined calculator reruns on (the estimator table's row). TEST-PHASE STUB. */
export const CAR_PACE_LIVE: readonly ChangeTrigger[] = [];

/** Every round and refined calculator of the unit, in chain order: what its feature registers. TEST-PHASE STUB. */
export const CAR_PACE_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [];

export const carPaceRefinedCalculator: QuickCalculator<Known<DeepReadonly<CarPaceRefined>>> = refinedSkeleton<CarPaceRefined>(CAR_PACE_REFINED, CAR_PACE_ENTRIES);

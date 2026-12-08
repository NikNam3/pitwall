// FIXRUN5 test phase (lane TERMS): type-only stubs so `race-start`'s tests typecheck; the implement phase replaces this
// file with the unit's `entries.ts`, `estimators.ts` and `refined.ts` (as `tyre-warmup`'s) and deletes it.
import type { EntryDeclaration, EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { unitRefinedCalculator } from '../shared/refine/index.ts';

/** `race-start`'s entries (R82): none yet. */
export const RACE_START_ENTRIES: readonly EntryDeclaration[] = [];

/** `race-start`'s estimators in chain order (`race-start.lap1`, `.lap2`, `.driver`): none yet. */
export const RACE_START_ESTIMATORS: readonly Estimator<unknown>[] = [];

/** Per profile, `race-start`'s refined value of each of its entries. */
export type RaceStartRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The unit's refined calculator id. */
export const RACE_START_REFINED = 'race-start-refined';

/** The live tags each refined calculator reruns on: none yet. */
export const RACE_START_LIVE: readonly ChangeTrigger[] = [];

/** Every round and refined calculator of the unit, in chain order: none yet. */
export const RACE_START_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [];

/** The one owner of the unit's refined values. */
export const raceStartRefinedCalculator: QuickCalculator<Known<DeepReadonly<RaceStartRefined>>> = unitRefinedCalculator<RaceStartRefined>(RACE_START_REFINED, RACE_START_ESTIMATORS);

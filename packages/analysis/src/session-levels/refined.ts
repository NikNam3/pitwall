// `session-levels-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `session-levels`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { SESSION_LEVELS_ENTRIES } from './entries.ts';

/** Per profile, `session-levels`'s refined value of each of its entries. */
export type SessionLevelsRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const SESSION_LEVELS_REFINED = 'session-levels-refined';

/** E5 test phase, type-only stubs: the live tags each refined calculator reruns on, and every round and refined calculator of the unit (the implement phase fills them). */
export const SESSION_LEVELS_LIVE: readonly ChangeTrigger[] = [];
export const SESSION_LEVELS_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [];

export const sessionLevelsRefinedCalculator: QuickCalculator<Known<DeepReadonly<SessionLevelsRefined>>> = refinedSkeleton<SessionLevelsRefined>(SESSION_LEVELS_REFINED, SESSION_LEVELS_ENTRIES);

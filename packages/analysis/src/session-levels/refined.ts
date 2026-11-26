// `session-levels`' refinement (race model Plan 1 F8, Plan 2 E5, E8 on M8; C41, C43, C62a): per estimator M8's round
// calculator (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session), and
// `session-levels-refined`, the one owner of the unit's refined values: the union of its estimators' `refined:<id>`
// outputs (M8's `unitRefinedCalculator`) over the values the run snapshot holds of any entry of the unit no estimator
// learns, as F8's skeleton gave them (none since E8); `unknown` without profiles (C3). E5's τ_S and E8's τ_W, δ_diff are
// kinds 3 and 2: a run never moves them (R24a, R30); E8's T is kind 1 (the field's W and E).
import { known, type EntryKey, type Known, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { refinedCalculator, roundCalculator, unitRefinedCalculator } from '../shared/refine/index.ts';
import { SESSION_LEVELS_ENTRIES } from './entries.ts';
import { SESSION_LEVELS_ESTIMATORS } from './estimators.ts';

/** Per profile, `session-levels`'s refined value of each of its entries. */
export type SessionLevelsRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const SESSION_LEVELS_REFINED = 'session-levels-refined';

/**
 * The live tags each refined calculator reruns on (the estimator table's row: none) and the projection lists `measure`
 * reads (C41; batch 5's lesson 2): the laps, the stints (`warmupWindow`) and the weather (`dryLaps`).
 */
export const SESSION_LEVELS_LIVE: readonly ChangeTrigger[] = ['laps', 'stints', 'weather'];

const estimator = (id: string): Estimator<unknown> => {
  const e = SESSION_LEVELS_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`session-levels: no estimator ${id}`);
  return e;
};

export const sessionLevelsTauSessionRoundCalculator = roundCalculator(estimator('session-levels.tau-session'));
export const sessionLevelsTauSessionRefinedCalculator = refinedCalculator(estimator('session-levels.tau-session'), { live: SESSION_LEVELS_LIVE });
export const sessionLevelsLevelsRoundCalculator = roundCalculator(estimator('session-levels.levels'));
export const sessionLevelsLevelsRefinedCalculator = refinedCalculator(estimator('session-levels.levels'), { live: SESSION_LEVELS_LIVE });

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const SESSION_LEVELS_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  sessionLevelsTauSessionRoundCalculator,
  sessionLevelsTauSessionRefinedCalculator,
  sessionLevelsLevelsRoundCalculator,
  sessionLevelsLevelsRefinedCalculator,
] as readonly QuickCalculator<unknown>[];

const owned = unitRefinedCalculator<SessionLevelsRefined>(SESSION_LEVELS_REFINED, SESSION_LEVELS_ESTIMATORS);
/** The estimators' own keys: their `refined:<id>` outputs hold them (E5's τ_S, E8's block, with their between spreads). */
const ESTIMATED: ReadonlySet<EntryKey> = new Set(SESSION_LEVELS_ESTIMATORS.flatMap((e) => e.entries));
/** The snapshot's values of the unit's entries no estimator of it learns (ruling Q2 A), as they are: none since E8. */
const passed = refinedSkeleton<SessionLevelsRefined>(
  SESSION_LEVELS_REFINED,
  SESSION_LEVELS_ENTRIES.filter((d) => !ESTIMATED.has(d.key)),
);

export const sessionLevelsRefinedCalculator: QuickCalculator<Known<DeepReadonly<SessionLevelsRefined>>> = {
  id: SESSION_LEVELS_REFINED,
  kind: 'quick',
  reads: owned.reads,
  cadence: owned.cadence,
  compute: (view) => {
    const a = owned.compute(view);
    if (!a.known) return a;
    const b = passed.compute(view);
    if (!b.known) return b;
    const byProfile: Record<ProfileId, Record<EntryKey, DeepReadonly<ProfileValue>>> = { ...a.value.byProfile };
    for (const [profile, values] of Object.entries(b.value.byProfile)) byProfile[profile] = { ...values, ...byProfile[profile] };
    return known({ byProfile } as DeepReadonly<SessionLevelsRefined>, 0);
  },
};

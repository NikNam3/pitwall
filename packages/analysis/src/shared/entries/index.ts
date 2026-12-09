// The race model's entry catalogue (C62a, C63; Plan 1 F8): every entry declared once by its owner unit
// (`<unit>/entries.ts`, collected by `pnpm gen` into `index.generated.ts`), with its τ entries, the neutral starts of
// the from-neutral check and the zero points. The keys are binding (`docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`).
import type { EntryDeclaration, EntryKey } from '@pitwall/domain';
import { UNIT_ENTRIES } from './index.generated.ts';
import type { Neutral } from './neutral.ts';

export { UNIT_ENTRIES } from './index.generated.ts';
export type { Neutral, NeutralValues } from './neutral.ts';
export { refinedSkeleton, type RefinedValues } from './refined.ts';
export { FILE_LAYER_SUFFIXES, generatedOf, isGeneratedSpread, isTrackFiled, neutralWithTau, RACE_LENGTH_BETWEEN, TAU_SUFFIXES, withTau } from './tau.ts';
export { F1_25_TEAMS, ZERO_POINTS } from './zero-points.ts';

/** Every entry of every owner unit, in unit order, each followed by its generated entries. */
export const ALL_ENTRIES: readonly EntryDeclaration[] = UNIT_ENTRIES.flatMap((u) => u.entries);

const BY_KEY: ReadonlyMap<EntryKey, EntryDeclaration> = new Map(ALL_ENTRIES.map((e) => [e.key, e]));

/** The entry declared under `key`; `undefined` for a key no unit declares (a snapshot's key the code no longer uses). */
export const entryOf = (key: EntryKey): EntryDeclaration | undefined => BY_KEY.get(key);

const NEUTRAL: ReadonlyMap<EntryKey, Neutral> = new Map(UNIT_ENTRIES.flatMap((u) => Object.entries(u.neutral)));

/** The neutral start of `key` for the from-neutral check; `undefined` for a key no unit declares. */
export const neutralOf = (key: EntryKey): Neutral | undefined => NEUTRAL.get(key);

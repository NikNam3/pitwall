// The refined-output skeleton (Plan 1 F8, C43, C62a): until its estimators exist (Plan 2), an owner unit's `<unit>-refined`
// calculator returns its own entries' values from the profiles a unit may see (`view.profiles.values`, C39), unrefined:
// no basis, no live layer. Its output type is the one Plan 2's estimators fill. A quick unit (C31); it reads the
// profiles, so it declares `decisions` (C39, C41). Without profiles it returns their `unknown` (C3: never 0).
import { known, type EntryDeclaration, type EntryKey, type Known, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { CalculatorId, DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';

/** Per profile, the owner's refined value of each of its entries (Plan 2: profile value ⊕ basis ⊕ this session). */
export type RefinedValues = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The skeleton `<unit>-refined` calculator over `entries`: per profile the snapshot's values of those keys, as they are. */
export function refinedSkeleton<Out extends RefinedValues>(id: CalculatorId, entries: readonly EntryDeclaration[]): QuickCalculator<Known<DeepReadonly<Out>>> {
  const keys = new Set(entries.map((e) => e.key));
  return {
    id,
    kind: 'quick',
    reads: ['decisions'],
    cadence: { onChange: ['decisions'] },
    compute: (view) => {
      const profiles = view.profiles;
      if (!profiles.known) return profiles;
      const byProfile: Record<ProfileId, Record<EntryKey, DeepReadonly<ProfileValue>>> = {};
      for (const [profile, values] of Object.entries(profiles.value.values)) {
        const own = Object.entries(values).filter(([key]) => keys.has(key));
        if (own.length > 0) byProfile[profile] = Object.fromEntries(own);
      }
      return known({ byProfile } as DeepReadonly<Out>, profiles.at);
    },
  };
}

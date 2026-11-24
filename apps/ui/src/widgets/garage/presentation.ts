// The garage's presentation table (C66; race-model Plan 2 Task M9; mockups docs/design/race-model/, round 1 Q1–Q2 = A)
// and its emphasis (C68): every kind of `car-driver` (the session tab's NOW column) to whether a car whose association
// names no person shows `unassigned`; a value's source to its colour role and whether it carries the override mark; the
// stale mark's role. The machine decided the situation (C43), the bridge resolved the value; the display only maps them.
import type { ProfilesValues } from '@pitwall/contracts';
import type { carDriverSpans, EntryDeclaration, ProfileValue } from '@pitwall/domain';
import type { PresentationTable } from '../../kit/presentation.ts';
import type { Role } from '../../theme/roles.ts';

type CarDriverKind = (typeof carDriverSpans.kinds)[number];

/** A car-driver kind's row: whether a car with no person named shows `unassigned` (amber) or the none mark. */
export type DriverRow = { readonly unassigned: 'shown' | 'hidden' };

/** Where a shown value comes from: a learned value, an override, a declared default, or the game's ratings file. */
export type Source = 'learned' | 'override' | 'declared' | 'ratingsFile';
/** A source's emphasis: its role and whether the override mark `ᵒ` follows the value. */
export type SourceRow = { readonly role: Role; readonly mark: boolean };

export const presentation = {
  situations: {
    'car-driver': {
      human: { unassigned: 'shown' },
      ai: { unassigned: 'hidden' },
    },
  },
  source: {
    learned: { role: 'text', mark: false },
    override: { role: 'text', mark: true },
    declared: { role: 'warning', mark: false },
    ratingsFile: { role: 'text', mark: false },
  },
  stale: { role: 'critical' },
} as const satisfies PresentationTable & {
  situations: { 'car-driver': Readonly<Record<CarDriverKind, DriverRow>> };
  source: Readonly<Record<Source, SourceRow>>;
  stale: { readonly role: Role };
};

type Resolved = ProfilesValues['byProfile'][string][string];

/**
 * The source of a value: a resolved one by `resolvedFrom`, a preview's by its source's kind; a declared value whose
 * entry's default comes from the ratings file is `ratingsFile`. An entry no longer declared: by the value alone.
 */
export function sourceOf(value: ProfileValue | Resolved, declaration: EntryDeclaration | undefined): Source {
  const from = 'resolvedFrom' in value ? value.resolvedFrom : value.source.kind;
  if (from !== 'declared') return from;
  const declared = declaration?.declared;
  return declared !== undefined && 'file' in declared && declared.file === 'ratings' ? 'ratingsFile' : 'declared';
}

/** The emphasis of a value's source. */
export const sourceShown = (source: Source): SourceRow => presentation.source[source];

/** Whether a car whose association names no person shows `unassigned`: its open car-driver span's row; none without a span. */
export function unassignedShown(kind: string | undefined): boolean {
  const rows: Readonly<Record<string, DriverRow>> = presentation.situations['car-driver'];
  return kind !== undefined && rows[kind]?.unassigned === 'shown';
}

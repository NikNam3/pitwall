// The garage's rows (C65: selection and formatting only; every value is the bridge's, as its topics carry it): the
// profile tree in the mockup's order, an entry's value and spreads in its unit, the learning run's summary by filter
// and type, the stored sessions' labels. Numbers become text through kit `fixed` (C68).
import type { ProfilesList, ProfilesPreviewRun, ProfilesSession } from '@pitwall/contracts';
import { profileAbove, type EntryUnit, type ProfileId, type ProfileType, type SessionRef } from '@pitwall/domain';
import { fixed } from '../../kit/values/format.ts';
import { formatDay, formatTrack } from '../../kit/values/format.ts';
import * as text from './text.ts';

// ---------------------------------------------------------------- an entry's unit as shown

/** How a unit shows: the factor from the stored unit to the shown one, its mark, whether a positive value carries `+`, whole numbers. */
type UnitShown = { scale: number; mark: string; signed: boolean; whole?: true };

/** Every entry unit as the mockups show it: fractions of the lap and shares in %, times in s. */
const UNITS = {
  ms: { scale: 0.001, mark: 's', signed: false },
  pctLap: { scale: 100, mark: '%', signed: true },
  share: { scale: 100, mark: '%', signed: false },
  factor: { scale: 1, mark: '×', signed: false },
  logFactor: { scale: 1, mark: '', signed: true },
  msPerPct: { scale: 1, mark: 'ms/%', signed: false },
  msPerMs: { scale: 1, mark: '×', signed: false },
  kgPerLap: { scale: 1, mark: 'kg/lap', signed: false },
  perLap: { scale: 1, mark: '/lap', signed: false },
  perPoint: { scale: 100, mark: '%/pt', signed: true },
  count: { scale: 1, mark: '', signed: false },
  pctLapPerLap: { scale: 100, mark: '%/lap', signed: true },
  msPerKg: { scale: 1, mark: 'ms/kg', signed: false },
  msPerLap: { scale: 1, mark: 'ms/lap', signed: false },
  perS: { scale: 1, mark: '/s', signed: false },
  pctPerLapPerC: { scale: 1, mark: 'pp/°C', signed: true },
  logOdds: { scale: 1, mark: '', signed: true },
  laps: { scale: 1, mark: 'laps', signed: false },
  points: { scale: 1, mark: '', signed: false, whole: true },
  dimensionless: { scale: 1, mark: '', signed: false },
} as const satisfies Record<EntryUnit, UnitShown>;

const shownOf = (unit: EntryUnit | undefined): UnitShown => (unit === undefined ? UNITS.dimensionless : UNITS[unit]);

/** The unit's mark (`%`, `s`, `×`, …). */
export const unitMark = (unit: EntryUnit | undefined): string => shownOf(unit).mark;

/** The decimals of a shown value: two significant digits of its spread, else three of the value; 0 to 4. */
function decimalsOf(shownValue: number, shownSpread: number, u: UnitShown): number {
  if (u.whole === true) return 0;
  const ref = shownSpread > 0 ? shownSpread : Math.abs(shownValue);
  if (!Number.isFinite(ref) || ref <= 0) return 2;
  const digits = (shownSpread > 0 ? 1 : 2) - Math.floor(Math.log10(ref));
  return Math.max(0, Math.min(4, digits));
}

/** A value and its spread in the entry's shown unit, with the same decimals: `{ value: '−0.41', spread: '0.12' }`. */
export function shownValue(value: number, spread: number, unit: EntryUnit | undefined): { value: string; spread: string } {
  const u = shownOf(unit);
  const v = value * u.scale;
  const s = spread * u.scale;
  const d = decimalsOf(v, s, u);
  const t = fixed(v, d);
  return { value: u.signed && v > 0 && t !== fixed(0, d) ? `+${t}` : t, spread: s > 0 ? fixed(s, d) : '' };
}

/** A spread alone in the entry's shown unit (the provenance's `own`). */
export const shownSpread = (spread: number, unit: EntryUnit | undefined): string => shownValue(0, spread, unit).spread;

/** A typed number in the entry's shown unit as the stored value; `undefined` for an empty field. */
export function typedValue(typed: string, unit: EntryUnit | undefined): number | undefined {
  const t = typed.trim();
  if (t === '') return undefined;
  return Number(t.replace('−', '-')) / shownOf(unit).scale;
}

/** A sensitivity's factor: `+7.00`, `−1.00`. */
export const factorText = (f: number): string => (f > 0 ? `+${fixed(f, 2)}` : fixed(f, 2));

/** Δσ as the topic gives it, to one decimal. */
export const dSigmaText = (d: number): string => fixed(d, 1);

// ---------------------------------------------------------------- the profile tree

export type TreeRow = { id: ProfileId; name: string; depth: number; stale: number };

/** The profile above `id`, or none for a root or an id of no known form. */
function above(id: ProfileId): ProfileId | null {
  try {
    return profileAbove(id);
  } catch {
    return null;
  }
}

/**
 * The profiles of `type` as the tree shows them: every root, each followed by the profiles below it, in `profiles.list`
 * order (drivers: driver defaults, the persons, the AI population, the AI drivers; the others: the population first).
 */
export function treeOf(list: ProfilesList, type: ProfileType): TreeRow[] {
  const ofType = list.profiles.filter((p) => p.type === type);
  const ids = new Set(ofType.map((p) => p.id));
  const parentOf = (id: ProfileId): ProfileId | null => {
    const a = above(id);
    return a !== null && ids.has(a) ? a : null;
  };
  const rows: TreeRow[] = [];
  const visit = (id: ProfileId | null, depth: number): void => {
    for (const p of ofType) {
      if (parentOf(p.id) !== id) continue;
      rows.push({ id: p.id, name: p.name, depth, stale: p.stale });
      visit(p.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

/** The persons (`driver:person:*`) in `profiles.list` order: the person picker's choices. */
export const personsOf = (list: ProfilesList): ProfilesList['profiles'] =>
  list.profiles.filter((p) => p.type === 'driver' && p.id.startsWith('driver:person:'));

// ---------------------------------------------------------------- the learning run

export const FILTERS = ['new', 'moved', 'all'] as const;
export type Filter = (typeof FILTERS)[number];
/** The `moved` filter's threshold in old total spreads (learning-run.html). */
export const MOVED_SIGMA = 0.5;
/** The summary's groups, in the mockup's order. */
const GROUPS: readonly ProfileType[] = ['driver', 'car', 'track', 'tyre'];

export type SummaryRow = ProfilesPreviewRun['summary'][number];
export type SummaryGroup = { type: ProfileType; rows: SummaryRow[] };

const keep: Record<Filter, (r: SummaryRow) => boolean> = {
  new: (r) => r.fresh,
  moved: (r) => r.largest.dSigma >= MOVED_SIGMA,
  all: () => true,
};

/** The summary's rows a filter shows, grouped by type (drivers, cars, tracks, tyres), the largest move first. */
export function summaryGroups(summary: readonly SummaryRow[], filter: Filter): SummaryGroup[] {
  return GROUPS.map((type) => ({
    type,
    rows: summary.filter((r) => r.type === type && keep[filter](r)).sort((a, b) => b.largest.dSigma - a.largest.dSigma),
  })).filter((g) => g.rows.length > 0);
}

/** The summary's totals line: profiles, moved, new, stale. */
export function totalsText(summary: readonly SummaryRow[]): string {
  return text.learn.totals(summary.length, summary.filter(keep.moved).length, summary.filter(keep.new).length, summary.filter((r) => r.stale).length);
}

// ---------------------------------------------------------------- sessions

/** A session ref as one key (a session uid with its weekend id). */
export const refKey = (r: SessionRef): string => `${r.sessionUid}|${r.weekendId}`;

/** A stored session's label: day, kind, track (`18 Nov R  Texas`). */
export function sessionLabel(s: ProfilesSession): { day: string; kind: string; track: string } {
  return { day: formatDay(s.startedAt), kind: text.sessionKind[s.kind], track: formatTrack(s.trackId) };
}

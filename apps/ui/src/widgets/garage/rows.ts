// The garage's rows (C65: selection and formatting only; every value is the bridge's, as its topics carry it): the
// profile tree in the mockup's order, an entry's value and spreads in its unit, the learning run's summary by filter
// and type, the stored sessions' labels. Numbers become text through kit `fixed` (C68).
import type { ProfilesList, ProfilesPreviewRun, ProfilesSession, ProfilesValues } from '@pitwall/contracts';
import {
  profileAbove, RACE_LENGTHS, type EntryDeclaration, type EntryKey, type ProfileId, type ProfileType, type RaceLength, type SessionRef,
} from '@pitwall/domain';
import { fixed } from '../../kit/values/format.ts';
import { formatDay, formatTrack } from '../../kit/values/format.ts';
import * as text from './text.ts';

// ---------------------------------------------------------------- an entry's unit as shown (kit, C68)

export { entryUnitMark as unitMark, formatEntryValue as shownValue, formatEntrySpread as shownSpread, parseEntryValue as typedValue } from '../../kit/values/format.ts';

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

// ---------------------------------------------------------------- an entry list (Q6 A: a per-setting entry's copies)

/** A profile's value as `profiles.values` carries it. */
type Carried = ProfilesValues['byProfile'][ProfileId][EntryKey];

/** One row of the entry list: a key, and for a race-length copy (or one of its τs) its setting. */
export type EntryRow = { key: EntryKey; copy?: { rl: RaceLength; tau?: 'tauRound' | 'tauSession' } };

const COPY = new RegExp(`^(.+)#(${RACE_LENGTHS.join('|')})(?:\\.(tauRound|tauSession))?$`);

/** Whether a value has data of its own, as the topic carries it: an override, or a learned value without `noData`. */
const hasOwnData = (v: Carried): boolean =>
  v.resolvedFrom === 'override' || (v.resolvedFrom === 'learned' && !(v.source.kind === 'learned' && v.source.noData === true));

/**
 * The entry list of a profile: every key in key order, except a per-setting entry's copies (`<key>#<rl>`, the shared
 * key's declaration lists `raceLength`, R68): those follow their shared row in `RACE_LENGTHS` order, each only when it
 * has data of its own, each copy's own τs (`<key>#<rl>.tauRound|tauSession`) directly after it, again only with data
 * of their own (Q6 A; ruling Q1 a).
 */
export function entryRowsOf(byKey: Readonly<Record<EntryKey, Carried>>, declarations: ReadonlyMap<EntryKey, EntryDeclaration>): EntryRow[] {
  const copies = new Map<EntryKey, EntryRow[]>();
  const plain: EntryKey[] = [];
  for (const key of Object.keys(byKey).sort()) {
    const m = COPY.exec(key);
    const shared = m?.[1];
    if (m === null || shared === undefined || declarations.get(shared)?.conditions.includes('raceLength') !== true) {
      plain.push(key);
      continue;
    }
    const v = byKey[key];
    if (v === undefined || !hasOwnData(v)) continue;
    const tau = m[3] as 'tauRound' | 'tauSession' | undefined;
    const row: EntryRow = { key, copy: { rl: m[2] as RaceLength, ...(tau !== undefined && { tau }) } };
    copies.set(shared, [...(copies.get(shared) ?? []), row]);
  }
  const order = (r: EntryRow): number => RACE_LENGTHS.indexOf(r.copy?.rl ?? 'veryShort') * 3 + (r.copy?.tau === undefined ? 0 : r.copy.tau === 'tauRound' ? 1 : 2);
  return plain.flatMap((key): EntryRow[] => [{ key }, ...(copies.get(key) ?? []).sort((a, b) => order(a) - order(b))]);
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

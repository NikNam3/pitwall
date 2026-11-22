// The τ entries (Plan 1 F8; design §6, math §3.1, §4.2–4.3): each level an entry declares (`levels`) is its own
// population entry, never stored inside a value: `<key>.tauRound`, `<key>.tauSession`, `<key>.tauBetween`, held by the
// type's population profile. A driver entry acting on both kinds of frames has two of each: `.ai` (held by the AI driver
// population, learned from AI frames) and `.human` (held by driver defaults, learned from human frames), the human one
// with a wider prior of its own (2–3 persons cannot pin it), never the AI's. A driver entry the game makes AI-only
// (`frames: 'ai'`) has one, unsuffixed, in the AI driver population. Each τ belongs to its entry's estimator (the
// pooled-sessions family returns the value and its τ together, design §8). Declared neutral: a wide prior, learned.
import { known, type EntryDeclaration, type EntryKey, type ProfileId } from '@pitwall/domain';
import type { Neutral, NeutralValues } from './neutral.ts';

/** A level of `levels` and the suffix of its τ entry. */
export const TAU_SUFFIXES = { round: 'tauRound', session: 'tauSession', between: 'tauBetween' } as const;

/** What a τ describes, for its note. */
const WHAT = { round: 'between rounds', session: 'between sessions', between: 'between profiles of one kind around their parent' } as const;

/** The population profile holding a non-driver type's τ entries. */
const POPULATION_OF: Readonly<Record<'track' | 'car' | 'tyre', ProfileId>> = { track: 'track:population', car: 'car:population', tyre: 'tyre:population' };

/** A number without float noise (`0.00125` rather than `0.0012500000000000002`). */
const tidy = (x: number): number => Number(x.toPrecision(6));

type Kind = 'ai' | 'human' | 'none';

function tauEntry(entry: EntryDeclaration, level: keyof typeof TAU_SUFFIXES, kind: Kind): EntryDeclaration {
  const half = tidy((entry.range[1] - entry.range[0]) / 2);
  // human: its own, wider prior (persons vary more than AI drivers, and 2–3 persons cannot pin it); else range / 4 of the τ's own range
  const value = tidy(kind === 'human' ? half / 2 : half / 4);
  const holder: ProfileId = entry.type === 'driver' ? (kind === 'human' ? 'driver:defaults' : 'driver:ai-population') : POPULATION_OF[entry.type];
  const who = kind === 'human' ? 'persons' : kind === 'ai' || entry.type === 'driver' ? 'AI drivers' : `${entry.type}s`;
  const key = `${entry.key}.${TAU_SUFFIXES[level]}${kind === 'none' ? '' : `.${kind}`}`;
  return {
    key,
    type: entry.type,
    owner: entry.owner,
    estimator: entry.estimator,
    unit: entry.unit,
    range: [0, half],
    scope: 'population',
    holder,
    ...(entry.type === 'driver' && { frames: kind === 'human' ? 'human' : 'ai' }),
    declared: {
      value: known(value, 0),
      spread: value,
      from: { kind: 'neutral', note: `a wide prior of its own (math §4.3): how ${who}' ${entry.key} varies ${WHAT[level]}; learned by ${entry.estimator}${kind === 'human' ? ', never the AI drivers’ τ' : ''}` },
    },
    levels: { round: false, session: false, between: false },
    teaches: entry.teaches,
    conditions: [],
  };
}

/** The kinds of τ a driver entry gets: two for `frames: 'both'`, one unsuffixed for an AI-only entry. */
function kindsOf(entry: EntryDeclaration): Kind[] {
  if (entry.type !== 'driver') return ['none'];
  if (entry.frames === 'both') return ['ai', 'human'];
  if (entry.frames === 'ai') return ['none'];
  throw new Error(`${entry.key}: a driver entry on human frames only has no τ rule`);
}

/** The τ entries of `entry`'s levels, in the order round, session, between; per level the AI one before the human one. */
export function tauEntriesOf(entry: EntryDeclaration): EntryDeclaration[] {
  const levels = (Object.keys(TAU_SUFFIXES) as (keyof typeof TAU_SUFFIXES)[]).filter((level) => entry.levels[level]);
  return levels.flatMap((level) => kindsOf(entry).map((kind) => tauEntry(entry, level, kind)));
}

/** `entries` each followed by its τ entries: what a unit declares (C62a). */
export const withTau = (entries: readonly EntryDeclaration[]): readonly EntryDeclaration[] => entries.flatMap((entry) => [entry, ...tauEntriesOf(entry)]);

/** The neutral start of every τ entry among `entries`: its declared prior, already neutral. */
export function tauNeutralOf(entries: readonly EntryDeclaration[]): Record<EntryKey, Neutral> {
  const out: Record<EntryKey, Neutral> = {};
  for (const e of entries) {
    if (!/\.tau(Round|Session|Between)(\.(ai|human))?$/.test(e.key) || !('value' in e.declared) || !e.declared.value.known) continue;
    out[e.key] = { value: e.declared.value.value, spread: e.declared.spread, note: 'its declared prior (neutral)' };
  }
  return out;
}

/** A unit's neutral starts: its own entries' as given, its τ entries' from their declared priors. */
export const neutralWithTau = (entries: readonly EntryDeclaration[], own: NeutralValues): NeutralValues => ({ ...tauNeutralOf(entries), ...own });

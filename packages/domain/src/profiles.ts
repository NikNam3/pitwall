// Profiles, entries and the run snapshot (C62a, C62b, C62c; race-model design `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md`,
// math `docs/superpowers/specs/2026-11-22-race-model-math.md`): one named, stored set of entry values per track, car,
// actual compound and driver, the population profiles above them, what every entry declares, the roles a session's
// profiles fill and the snapshot a run reads. JSON-safe. Structure only: values are the estimators' (C43).
import type { SessionRef } from './basis.ts';
import type { CarId } from './ids.ts';
import type { Known } from './known.ts';

export const PROFILE_TYPES = ['track', 'car', 'tyre', 'driver'] as const;
export type ProfileType = (typeof PROFILE_TYPES)[number];
/** `track:<trackId>`, `car:<teamId>`, `tyre:<actualCompound>` (game id, inter 7, wet 8), `driver:ai:<driverId>`, `driver:person:<slug>`; the population profiles (contract change 2) `track:population`, `car:population`, `tyre:population`, `driver:ai-population`, and `driver:defaults` (the root of the driver profiles: contract change 3). */
export type ProfileId = string;
/** `<unit>.<name>[.<qualifier>]`; never changes meaning or unit. */
export type EntryKey = string;
export const SESSION_KINDS = ['practice', 'qualifying', 'race'] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];
/** The closed condition list (C12a). */
export const CONDITIONS = ['wetness', 'neutralisation', 'sessionKind', 'raceDistance', 'aiDifficulty', 'equalCars'] as const;
/**
 * An entry's unit (C4 where it applies). `pctLap`: a fraction of the track's base lap; `perPoint`: a fraction of the lap
 * per rating or difficulty point; `pctLapPerLap`: a fraction of the lap per lap run; `msPerKg`: ms per kg of fuel;
 * `msPerLap`: ms of wetness (the slick's scale) per lap; `perS`: a fraction of the wear rate per second of wetness lost;
 * `pctPerLapPerC`: wear percentage points per lap per °C; `logOdds`: log-odds of a pass; `laps`: a duration in laps;
 * `points`: the game's rating points; `dimensionless`: a distribution's shape.
 */
export type EntryUnit =
  | 'ms' | 'pctLap' | 'share' | 'factor' | 'logFactor' | 'msPerPct' | 'msPerMs' | 'kgPerLap' | 'perLap' | 'perPoint' | 'count'
  | 'pctLapPerLap' | 'msPerKg' | 'msPerLap' | 'perS' | 'pctPerLapPerC' | 'logOdds' | 'laps' | 'points' | 'dimensionless';
/** Which kind of profile holds a value: an estimator declares its parents per kind (contract change 4), never by the frames a car is driven in this lap. */
export type ProfileKind = 'track' | 'trackPopulation' | 'car' | 'carPopulation' | 'slick' | 'inter' | 'wet' | 'tyrePopulation' | 'aiDriver' | 'aiPopulation' | 'person' | 'driverDefaults';
/**
 * A value's parent for one kind of profile, declared by its estimator (contract change 4; math §4.2 row by row): a key in a profile (`self`: the same profile; the
 * key may differ: a track's wear correction per compound → its overall correction; an AI driver's difficulty slope →
 * the AI population's `session-levels.difficultySlope`); `rating`, AI drivers only: rating slope of the session kind ×
 * (`ratings.pace` − `r_ref`), applied by the owning estimator (a game input, design §5); or `null`: a root resting on its
 * declared default. A family value (the slick family) is the each-entry's own key in the population profile.
 */
export type ParentRef = { profile: ProfileId | 'self'; key: EntryKey } | { rating: true } | { zeroPoint: string } | null;
/**
 * A zero point (design §6, math §6.1): a constraint that fixes the frame values are learned in, never a stored value.
 * Defined in one place (`ZERO_POINTS`, F8), kept exactly by every estimator whose entries it concerns (C86, M1).
 * `on`: one profile (C3's fresh offset = 0) or a kind (a slick's wet slope = 1), kept exactly; the mean over a fixed
 * reference set, kept exactly, only where values would otherwise be inseparable (Σ C_c = 0 against the track base T);
 * or `asParentOf` a kind: not a constraint but the exact parent its values shrink toward (the AI drivers' wear factor
 * toward 1, their racecraft toward 0, a track's wear correction toward 1), so a new profile with no data sits at the
 * zero point ± τ_between and moves no other profile. As a parent (`{ zeroPoint: id }`) it is the exact
 * value with spread 0, so a value with no data of its own is the zero point ± its between spread.
 */
export type ZeroPoint = { id: string; key: EntryKey; value: number; on: { profile: ProfileId } | { kind: ProfileKind } | { meanOver: ReferenceSet } | { asParentOf: ProfileKind }; note: string };
/**
 * The fixed set a mean-over zero point averages over: never "every profile of a kind", which grows whenever a profile is
 * created (My Team, an F2 car) and would shift every learned value without an error. Profiles outside the set are
 * measured in its frame and never move it. The set belongs to a game version (a season pack adding an eleventh team
 * changes it only at a version change, already a deliberate drift break, design §2, §9); every learned value records
 * the set's version in `against`.
 */
export type ReferenceSet = { kind: ProfileKind; version: string; members: readonly ProfileId[] };
/** One entry, declared by its owner unit (C62a). */
export type EntryDeclaration = {
  key: EntryKey; type: ProfileType; owner: string; estimator: string; unit: EntryUnit; range: readonly [number, number];
  /**
   * `each`: the entry exists in every profile of its type, the type's population profiles included (C62a); `population`:
   * it exists only in `holder` (what the profiles below it share: a τ, a family value, a slope).
   */
  scope: 'each' | 'population';
  /** `scope: 'population'` only: the one profile that holds it (`track:population`, `driver:ai-population`, `driver:defaults`, …). */
  holder?: ProfileId;
  /**
   * Driver entries only (required there, absent otherwise): the frames the entry concerns (C62c roles). Each-entry: the
   * frames it acts on and learns from; population entry: the frames it learns from (`both`: every driver's, pooled).
   * `ai` only where the game makes the difference (it rates AI drivers and applies the difficulty to them): F8's guard
   * lists those entries.
   */
  frames?: 'ai' | 'human' | 'both';
  /**
   * The entry's one declared default (C62a): its value and spread when nothing is learned or overridden, the same for
   * every profile of the type, except that a value a committed file holds per thing comes from that thing's file (C62b):
   * a track's from its track file, an AI driver's from the ratings file; a thing whose file lacks it gets
   * `unknown('notApplicable')`. Differences between kinds (AI against human) are learned, never declared.
   */
  declared:
    | { value: Known<number>; spread: number; from: { kind: 'game' | 'literature' | 'research' | 'neutral'; note: string } }
    | { file: 'track' | 'ratings'; field: string; spread: number; from: { kind: 'file'; note: string } };
  /** What our own research found (math §15, research 19–26): never used by the model, only by the checks that learning rediscovers it. */
  expected?: { value: number; spread?: number; source: string };
  /**
   * Which spreads the entry has, each its own population entry, never stored inside a value:
   * `round`, `session`: how its value varies between rounds and sessions (math §3.1) → `<key>.tauRound`, `<key>.tauSession`;
   * `between`: how profiles of one kind differ around their parent, what an estimator shrinks with (math §4.2–4.3) →
   * `<key>.tauBetween`. Held by the type's population; for driver entries two of each, `.ai` (holder
   * `driver:ai-population`, AI frames) and `.human` (holder `driver:defaults`, human frames), e.g.
   * `pit-stop.stopMs.tauBetween.human`. F8 declares them from these flags.
   */
  levels: { round: boolean; session: boolean; between: boolean };
  teaches: readonly SessionKind[];
  conditions: readonly (typeof CONDITIONS)[number][];
};
export type ValueSource =
  | { kind: 'declared'; from: string }
  | { kind: 'learned'; sessions: SessionRef[]; reads: Record<EntryKey, string>; /** the zero points and reference-set versions it was learned in, e.g. `car-sum-0@f1-25-teams` (a zero-point parent is recorded by its id: `ai-wear-1`) */ against: string; gameVersion: string | null; estimatorVersion: number; learnedAt: string }
  | { kind: 'override'; note: string };
/** An entry's value in one profile (C62a, math §9.2). Spreads in the entry's unit. */
export type ProfileValue = {
  /** C3: missing = `unknown(reason)`, never null or 0. `at` is always 0 (profile values are not on the race clock). Reasons: `notApplicable` = no source holds a value (an unrated AI driver's rating, a track without its track file, an entry no research has measured); `insufficientData` = learned from too few sessions, or from an input that never varied (math §9.5). When unknown, the spreads are 0 and nothing reads them. */
  value: Known<number>;
  total: number;               // total spread
  own: number;                 // own spread given the values it read (what the chained draw uses)
  df: number;                  // degrees of freedom of the predictive (sessions, not laps)
  spreadKind: 'parameter' | 'predictive';
  sensitivities: Record<EntryKey, number>;
  block?: { id: string; covariance: Record<EntryKey, number> };
  source: ValueSource; stale: boolean;
};
export type Profile = {
  id: ProfileId; type: ProfileType; name: string; createdBy: 'pitwall' | 'user'; drift: number;
  values: Record<EntryKey, ProfileValue>;                      // learned values only
  overrides: Record<EntryKey, { value?: number; total?: number; note: string }>;
  excluded: SessionRef[];
};
/** A part of a session one profile describes (C62c). */
export type ProfileRole =
  | { kind: 'track' } | { kind: 'car'; car: CarId } | { kind: 'tyre'; compound: number }
  | { kind: 'aiDriver'; car: CarId } | { kind: 'humanDriver'; car: CarId };
/** Which profile each role names; index = car slot; `null` human = unassigned (reads `driver:defaults`, C62c). */
export type Association = { track: ProfileId; car: (ProfileId | null)[]; tyre: Record<number, ProfileId>; aiDriver: (ProfileId | null)[]; humanDriver: (ProfileId | null)[] };
/** Every profile resolved, drift-widened at session start and frozen (C62a, C38). */
export type RunSnapshot = { fingerprint: string; values: Record<ProfileId, Record<EntryKey, ProfileValue>>; start: Association };
/**
 * What a unit sees of the profiles (C39), from the run snapshot in force (`snapshot`, its fingerprint): `association` =
 * the snapshot's start association with the projection's newest `association` decision per role applied (C62c);
 * `values` = the values of every profile that association names for a role, and of every population profile; no other
 * profile reaches a unit. A unit finds a role's profile only through the engine's reader helper.
 */
export type ProfilesView = { snapshot: string; association: Association; values: Record<ProfileId, Record<EntryKey, ProfileValue>> };
/** The snapshot sidecar `<recording>.snapshot.json`. */
export type RunSnapshots = { start: string; snapshots: Record<string, RunSnapshot> };

/** The game's actual compound ids of the intermediate and the wet (F1 25 UDP spec); every other tyre id is a slick. */
const INTER_COMPOUND = '7';
const WET_COMPOUND = '8';

/** A game id in a profile id: a whole number, written without sign or leading zeros (`0` itself allowed). */
const isGameId = (part: string): boolean => /^(0|[1-9]\d*)$/.test(part);

type Parsed = { kind: ProfileKind; above: ProfileId | null };

/** Every population id with its kind and the profile above it. */
const POPULATIONS: Readonly<Record<string, Parsed>> = {
  'track:population': { kind: 'trackPopulation', above: null },
  'car:population': { kind: 'carPopulation', above: null },
  'tyre:population': { kind: 'tyrePopulation', above: null },
  'driver:ai-population': { kind: 'aiPopulation', above: 'driver:defaults' },
  'driver:defaults': { kind: 'driverDefaults', above: null },
};

/** The kind of `id` and the profile above it; an id of no known form is a bug (C3) and throws. */
const parse = (id: ProfileId): Parsed => {
  const population = Object.hasOwn(POPULATIONS, id) ? POPULATIONS[id] : undefined;
  if (population !== undefined) return population;
  const [type, ...rest] = id.split(':');
  const part = rest.join(':');
  if (type === 'track' && isGameId(part)) return { kind: 'track', above: 'track:population' };
  if (type === 'car' && isGameId(part)) return { kind: 'car', above: 'car:population' };
  if (type === 'tyre' && isGameId(part)) return { kind: part === INTER_COMPOUND ? 'inter' : part === WET_COMPOUND ? 'wet' : 'slick', above: 'tyre:population' };
  if (type === 'driver' && rest.length === 2 && rest[0] === 'ai' && isGameId(rest[1] ?? '')) return { kind: 'aiDriver', above: 'driver:ai-population' };
  if (type === 'driver' && rest.length === 2 && rest[0] === 'person' && rest[1] !== '') return { kind: 'person', above: 'driver:defaults' };
  throw new Error(`not a profile id: ${JSON.stringify(id)}`);
};

/**
 * The profile above in the tree (contract changes 3, 4: "above", never "parent"): `track:<id>` → `track:population`, `car:<id>` → `car:population`,
 * `tyre:<id>` → `tyre:population`, `driver:ai:<id>` → `driver:ai-population` → `driver:defaults`, `driver:person:<slug>` →
 * `driver:defaults`; a root (`track:population`, `car:population`, `tyre:population`, `driver:defaults`) → `null`.
 * Structure only: it never computes a value and is not a parent (parents are the estimators', contract change 4).
 */
export function profileAbove(id: ProfileId): ProfileId | null {
  return parse(id).above;
}

/** The kind of profile an id names (structure only). */
export function profileKindOf(id: ProfileId): ProfileKind {
  return parse(id).kind;
}

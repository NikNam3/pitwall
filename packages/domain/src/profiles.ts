// Profiles, entries and the run snapshot (C62a, C62b, C62c; race-model design `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md`,
// math `docs/superpowers/specs/2026-11-22-race-model-math.md`): one named, stored set of entry values per track, car,
// actual compound and driver, the population profiles above them, what every entry declares, the roles a session's
// profiles fill and the snapshot a run reads. JSON-safe. Structure only: values are the estimators' (C43).
import type { SessionRef } from './basis.ts';
import type { Known } from './known.ts';
import type { Association, EntryKey, EntryKind, LearnHyper, ProfileId, ValueRef } from './profile-refs.ts';
import { RACE_LENGTHS, type RaceLength } from './session.ts';

export type { Association, EntryKey, EntryKind, LearnHyper, ProfileId, ProfileRole, ValueRef } from './profile-refs.ts';

export const PROFILE_TYPES = ['track', 'car', 'tyre', 'driver'] as const;
export type ProfileType = (typeof PROFILE_TYPES)[number];
export const SESSION_KINDS = ['practice', 'qualifying', 'race'] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];
/** The closed condition list (C12a). */
export const CONDITIONS = ['wetness', 'neutralisation', 'sessionKind', 'raceLength', 'aiDifficulty', 'equalCars'] as const;
/** The learning pipeline's default hyperparameters (design §9, math §3.2): outside the rules version's walk (R0), so a changed half-life rebuilds nothing. */
export const LEARN_HYPER_DEFAULTS: LearnHyper = { halfLifeAiDays: 365, halfLifeHumanDays: 90, nu: 4 };
/**
 * An entry's unit (C4 where it applies). `pctLap`: a fraction of the track's base lap; `perPoint`: a fraction of the lap
 * per rating or difficulty point; `pctLapPerLap`: a fraction of the lap per lap run; `msPerKg`: ms per kg of fuel;
 * `msPerLap`: ms of wetness (the slick's scale) per lap; `perS`: a fraction of the wear rate per second of wetness lost;
 * `pctPerLapPerC`: wear percentage points per lap per °C; `logOdds`: log-odds of a pass; `laps`: a duration in laps;
 * `points`: the game's rating points; `dimensionless`: a distribution's shape; `msPerSlot`: ms per grid slot behind slot
 * 1 (`race-start.gridSlopeMs`, R82).
 */
export type EntryUnit =
  | 'ms' | 'pctLap' | 'share' | 'factor' | 'logFactor' | 'msPerPct' | 'msPerMs' | 'kgPerLap' | 'perLap' | 'perPoint' | 'count'
  | 'pctLapPerLap' | 'msPerKg' | 'msPerLap' | 'perS' | 'pctPerLapPerC' | 'logOdds' | 'laps' | 'points' | 'dimensionless' | 'msPerSlot';
/** Which kind of profile holds a value: an estimator declares its parents per kind (contract change 4), never by the frames a car is driven in this lap. */
export type ProfileKind = 'track' | 'trackPopulation' | 'car' | 'carPopulation' | 'slick' | 'inter' | 'wet' | 'tyrePopulation' | 'aiDriver' | 'aiPopulation' | 'person' | 'driverDefaults';
/**
 * A value's parent for one kind of profile, declared by its estimator (contract change 4; math §4.2 row by row): a key in a profile (`self`: the same profile; the
 * key may differ: a track's wear correction per compound → its overall correction; an AI driver's difficulty slope →
 * the AI population's `session-levels.difficultySlope`); `rating`, AI drivers only: rating slope of the session kind ×
 * (`ratings.pace` − `r_ref`), applied by the owning estimator (a game input, design §5); `file`, a file-defaulted entry
 * only (its declared default `{ file }`, R85; glossary "parent", C62b): the profile's own file value of the key (its
 * per-thing statement, like a rating) corrected by the type population's learned `<key>.fileCorrection` (a factor, or
 * for a `logOdds` entry an added log-odds) ± `<key>.fileTauBetween`, applied by the owning estimator; a profile whose
 * file lacks the value shrinks toward the population's value of the key ± `<key>.tauBetween`, as an unrated AI driver
 * does; or `null`: a root resting on its declared default. A family value (the slick family) is the each-entry's own key
 * in the population profile.
 */
export type ParentRef = { profile: ProfileId | 'self'; key: EntryKey } | { rating: true } | { file: true } | { zeroPoint: string } | null;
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
 * changes it only at a version change, which flags every value learned in another version stale, R22); every learned value records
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
   * a track's from its track file, an AI driver's from the ratings file; a thing whose file lacks it gets the entry's
   * `otherwise` where declared (R94), else `unknown('notApplicable')`. Differences between kinds (AI against human) are learned, never declared.
   */
  declared:
    | { value: Known<number>; spread: number; from: { kind: 'game' | 'literature' | 'research' | 'neutral'; note: string } }
    | {
        file: 'track' | 'ratings';
        field: string;
        spread: number;
        from: { kind: 'file'; note: string };
        /** The default of a thing whose file lacks the field (R94), with its own spread and source. */
        otherwise?: { value: Known<number>; spread: number; from: { kind: 'research' | 'literature' | 'neutral' | 'game'; note: string } };
      }
    /** The grid's mean of a ratings-file field (`ratings.paceRef`, r_ref: R70; review L9). */
    | { ratingsMean: 'pace'; spread: number; from: { kind: 'ratingsMean'; field: 'pace'; note: string } }
    /**
     * The grid's standard deviation of a ratings-file field over the drivers it rates, the population sd (n denominator:
     * the grid is the population; `ratings.paceSd`, the ratings' spread: math §4, an AI driver the ratings file lacks).
     */
    | { ratingsSd: 'pace'; spread: number; from: { kind: 'ratingsSd'; field: 'pace'; note: string } };
  /** What our own research found (math §15, research 19–26): never used by the model, only by the checks that learning rediscovers it. */
  expected?: { value: number; spread?: number; source: string };
  /**
   * Math §3.2's three-kind rule (R34): 1, a term with its own level (round and session τ, generated on every profile of
   * the type, R61); 2, a value inside a kind-1 term (`in`); 3, a model spread, a game statement or what one fixes;
   * `'deferred'`, a wet value not learned for now (R31), kept at its declared default.
   */
  kind: EntryKind;
  /** Has `<key>.tauBetween`: a parent other than a root (math §4.2). */
  between: boolean;
  /**
   * Its round and session τ's unit when not the entry's: `pctLap` for `session-levels.base` (math §0: W, E are % offsets);
   * `dimensionless` (logs) for every positive value (noise, repair and release gap, imperfection's scale and shape, the
   * SC and VSC durations; review K5: no negative draw) and for entries fitted in logs: wear, fuel, rates (math §2.2, §2.3, §4.1).
   */
  levelUnit?: EntryUnit;
  /** Kind 2 only: the kind-1 term it lies inside (math §3.2's "Level" column, R45), e.g. `car-pace.offset` → `driver-pace.offset`. */
  in?: EntryKey;
  /**
   * A population-only entry held by several populations (a driver τ's `tauBetween` and a driver entry's
   * `raceLengthBetween`: `driver:ai-population` and `driver:defaults`; R61, review K9, N3). `holder` names the first.
   */
  holders?: readonly ProfileId[];
  teaches: readonly SessionKind[];
  conditions: readonly (typeof CONDITIONS)[number][];
};
export type ValueSource =
  /** `file`: the committed file the value comes from (C62b); absent for a declared value no file states (an entry's `otherwise` included, R94): only a file's value takes the file layer (R85). */
  | { kind: 'declared'; from: string; file?: 'track' | 'ratings' }
  | {
      kind: 'learned';
      /** Each session it learned from with its statistic's fingerprint (math §9.2, §9.3). */
      sessions: { ref: SessionRef; stats: string }[];
      /** Every value the estimate used (reads, parents, level τs) by its fingerprint (math §9.3). */
      used: Record<ValueRef, string>;
      /** The pipeline's hyperparameters it was learned under (R16, R25a). */
      hyper: LearnHyper;
      /** the zero points and reference-set versions it was learned in, e.g. `car-sum-0@f1-25-teams` (a zero-point parent is recorded by its id: `ai-wear-1`) */
      against: string;
      gameVersion: string | null;
      estimatorVersion: number;
      learnedAt: string;
      /** No data of its own: its parent ± spread (R63). */
      noData?: true;
    }
  | { kind: 'override'; note: string };
/**
 * The number a committed file states in `v` (R85, ruling Q4 a): a declared value whose source names its file; `undefined`
 * for any other value (an entry's `otherwise`, the track population's mean over the files, a learned or overridden one).
 * Only such a value takes the file layer: `pit-loss`'s file layer, learning's file parent and the rediscovery check's
 * file-stated start (C43: one reading of "the file states it").
 */
export const fileStatedNumber = (v: { readonly value: Known<number>; readonly source: { readonly kind: string; readonly file?: 'track' | 'ratings' } } | undefined): number | undefined =>
  v !== undefined && v.source.kind === 'declared' && v.source.file !== undefined && v.value.known ? v.value.value : undefined;
/** An entry's value in one profile (C62a, math §9.2). Spreads in the entry's unit. */
export type ProfileValue = {
  /** C3: missing = `unknown(reason)`, never null or 0. `at` is always 0 (profile values are not on the race clock). Reasons: `notApplicable` = no source holds a value (an unrated AI driver's rating, a track without its track file, an entry no research has measured); `insufficientData` = learned from too few sessions, or from an input that never varied (math §9.5). When unknown, the spreads are 0 and nothing reads them. */
  value: Known<number>;
  total: number;               // total spread
  own: number;                 // own spread given the values it read (what the chained draw uses)
  df: number;                  // degrees of freedom of the predictive (sessions, not laps)
  spreadKind: 'parameter' | 'predictive';
  /** By the value read (math §8.1: the car block and a driver's reads cross profiles). */
  sensitivities: Record<ValueRef, number>;
  block?: { id: string; covariance: Record<ValueRef, number> };
  source: ValueSource; stale: boolean;
};
export type Profile = {
  id: ProfileId; type: ProfileType; name: string; createdBy: 'pitwall' | 'user';
  values: Record<EntryKey, ProfileValue>;                      // learned values only
  overrides: Record<EntryKey, { value?: number; total?: number; note: string }>;
  excluded: SessionRef[];
};
/** Every profile resolved and frozen as resolved (no widening, R15; C62a, C38). */
export type RunSnapshot = { fingerprint: string; values: Record<ProfileId, Record<EntryKey, ProfileValue>>; start: Association };
/**
 * What a unit sees of the profiles (C39), from the run snapshot in force (`snapshot`, its fingerprint): `association` =
 * the snapshot's start association with the projection's newest `association` decision per role applied (C62c);
 * `values` = the values of every profile that association names for a role, and of every population profile; no other
 * profile reaches a unit. A unit finds a role's profile only through the engine's reader helper.
 */
export type ProfilesView = { snapshot: string; association: Association; values: Record<ProfileId, Record<EntryKey, ProfileValue>> };
/** The snapshot sidecar `<recording>.snapshot.json`: `startAt`, the record index the start snapshot entered at (contract change 5). */
export type RunSnapshots = { start: string; startAt: number | null; snapshots: Record<string, RunSnapshot> };

/**
 * R68, review K1: a per-setting key. The generator declares `<key>#<rl>` for the six settings of every
 * `isPerRaceLength` entry: same estimator, kind, unit and teaches, parent the pooled key, spread
 * `<key>.raceLengthBetween` (a population value, neutral weak prior, learned once over every profile of the key, R61;
 * review M2; for a driver entry held through `holders` by `driver:ai-population` and `driver:defaults`, the AI one
 * learned in the AI stage over AI drivers, the defaults one in the human stage over persons, so the cut holds; review
 * N3); for a kind-1 entry only, its own round and session τs `<key>#<rl>.tauRound`, `.tauSession` (R74; review M10,
 * N2), and the pooled key keeps its own τs (R77).
 */
export type RaceLengthKey = `${EntryKey}#${RaceLength}`;

/** R68: whether the race-length setting acts on the entry, so it holds a value per setting. */
export const isPerRaceLength = (e: EntryDeclaration): boolean => e.conditions.includes('raceLength');

/**
 * Review O3: a kind-1 entry's round and session τs at setting `rl`: `<key>#<rl>.tauRound|tauSession` for a known
 * setting (R74; absent → the population profile's same `<key>#<rl>` τ, its parent, R61; review P6), the pooled key's
 * for 'unknown' (R77). Every τ a profile holds resolves (to its declared default at least), so the fallback serves only
 * τs a population holds.
 */
export const tausAt = (
  values: Readonly<Record<EntryKey, ProfileValue>>,
  key: EntryKey,
  rl: RaceLength | 'unknown',
  population: Readonly<Record<EntryKey, ProfileValue>>,
): { round: number; session: number } => {
  const at = rl === 'unknown' ? key : `${key}#${rl}`;
  const tau = (suffix: 'tauRound' | 'tauSession'): number => {
    const k = `${at}.${suffix}`;
    const v = (Object.hasOwn(values, k) ? values[k] : undefined) ?? (Object.hasOwn(population, k) ? population[k] : undefined);
    if (v === undefined || !v.value.known) throw new Error(`tausAt: no value for ${k} in the profile or its population`);
    return v.value.value;
  };
  return { round: tau('tauRound'), session: tau('tauSession') };
};

/**
 * R68: the value a session with race-length `rl` reads: `<key>#<rl>` for a known setting, the pooled `<key>` for
 * 'unknown'. No fallback (C62a; P1 review fix 1): resolution gives every held `<key>#<rl>` its override, learned value
 * or declared default (R76's value at declaration time), and a key missing from a snapshot is `decodeSnapshot`'s case
 * (its declared default). A missing value is a bug (C3): it throws.
 */
export const valueAt = (values: Readonly<Record<EntryKey, ProfileValue>>, key: EntryKey, rl: RaceLength | 'unknown'): ProfileValue => {
  const at = rl === 'unknown' ? key : `${key}#${rl}`;
  const v = Object.hasOwn(values, at) ? values[at] : undefined;
  if (v === undefined) throw new Error(`valueAt: no value for ${at}`);
  return v;
};

/** Whether a run refines the entry through its levels: kind 1 only (population entries are never kind 1; design §10). */
export const isRefined = (e: EntryDeclaration): boolean => e.kind === 1;

/**
 * R31, R57 ("inter and wet tyre values … stay at their declared defaults"; never moved, in learning or in a run;
 * review F3): by key (kind 'deferred') and by profile: every value of `tyre:7` and `tyre:8`, and
 * `wear-factors.trackCorrection.7|8`.
 */
export const isDeferred = (e: EntryDeclaration, profile: ProfileId, key: EntryKey): boolean =>
  e.kind === 'deferred' || profile === `tyre:${INTER_COMPOUND}` || profile === `tyre:${WET_COMPOUND}` || DEFERRED_KEY.test(key);

/** The game's actual compound ids of the intermediate and the wet (F1 25 UDP spec); every other tyre id is a slick. */
const INTER_COMPOUND = '7';
const WET_COMPOUND = '8';

/**
 * The deferred track corrections (R31, R57: the inter's and the wet's), their per-setting values and every spread
 * generated for them (supervisor ruling on P1's Q2: a deferred value's τs, their between spreads, its `#<rl>` copies
 * and theirs keep their declared defaults too).
 */
const DEFERRED_KEY = new RegExp(
  `^wear-factors\\.trackCorrection\\.(${INTER_COMPOUND}|${WET_COMPOUND})(#(${RACE_LENGTHS.join('|')}))?(\\.(tauRound|tauSession|tauBetween|raceLengthBetween))*$`,
);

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

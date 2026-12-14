// The estimator properties (contract C62a, C86; race-model M1, math §4.3, §6, §8.1, design §2, §6, contract change 4):
// one generic check every estimator's tests call (`checkEstimator`), so Plan 2's estimators are held to one definition of
// "combine is associative", "no data → parent", "zero points hold", "fair parents" and "recovers known values".
// The engine cannot import what analysis declares (C1): the zero points (`ZERO_POINTS`), the entry declarations
// (`ALL_ENTRIES`) and the simulated data come in as arguments. Analysis tests import this file by relative path, as they
// import the guarded view: `../../../engine/test/support/estimator-properties.ts`.
import fc from 'fast-check';
import {
  LEARN_HYPER_DEFAULTS,
  profileAbove,
  profileKindOf,
  type EntryDeclaration,
  type EntryKey,
  type ParentRef,
  type ProfileId,
  type ProfileKind,
  type ProfileType,
  type ProfileValue,
  type ValueRef,
  type ZeroPoint,
} from '@pitwall/domain';
import type { Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '../../src/calc/estimator-types.ts';
import type { DeepReadonly } from '../../src/util/deep-readonly.ts';
import { createRng, type Rng } from '../../src/util/rng.ts';

/** The property `checkEstimator` found broken, in the order it checks them. */
export type CheckProperty =
  | 'parents' // a parent names a key its profile cannot hold, a kind of another type, an unknown zero point; an asParentOf zero point not declared as the parent
  | 'fairness' // a driver entry's AI and person parents take none of the three allowed shapes (contract change 4)
  | 'associative' // combine(combine(a, b), c) ≠ combine(a, combine(b, c))
  | 'empty' // combine(empty, a) ≠ a or combine(a, empty) ≠ a
  | 'subtract' // subtract(combine(a, b), b) ≠ a
  | 'fold' // folding a draw's sessions one by one ≠ combining them in any other grouping
  | 'zeroPoint' // an estimate breaks a zero point on a profile, a kind or a mean over a reference set (to 1e-9)
  | 'noDataParent' // a profile with no data of its own is not exactly its declared parent ± its between spread
  | 'othersUnchanged' // adding a profile with no data moves another profile's estimate
  | 'noDataTaus' // a profile with no data of its own holds a level τ other than its population's (R61)
  | 'recovery' // fewer than 90 % of the draws' estimates lie within 2 total spreads of the simulated truth
  | 'observeSensitivities' // an observation's sensitivity differs from the §8.1 secant of its value over the read's own spread (1e-6)
  | 'observeRecovery'; // fewer than 90 % of the planted session values θ_s lie within 2 spreads of their observation

/** What `checkEstimator` throws: the estimator, the broken property and what broke it. */
export class EstimatorCheckError extends Error {
  readonly property: CheckProperty;
  constructor(estimator: string, property: CheckProperty, detail: string) {
    super(`${estimator}: ${property}: ${detail}`);    this.name = 'EstimatorCheckError';
    this.property = property;
  }
}

/** One simulated draw: the known values, the sessions they produce and, when the draw varies them, the resolved values the estimate reads. */
export type Simulated = {
  /** The values the sessions were simulated from, by profile and entry: recovery compares the estimate with them. */
  truth: Record<ProfileId, Record<EntryKey, number>>;
  sessions: readonly DeepReadonly<SessionSlice>[];
  /** This draw's resolved values (parents, between spreads, ratings, read values); default the options' `values`. */
  values?: ProfileValues;
  /**
   * Per session (in `sessions`' order) the session values θ_s = v + u_w + u_s the draw planted, by value (contract change
   * 5, math §8.1): `observe` recovery compares each session's observation with them (a rate entry's: its rate per unit
   * of exposure). Absent: the draw plants none.
   */
  sessionTruth?: readonly Readonly<Record<ValueRef, number>>[];
};

/** The rating parent (`{ rating: true }`, AI drivers only; math §5.2, design §2): `β_kind · (ratings.pace − ref)`. */
export type RatingParent = {
  /** `r_ref`, the reference rating every rating parent measures from. */
  ref: number;
  /** The spread of the ratings file's pace ratings: what an unrated AI driver's parent widens by (× the slope). */
  sd: number;
  /** The key of the rating guess `β_guess`, held by `driver:ai-population` (`driver-pace.ratingGuess`, R60). */
  slope: EntryKey;
};

/**
 * The options of `checkEstimator`, one object (Plan 2's 20 estimators all call it):
 * - `gen`: arbitrary statistics as `measure` makes them, for the algebra (associative, empty, subtract);
 * - `simulate(rng)`: one draw of known values and the sessions they produce (fold, zero points, recovery; draw 0 is
 *   also the data the no-data check adds a new profile to);
 * - `noData(profile)`: a statistic that concerns `profile` and holds no data of it, so `estimate` returns its value
 *   (a session whose association names it for a role it drove no frames in);
 * - `values`: the resolved values `estimate` reads as `prior` and `read`, as a run snapshot holds them: every parent's
 *   value, every between spread `<key>.tauBetween` in its holders, the ratings, the values it reads;
 * - `entries`: every declared entry (analysis's `ALL_ENTRIES`, or a test's own): which profile can hold which key, the
 *   declared defaults of root parents;
 * - `zeroPoints`: every zero point (analysis's `ZERO_POINTS`, or a test's own);
 * - `rating`: the rating parent's reference, the ratings' spread and the slope key; required when a parent is `{ rating: true }`;
 * - `fileValues`: the profiles' file values (R85's file parent), read through `prior` as each profile's declared default;
 * - `newProfiles`: per kind the profiles the no-data check estimates without data (default `NEW_PROFILES`: an id no
 *   recording uses, the population itself for a population kind, `tyre:7` and `tyre:8` for inter and wet); a rated and
 *   an unrated AI driver for a rating parent;
 * - `equal`: whether two statistics are equal up to rounding (default: deep equality, numbers to 1e-9 relative);
 * - `ctx`: the estimator's context (default: empty config, `hyper: LEARN_HYPER_DEFAULTS`, review H8); `draws` (200), `runs` (fast-check runs, 100), `seed` (1).
 */
export type EstimatorCheck<S> = {
  gen: fc.Arbitrary<S>;
  simulate: (rng: Rng) => Simulated;
  noData: (profile: ProfileId) => S;
  values: ProfileValues;
  entries: readonly EntryDeclaration[];
  zeroPoints: readonly ZeroPoint[];
  rating?: RatingParent;
  newProfiles?: Partial<Record<ProfileKind, readonly ProfileId[]>>;
  /**
   * Kinds whose value of the estimator's entries is never learned (a game input the kind lacks, design goal 2: the AI
   * difficulty acts on AI-driven frames only; E9 Q1 c1): its parent is `null` (a root on the declared default), the
   * fairness guard accepts that fourth shape, and the no-data check requires the estimate to hold **no** value of it.
   */
  notLearned?: Partial<Record<ProfileKind, true>>;
  /**
   * The profiles' file values of file-defaulted entries (R85, run5 revision §3): every `estimate` the check calls reads
   * each as the profile's declared default in its `prior` (ahead of `values`, so `withoutOwn` cannot drop it), and the
   * no-data check's file parent reads it as F. A profile without one here has no file value.
   */
  fileValues?: Record<ProfileId, Record<EntryKey, number>>;
  equal?: (a: S, b: S) => boolean;
  ctx?: EstimatorCtx;
  draws?: number;
  runs?: number;
  seed?: number;
};

/** The profile type each kind of profile belongs to. */
const TYPE_OF: Readonly<Record<ProfileKind, ProfileType>> = {
  track: 'track',
  trackPopulation: 'track',
  car: 'car',
  carPopulation: 'car',
  slick: 'tyre',
  inter: 'tyre',
  wet: 'tyre',
  tyrePopulation: 'tyre',
  aiDriver: 'driver',
  aiPopulation: 'driver',
  person: 'driver',
  driverDefaults: 'driver',
};

/** The one profile of each population kind. */
const POPULATION_OF: Readonly<Partial<Record<ProfileKind, ProfileId>>> = {
  trackPopulation: 'track:population',
  carPopulation: 'car:population',
  tyrePopulation: 'tyre:population',
  aiPopulation: 'driver:ai-population',
  driverDefaults: 'driver:defaults',
};

/**
 * Where a kind's between spread lives (R61; review K9): a driver's in the population its parent lies in (an AI driver's
 * and the AI population's in the AI driver population, a person's and driver defaults' in driver defaults: one key held
 * by both); the rest in their type's population.
 */
const TAU_OF: Readonly<Record<ProfileKind, ProfileId>> = {
  track: 'track:population',
  trackPopulation: 'track:population',
  car: 'car:population',
  carPopulation: 'car:population',
  slick: 'tyre:population',
  inter: 'tyre:population',
  wet: 'tyre:population',
  tyrePopulation: 'tyre:population',
  aiDriver: 'driver:ai-population',
  aiPopulation: 'driver:ai-population',
  person: 'driver:defaults',
  driverDefaults: 'driver:defaults',
};

/** The between spread of `key` for profiles of `kind`: its holder and key (`<key>.tauBetween`, R61). */
export const tauBetweenOf = (key: EntryKey, kind: ProfileKind): { holder: ProfileId; key: EntryKey } => ({ holder: TAU_OF[kind], key: `${key}.tauBetween` });

/** `profile`'s value `key` as a sensitivity names it (math §8.1). */
const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** The profiles the no-data check estimates without data, by kind, unless the options name others. */
export const NEW_PROFILES: Readonly<Record<ProfileKind, readonly ProfileId[]>> = {
  track: ['track:9999'],
  trackPopulation: ['track:population'],
  car: ['car:9999'],
  carPopulation: ['car:population'],
  slick: ['tyre:9999'],
  inter: ['tyre:7'],
  wet: ['tyre:8'],
  tyrePopulation: ['tyre:population'],
  aiDriver: ['driver:ai:9999'],
  aiPopulation: ['driver:ai-population'],
  person: ['driver:person:check-new'],
  driverDefaults: ['driver:defaults'],
};

/** A value's number, `undefined` when absent or unknown. */
const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** Two numbers equal to `tol` relative (absolute below 1). */
const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

/** Deep equality with numbers compared by `near`: the default `equal` of statistics, and of values. */
export const closeTo = (a: unknown, b: unknown, tol = 1e-9): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return (Number.isNaN(a) && Number.isNaN(b)) || near(a, b, tol);
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Object.is(a, b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => closeTo((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], tol));
};

/** A read of values: the first source holding the profile's key. */
const lookupIn =
  (...sources: readonly (Readonly<ProfileValues> | undefined)[]): ReadValue =>
  (profile, key) => {
    for (const s of sources) {
      const v = s?.[profile]?.[key];
      if (v !== undefined) return v;
    }
    return undefined;
  };

/** The kind of `id`, `undefined` for an id of no known form. */
const kindOf = (id: ProfileId): ProfileKind | undefined => {
  try {
    return profileKindOf(id);
  } catch {
    return undefined;
  }
};

/** What a value with no data of its own must be (C86, math §4.3): `own`, `sensitivities` and `spreadKind` only where the parent fixes them. */
export type Expected = { value: number; total: number; own?: number; sensitivities?: Record<ValueRef, number>; spreadKind?: 'parameter' };

/**
 * What `parentExpectation` reads besides the values. `fileValue`: a profile's file value of a key (R85's file parent,
 * the per-track statement), `undefined` when its file lacks it (or no file values are given).
 */
export type ParentContext = {
  zeroPoints: readonly ZeroPoint[];
  entries: readonly EntryDeclaration[];
  rating?: RatingParent;
  fileValue?: (profile: ProfileId, key: EntryKey) => number | undefined;
};

/**
 * The value of `at.key` in `at.profile` (of `at.kind`) with no data of its own, from its declared parent `ref` (math §4.3,
 * Plan 1 M1): τ_b = the kind's between spread of the key (`tauBetweenOf`), read through `read`, as is the parent:
 * - a key in a profile (`self`: the same one), the parent's resolved value `P`: `P.value ± √(τ_b² + P.total²)`, own τ_b,
 *   sensitivities `{ [P's ref]: 1 }`, a parameter spread;
 * - `{ rating: true }`, with the AI driver's `ratings.pace` r and the slope β: `β.value · (r − r_ref) ±
 *   √(τ_b² + ((r − r_ref) · β.total)²)`, own τ_b, sensitivities `{ [β's ref]: r − r_ref }`, a parameter spread; unrated:
 *   the AI driver population's value of the key `A`, `A.value ± √(τ_b² + (sd · β.value)² + A.total²)`, own τ_b;
 * - `{ file: true }` (R85, run5 revision §3, math §4.2), with the profile's file value F (`ctx.fileValue`) and its
 *   population's (the holder of τ_b) learned correction `c` = `<key>.fileCorrection` and spread f_b = `<key>.fileTauBetween`:
 *   a `factor` correction `F · c.value ± √(f_b² + (F · c.total)²)`, sensitivities `{ [c's ref]: F }`; a `logOdds`
 *   correction (by the unit of the `fileCorrection` entry) `p = expit(logit(F) + c.value) ± √(f_b² + (p(1 − p) · c.total)²)`,
 *   sensitivities `{ [c's ref]: p(1 − p) }`; own f_b, a parameter spread. No file value: the population's value of the
 *   key as a key-in-a-profile parent (± √(τ_b² + its total²), own τ_b);
 * - `{ zeroPoint }`: its value `± τ_b`, own τ_b (never 0 for τ_b > 0);
 * - `null`, a root: the declared default and its spread (from a file: the value `read` gives, as the snapshot resolved it).
 * A string says what is missing to compute it.
 */
export function parentExpectation(ref: ParentRef, at: { profile: ProfileId; key: EntryKey; kind: ProfileKind }, read: ReadValue, ctx: ParentContext): Expected | string {
  if (ref === null) {
    const decl = ctx.entries.find((d) => d.key === at.key);
    if (decl === undefined) return `${at.key} is not declared`;
    if ('value' in decl.declared) return decl.declared.value.known ? { value: decl.declared.value.value, total: decl.declared.spread } : `${at.key}'s declared default is unknown`;
    const v = read(at.profile, at.key);
    const value = numberOf(v);
    const file = 'file' in decl.declared ? decl.declared.file : 'ratings';
    return value === undefined || v === undefined ? `${at.profile} has no ${at.key} from its ${file} file` : { value, total: v.total };
  }
  const kindTau = tauBetweenOf(at.key, at.kind);
  if ('file' in ref) {
    // R85's file layer: the file value corrected by the population's learned correction; no file value: the population's
    const pop = kindTau.holder;
    const f = ctx.fileValue?.(at.profile, at.key);
    if (f === undefined) return parentExpectation({ profile: pop, key: at.key }, at, read, ctx);
    const corrKey = `${at.key}.fileCorrection`;
    const corrDecl = ctx.entries.find((d) => d.key === corrKey);
    if (corrDecl === undefined) return `${corrKey} is not declared`;
    const corr = read(pop, corrKey);
    const c = numberOf(corr);
    if (corr === undefined || c === undefined) return `no file correction ${corrKey} in ${pop}`;
    const fb = numberOf(read(pop, `${at.key}.fileTauBetween`));
    if (fb === undefined) return `no file spread ${at.key}.fileTauBetween in ${pop}`;
    const cRef = refOf(pop, corrKey);
    if (corrDecl.unit === 'logOdds') {
      if (!(f > 0 && f < 1)) return `${at.profile}'s file value ${f} of ${at.key} is no share, yet its correction is in log-odds`;
      const p = 1 / (1 + Math.exp(-(Math.log(f / (1 - f)) + c)));
      const slope = p * (1 - p);
      return { value: p, total: Math.hypot(fb, slope * corr.total), own: fb, sensitivities: { [cRef]: slope }, spreadKind: 'parameter' };
    }
    return { value: f * c, total: Math.hypot(fb, f * corr.total), own: fb, sensitivities: { [cRef]: f }, spreadKind: 'parameter' };
  }
  // where the catalogue declares the between spread, when that is not the kind's own population (e.g. a person's
  // difficulty slope, whose parent and spread lie in the AI driver population; E9 Q1 a)
  const declaredTb = ctx.entries.find((d) => d.key === kindTau.key);
  const holders = declaredTb === undefined ? [] : (declaredTb.holders ?? (declaredTb.holder === undefined ? [] : [declaredTb.holder]));
  const tau = holders.length > 0 && !holders.includes(kindTau.holder) ? { ...kindTau, holder: holders[0] as ProfileId } : kindTau;
  const tb = numberOf(read(tau.holder, tau.key));
  if (tb === undefined) return `no between spread ${tau.key} in ${tau.holder}`;
  if ('zeroPoint' in ref) {
    const zp = ctx.zeroPoints.find((z) => z.id === ref.zeroPoint);
    return zp === undefined ? `unknown zero point ${ref.zeroPoint}` : { value: zp.value, total: tb, own: tb };
  }
  if ('rating' in ref) {
    if (ctx.rating === undefined) return 'a rating parent without the rating options';
    const { ref: rRef, sd, slope } = ctx.rating;
    const beta = read('driver:ai-population', slope);
    const b = numberOf(beta);
    if (beta === undefined || b === undefined) return `no rating slope ${slope} in driver:ai-population`;
    const r = numberOf(read(at.profile, 'ratings.pace'));
    if (r !== undefined) {
      const d = r - rRef;
      return { value: b * d, total: Math.hypot(tb, d * beta.total), own: tb, sensitivities: { [refOf('driver:ai-population', slope)]: d }, spreadKind: 'parameter' };
    }
    const pop = read('driver:ai-population', at.key);
    const a = numberOf(pop);
    if (pop === undefined || a === undefined) return `an unrated AI driver, and driver:ai-population has no ${at.key}`;
    return { value: a, total: Math.hypot(tb, sd * b, pop.total), own: tb, spreadKind: 'parameter' };
  }
  const profile = ref.profile === 'self' ? at.profile : ref.profile;
  const parent = read(profile, ref.key);
  const p = numberOf(parent);
  if (parent === undefined || p === undefined) return `no parent value ${ref.key} in ${profile}`;
  const sensitivities = { [refOf(profile, ref.key)]: 1 };
  if (IS_LEVEL_TAU.test(at.key) && p > 0) {
    // A level's τ shrinks toward its parent's on the log scale (R61, math §4.3), τ_b the spread of log τ: the parent's
    // value as a log-normal (its median ± half its 95 % interval in sds, as every τ is stored), widened by τ_b in logs.
    const sP = Math.asinh((Z95 * parent.total) / p) / Z95;
    const s = Math.hypot(tb, sP);
    return { value: p, total: (p * Math.sinh(Z95 * s)) / Z95, own: (p * Math.sinh(Z95 * tb)) / Z95, sensitivities, spreadKind: 'parameter' };
  }
  return { value: p, total: Math.hypot(tb, parent.total), own: tb, sensitivities, spreadKind: 'parameter' };
}

/** A level's round or session τ (generated or declared by name, R61): its `.tauBetween` is a spread of log τ. */
const IS_LEVEL_TAU = /\.(tauRound|tauSession)$/;
/** The 95 % normal quantile: a τ is stored as its median ± half its 95 % interval in sds. */
const Z95 = 1.959963984540054;

/** What differs between `v` and `e`, or `undefined` when nothing does (to 1e-9 relative). */
const differs = (v: DeepReadonly<ProfileValue>, e: Expected): string | undefined => {
  const value = numberOf(v);
  if (value === undefined || !near(value, e.value)) return `value ${value ?? 'unknown'}, expected ${e.value}`;
  if (!near(v.total, e.total)) return `total ${v.total}, expected ${e.total}`;
  if (e.own !== undefined && !near(v.own, e.own)) return `own ${v.own}, expected ${e.own}`;
  if (e.sensitivities !== undefined && !closeTo(v.sensitivities, e.sensitivities)) return `sensitivities ${JSON.stringify(v.sensitivities)}, expected ${JSON.stringify(e.sensitivities)}`;
  if (e.spreadKind !== undefined && v.spreadKind !== e.spreadKind) return `spreadKind ${v.spreadKind}, expected ${e.spreadKind}`;
  return undefined;
};

/** Whether `ref` is the key `key` in profile `profile` (`key` undefined: any key). */
const isRef = (ref: ParentRef | undefined, profile: ProfileId, key?: EntryKey): ref is { profile: ProfileId; key: EntryKey } =>
  ref !== undefined && ref !== null && 'profile' in ref && ref.profile === profile && (key === undefined || ref.key === key);

/** Whether a profile of `kind` (`profile`: the one named; `undefined`: any of the kind, `self`) can hold `key` (C62a). */
const canHold = (entries: readonly EntryDeclaration[], kind: ProfileKind, profile: ProfileId | undefined, key: EntryKey): boolean =>
  entries.some((d) => d.key === key && d.type === TYPE_OF[kind] && (d.scope === 'each' || (d.holders ?? (d.holder === undefined ? [] : [d.holder])).some((h) => h === (profile ?? POPULATION_OF[kind]))));

/** The static checks: every parent names what can exist (`parents`), and the driver entries' parents are fair (`fairness`). */
function checkParents(e: Estimator<unknown>, opts: EstimatorCheck<unknown>, fail: (p: CheckProperty, d: string) => never): void {
  const declOf = (key: EntryKey): EntryDeclaration => opts.entries.find((d) => d.key === key) ?? fail('parents', `entry ${key} is not declared`);
  for (const key of e.entries) declOf(key);
  for (const [key, byKind] of Object.entries(e.parents)) {
    if (!e.entries.includes(key)) fail('parents', `a parent for ${key}, which is not one of its entries`);
    const decl = declOf(key);
    for (const [kind, ref] of Object.entries(byKind) as [ProfileKind, ParentRef][]) {
      if (TYPE_OF[kind] !== decl.type) fail('parents', `${key} (a ${decl.type} entry) declares a parent for kind ${kind}`);
      if (ref === null) continue;
      if ('rating' in ref) {
        if (kind !== 'aiDriver') fail('parents', `${key}: a rating parent for ${kind}; only AI drivers are rated`);
        if (opts.rating === undefined) fail('parents', `${key}: a rating parent without the rating options`);
        if (!canHold(opts.entries, 'aiDriver', undefined, 'ratings.pace')) fail('parents', `${key}: a rating parent, but no AI driver can hold ratings.pace`);
        if (!canHold(opts.entries, 'aiPopulation', 'driver:ai-population', opts.rating.slope)) fail('parents', `${key}: driver:ai-population cannot hold ${opts.rating.slope}`);
      } else if ('zeroPoint' in ref) {
        const zp = opts.zeroPoints.find((z) => z.id === ref.zeroPoint);
        if (zp === undefined) fail('parents', `${key}: unknown zero point ${ref.zeroPoint}`);
        if (zp.key !== key) fail('parents', `${key}: zero point ${zp.id} is of ${zp.key}`);
      } else if ('file' in ref) {
        if (!('file' in decl.declared)) fail('parents', `${key}: a file parent, but its declared default is not a file's`);
      } else {
        const self = ref.profile === 'self';
        const named = self ? POPULATION_OF[kind] : ref.profile;
        const namedKind = self ? kind : kindOf(ref.profile);
        if (namedKind === undefined) fail('parents', `${key}: ${ref.profile} is not a profile id`);
        if (!canHold(opts.entries, namedKind, named, ref.key)) fail('parents', `${key} (${kind}): ${self ? 'its own profile' : ref.profile} cannot hold ${ref.key}`);
      }
    }
  }
  for (const zp of opts.zeroPoints) {
    if (!e.entries.includes(zp.key) || !('asParentOf' in zp.on)) continue;
    const ref = e.parents[zp.key]?.[zp.on.asParentOf];
    if (!closeTo(ref, { zeroPoint: zp.id })) fail('parents', `${zp.key}: zero point ${zp.id} is the parent of kind ${zp.on.asParentOf}, declared ${JSON.stringify(ref)}`);
  }
  for (const key of e.entries) {
    const decl = declOf(key);
    if (decl.type !== 'driver' || decl.scope !== 'each') continue;
    const ai = e.parents[key]?.aiDriver ?? null;
    const person = e.parents[key]?.person ?? null;
    const same = closeTo(ai, person);
    const populations = isRef(ai, 'driver:ai-population') && isRef(person, 'driver:defaults', ai.key);
    const gameInput = ai !== null && ('rating' in ai || 'zeroPoint' in ai) && isRef(person, 'driver:defaults', key);
    const notLearned = person === null && opts.notLearned?.person === true;
    if (!same && !populations && !gameInput && !notLearned) fail('fairness', `${key}: AI driver ${JSON.stringify(ai)} and person ${JSON.stringify(person)} take none of the allowed shapes`);
  }
}

/** `ms` combined in a balanced tree: a grouping other than either fold. */
const tree = <S>(e: Estimator<S>, ms: readonly S[]): S => {
  if (ms.length === 0) return e.empty;
  if (ms.length === 1) return e.combine(e.empty, ms[0]!);
  const half = Math.floor(ms.length / 2);
  return e.combine(tree(e, ms.slice(0, half)), tree(e, ms.slice(half)));
};

/** Whether `out` keeps every zero point on a profile, a kind or a mean over a reference set of the estimator's entries (to 1e-9). */
const zeroPointBroken = (zeroPoints: readonly ZeroPoint[], entries: readonly EntryKey[], out: Readonly<ProfileValues>): string | undefined => {
  for (const zp of zeroPoints) {
    if (!entries.includes(zp.key)) continue;
    const on = zp.on;
    if ('profile' in on) {
      const v = out[on.profile]?.[zp.key];
      if (v !== undefined && !near(numberOf(v) ?? Number.NaN, zp.value)) return `${zp.id}: ${on.profile} at ${numberOf(v) ?? 'unknown'}`;
    } else if ('kind' in on) {
      for (const [id, values] of Object.entries(out)) {
        const v = values[zp.key];
        if (v !== undefined && kindOf(id) === on.kind && !near(numberOf(v) ?? Number.NaN, zp.value)) return `${zp.id}: ${id} at ${numberOf(v) ?? 'unknown'}`;
      }
    } else if ('meanOver' in on) {
      const { members, version } = on.meanOver;
      const present = members.filter((m) => out[m]?.[zp.key] !== undefined);
      if (present.length === 0) continue;
      if (present.length < members.length) return `${zp.id}: the estimate holds ${present.length} of the ${members.length} members of ${version}`;
      const mean = present.reduce((sum, m) => sum + (numberOf(out[m]![zp.key]) ?? Number.NaN), 0) / present.length;
      if (!near(mean, zp.value)) return `${zp.id}: the mean over ${version} is ${mean}`;
    }
  }
  return undefined;
};

/** The file values as declared defaults (the declared spread of the entry where it is file-declared, else 0), as a snapshot resolves them. */
const fileDefaultsOf = (fileValues: EstimatorCheck<unknown>['fileValues'], entries: readonly EntryDeclaration[]): ProfileValues =>
  Object.fromEntries(
    Object.entries(fileValues ?? {}).map(([profile, byKey]) => [
      profile,
      Object.fromEntries(
        Object.entries(byKey).map(([key, value]): [EntryKey, ProfileValue] => {
          const d = entries.find((x) => x.key === key)?.declared;
          const spread = d !== undefined && 'file' in d ? d.spread : 0;
          const from = d !== undefined && 'file' in d ? `${d.file} file` : 'file';
          return [key, { value: { known: true, value, at: 0 }, total: spread, own: spread, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'declared', from, ...(d !== undefined && 'file' in d && { file: d.file }) }, stale: false }];
        }),
      ),
    ]),
  );

/** `values` without `profile`'s own values of `keys` but those a file declares: the profile is new. */
const withoutOwn = (values: Readonly<ProfileValues>, profile: ProfileId, keys: readonly EntryKey[], entries: readonly EntryDeclaration[]): ProfileValues => {
  const own = values[profile];
  if (own === undefined) return values as ProfileValues;
  const kept = Object.fromEntries(Object.entries(own).filter(([key]) => !keys.includes(key) || entries.some((d) => d.key === key && 'file' in d.declared)));
  return { ...values, [profile]: kept } as ProfileValues;
};

/**
 * Checks estimator `e` (C86; math §4.3, §6, §8.1; design §2, §6; contract change 4) and throws an `EstimatorCheckError`
 * naming the first property it breaks, in this order:
 * 1. `parents`, `fairness`: every parent names a key its profile can hold, of a kind of the entry's type; a rating
 *    parent only for AI drivers; a zero point only of the entry's own key; every zero point `asParentOf` a kind of one of
 *    its entries is that kind's declared parent. Every driver entry's AI and person parents take one of three shapes:
 *    the same reference for both; `driver:ai-population` and `driver:defaults` with the same key; a game input or zero
 *    point (`{ rating: true }`, `{ zeroPoint }`) for AI drivers and `driver:defaults` with the entry's key for persons;
 * 2. `associative`, `empty`, `subtract` over `gen` (fast-check, `runs` runs, `seed`);
 * 3. `fold`: each draw's sessions measured and folded one by one, from the left and from the right, equal them combined
 *    in a balanced tree (the first 10 draws);
 * 4. `zeroPoint`: the estimate after each draw's first session and after all of them keeps every zero point on a
 *    profile, a kind or a mean over a reference set (all its members present once one is) of its entries, to 1e-9;
 * 5. `noDataParent`, `othersUnchanged`: per entry and per kind its `parents` lists, each of the kind's new profiles
 *    (`newProfiles`) is estimated with no data of its own (draw 0's sessions combined with `noData(profile)`; a
 *    population alone with `noData`), its own values removed from `values` (but a file's), and is exactly
 *    `parentExpectation` (the parent read from the same estimate first, then from `values`); every other profile's
 *    estimate stays as without it; `noDataTaus` (R61): each level τ of the entry (`<key>.tauRound`, `.tauSession`) the
 *    estimate gives such a profile equals its population's (the profile above it: from the same estimate, else `values`);
 * 6. `recovery`: over `draws` draws, for each entry, at least 90 % of the simulated truths lie within 2 total spreads of
 *    the estimate (a truth the estimate lacks or holds unknown counts as missed);
 * 7. `observeSensitivities` (contract change 5, math §8.1): over the first 10 draws, each session's `observe` (`read`
 *    over the draw's values) has, for every normal observation and every block value, each sensitivity equal to the
 *    §8.1 secant of its value over the read's own spread, within its declared range (one-sided where a side leaves it,
 *    shrunk where both do; simulator switch IM, IMC; to 1e-6 · max(1, |s|)), on the value's scale (R96, by R93's rule over
 *    its entry: a positive quantity's on the log, `v̂ · Δ ln v / Δ read`, a share's on the logit, `v̂ (1 − v̂) · Δ logit v /
 *    Δ read`, every other in its unit; a non-finite secant fails);
 *    a sensitivity to a value `read` does not hold is to a fixed input and not checked;
 * 8. `observeRecovery`: over every draw that plants session values (`sessionTruth`), for each entry, at least 90 % of the
 *    planted θ_s lie within 2 spreads of their session's observation (normal: √variance; counts: the rate's Poisson
 *    spread √(exposure · θ) / exposure); a planted value with no observation counts as missed.
 */
export function checkEstimator<S>(e: Estimator<S>, opts: EstimatorCheck<S>): void {
  const fail: (property: CheckProperty, detail: string) => never = (property, detail) => {
    throw new EstimatorCheckError(e.id, property, detail);
  };
  const { draws = 200, runs = 100, seed = 1 } = opts;
  const equal = opts.equal ?? ((a: S, b: S) => closeTo(a, b));
  const ctx: EstimatorCtx = opts.ctx ?? { config: {}, hyper: LEARN_HYPER_DEFAULTS };

  checkParents(e as Estimator<unknown>, opts as EstimatorCheck<unknown>, fail);

  const holds = <T extends [unknown, ...unknown[]]>(property: CheckProperty, p: fc.IProperty<T>): void => {
    const r = fc.check(p, { numRuns: runs, seed });
    if (r.failed) fail(property, `counterexample ${fc.stringify(r.counterexample)}${r.errorInstance instanceof Error ? ` (${r.errorInstance.message})` : ''}`);
  };
  holds('associative', fc.property(opts.gen, opts.gen, opts.gen, (a, b, c) => equal(e.combine(e.combine(a, b), c), e.combine(a, e.combine(b, c)))));
  holds('empty', fc.property(opts.gen, (a) => equal(e.combine(e.empty, a), a) && equal(e.combine(a, e.empty), a)));
  holds('subtract', fc.property(opts.gen, opts.gen, (a, b) => equal(e.subtract(e.combine(a, b), b), a)));

  const simulated = Array.from({ length: Math.max(1, draws) }, (_, i) => opts.simulate(createRng(seed * 7919 + i)));
  const measured = simulated.map((sim) => sim.sessions.map((slice) => e.measure(slice, ctx)));
  const folded = measured.map((ms) => ms.reduce((acc, m) => e.combine(acc, m), e.empty));
  const valuesOf = (i: number): ProfileValues => simulated[i]!.values ?? opts.values;
  // R85: every estimate's prior holds the file values as the profiles' declared defaults
  const fileDefaults = fileDefaultsOf(opts.fileValues, opts.entries);
  const priorOf = (values: Readonly<ProfileValues>): ReadValue => lookupIn(fileDefaults, values);

  measured.slice(0, 10).forEach((ms, i) => {
    const right = ms.reduceRight((acc, m) => e.combine(m, acc), e.empty);
    if (!equal(folded[i]!, right) || !equal(folded[i]!, tree(e, ms))) fail('fold', `draw ${i}: folding its ${ms.length} sessions one by one differs from combining them`);
  });

  const estimates = folded.map((s, i) => {
    const read = lookupIn(valuesOf(i));
    return e.estimate(s, priorOf(valuesOf(i)), read, ctx);
  });
  measured.forEach((ms, i) => {
    const read = lookupIn(valuesOf(i));
    if (ms.length > 0) {
      const broken = zeroPointBroken(opts.zeroPoints, e.entries, e.estimate(e.combine(e.empty, ms[0]!), priorOf(valuesOf(i)), read, ctx));
      if (broken !== undefined) fail('zeroPoint', `draw ${i}, after one session: ${broken}`);
    }
    const broken = zeroPointBroken(opts.zeroPoints, e.entries, estimates[i]!);
    if (broken !== undefined) fail('zeroPoint', `draw ${i}, after ${ms.length} sessions: ${broken}`);
  });

  const parentCtx: ParentContext = {
    zeroPoints: opts.zeroPoints,
    entries: opts.entries,
    ...(opts.rating !== undefined && { rating: opts.rating }),
    fileValue: (profile, key) => opts.fileValues?.[profile]?.[key],
  };
  for (const key of e.entries) {
    for (const [kind, ref] of Object.entries(e.parents[key] ?? {}) as [ProfileKind, ParentRef][]) {
      const population = POPULATION_OF[kind] !== undefined;
      for (const profile of opts.newProfiles?.[kind] ?? NEW_PROFILES[kind]) {
        const values = withoutOwn(valuesOf(0), profile, e.entries, opts.entries);
        const read = lookupIn(values);
        const stat = population ? opts.noData(profile) : e.combine(folded[0]!, opts.noData(profile));
        const out = e.estimate(stat, priorOf(values), read, ctx);
        const v = out[profile]?.[key];
        if (opts.notLearned?.[kind] === true) {
          if (v !== undefined) fail('noDataParent', `${profile} (${kind}): ${key} is never learned for this kind, yet the estimate holds it`);
          continue;
        }
        if (v === undefined) fail('noDataParent', `${profile} (${kind}) without data: the estimate holds no ${key}`);
        const expected = parentExpectation(ref, { profile, key, kind }, lookupIn(out, values), parentCtx);
        if (typeof expected === 'string') fail('noDataParent', `${profile} (${kind}), ${key}: ${expected}`);
        const diff = differs(v, expected);
        if (diff !== undefined) fail('noDataParent', `${profile} (${kind}) without data, ${key} from ${JSON.stringify(ref)}: ${diff}`);
        if (population) continue;
        const above = profileAbove(profile);
        for (const suffix of ['tauRound', 'tauSession'] as const) {
          const tauKey = `${key}.${suffix}`;
          const own = numberOf(out[profile]?.[tauKey]);
          if (own === undefined || above === null) continue;
          const pop = numberOf(lookupIn(out, values)(above, tauKey));
          if (pop === undefined || !near(own, pop)) fail('noDataTaus', `${profile} (${kind}) without data: ${tauKey} ${own}, its population ${above}'s ${pop ?? 'none'}`);
        }
        const without = e.estimate(folded[0]!, priorOf(values), read, ctx);
        for (const [other, byKey] of Object.entries(without)) {
          if (other === profile) continue;
          for (const [k, before] of Object.entries(byKey)) {
            if (!closeTo(out[other]?.[k], before)) fail('othersUnchanged', `adding ${profile} without data moved ${other}'s ${k}`);
          }
        }
      }
    }
  }

  const tally = new Map<EntryKey, { hit: number; n: number }>();
  simulated.forEach((sim, i) => {
    for (const [profile, byKey] of Object.entries(sim.truth)) {
      for (const [key, truth] of Object.entries(byKey)) {
        const t = tally.get(key) ?? { hit: 0, n: 0 };
        const v = estimates[i]![profile]?.[key];
        const value = numberOf(v);
        t.n += 1;
        if (v !== undefined && value !== undefined && Math.abs(value - truth) <= 2 * v.total) t.hit += 1;
        tally.set(key, t);
      }
    }
  });
  for (const [key, { hit, n }] of tally) if (hit < 0.9 * n) fail('recovery', `${key}: ${hit} of ${n} truths within 2 total spreads`);

  measured.slice(0, 10).forEach((ms, i) => {
    const values = valuesOf(i);
    ms.forEach((s, j) => {
      const broken = sensitivityBroken(e, s, values, ctx, opts.entries);
      if (broken !== undefined) fail('observeSensitivities', `draw ${i}, session ${j}: ${broken}`);
    });
  });

  const observed = new Map<EntryKey, { hit: number; n: number }>();
  simulated.forEach((sim, i) => {
    if (sim.sessionTruth === undefined) return;
    const read = lookupIn(valuesOf(i));
    measured[i]!.forEach((s, j) => {
      const planted = sim.sessionTruth?.[j];
      if (planted === undefined) return;
      const obs = e.observe(s, read, ctx).values;
      for (const [ref, truth] of Object.entries(planted) as [ValueRef, number][]) {
        const key = keyOfRef(ref);
        const t = observed.get(key) ?? { hit: 0, n: 0 };
        t.n += 1;
        const o = Object.hasOwn(obs, ref) ? obs[ref] : undefined;
        if (o !== undefined && within2(o, truth)) t.hit += 1;
        observed.set(key, t);
      }
    });
  });
  for (const [key, { hit, n }] of observed) if (hit < 0.9 * n) fail('observeRecovery', `${key}: ${hit} of ${n} planted session values within 2 spreads of their observation`);
}

/** The entry of a value reference (`<profile>|<key>`; a profile id holds no `|`). */
const keyOfRef = (ref: ValueRef): EntryKey => ref.slice(ref.indexOf('|') + 1);

/** Whether a session's observation lies within 2 spreads of the planted θ_s (a count's: of its rate). */
const within2 = (o: Observation, truth: number): boolean => {
  if (o.kind === 'normal') return Math.abs(o.value - truth) <= 2 * Math.sqrt(o.variance);
  if (o.kind === 'categorical') throw new Error('within2: a categorical observation has no one value (R87; FIXRUN5)');
  if (!(o.exposure > 0)) return false;
  return Math.abs(o.events / o.exposure - truth) <= (2 * Math.sqrt(o.exposure * Math.max(truth, 0))) / o.exposure;
};

/** Each observed value of `observe(s, read)` (its ref) with its sensitivities (normal values and block values; counts carry no value). */
const observedValues = (out: ReturnType<Estimator<unknown>['observe']>): { at: string; ref: ValueRef; value: number; sensitivities: Readonly<Record<ValueRef, number>> }[] => [
  ...(Object.entries(out.values) as [ValueRef, Observation][]).flatMap(([ref, o]) => (o.kind === 'normal' ? [{ at: ref, ref, value: o.value, sensitivities: o.sensitivities }] : [])),
  ...out.blocks.flatMap((b, k) => b.refs.map((ref, m) => ({ at: `block ${k} ${ref}`, ref, value: b.values[m] ?? Number.NaN, sensitivities: b.sensitivities[ref] ?? {} }))),
];

/** A key's declaration among `entries` (a `#<setting>` key: its pooled key's); none: undefined. */
const declarationIn = (entries: readonly EntryDeclaration[], key: EntryKey): EntryDeclaration | undefined => entries.find((x) => x.key === key) ?? entries.find((x) => x.key === key.split('#')[0]);

/** A read key's declared range among `entries` (a `#<setting>` key: its pooled key's); none: unbounded. */
const rangeIn = (entries: readonly EntryDeclaration[], key: EntryKey): readonly [number, number] => declarationIn(entries, key)?.range ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];

/**
 * The scale an observed value's secant is taken on (R96, by R93's rule over its entry's declaration among `entries`): a
 * share (unit `share`) with v̂ in (0, 1) on the logit, a positive quantity (its range within [0, ∞)) with v̂ > 0 on the
 * log, every other (or an undeclared key) linear.
 */
const resultScaleOf = (entries: readonly EntryDeclaration[], key: EntryKey, vHat: number): 'log' | 'logit' | 'linear' => {
  const d = declarationIn(entries, key);
  if (d === undefined) return 'linear';
  if (d.unit === 'share') return vHat > 0 && vHat < 1 ? 'logit' : 'linear';
  return d.range[0] >= 0 && vHat > 0 ? 'log' : 'linear';
};

/**
 * The §8.1 secant's rise from `down` to `up` on the result's scale (R96): a log-scale value's `v̂ · (ln up − ln down)`, a
 * share's `v̂ (1 − v̂) · (logit up − logit down)`, every other `up − down` (a shifted value outside the scale's domain
 * gives a non-finite rise: C3, a bug the check reports).
 */
const riseOn = (scale: 'log' | 'logit' | 'linear', down: number, up: number, vHat: number): number => {
  if (scale === 'log') return vHat * (Math.log(up) - Math.log(down));
  if (scale === 'logit') return vHat * (1 - vHat) * (Math.log(up / (1 - up)) - Math.log(down / (1 - down)));
  return up - down;
};

/**
 * The §8.1 secant's two points of a read `x` (own spread `own`) within `range`, as shifts, as analysis's one helper
 * (`shared/refine/secant.ts` `secantPoints`) gives them; restated here since the engine imports no analysis (C1).
 */
const secantPointsOf = (x: number, own: number, [lo, hi]: readonly [number, number]): [number, number] => {
  const small = 1e-4 * Math.max(1, Math.abs(x));
  const step = own > 0 ? own : small;
  const down = x - step >= lo;
  const up = x + step <= hi;
  if (down && up) return [-step, step];
  if (up) return [0, step];
  if (down) return [-step, 0];
  const points: [number, number] = hi - x >= x - lo ? [0, hi - x] : [lo - x, 0];
  return points[1] > points[0] ? points : [-small, small];
};

/**
 * The first sensitivity of `observe(s, ·)` that differs from the §8.1 secant of its value, if any: on the value's scale
 * (R96; `resultScaleOf`), a log-scale value's on the log, a share's on the logit, every other in its unit.
 */
const sensitivityBroken = <S>(e: Estimator<S>, s: S, values: Readonly<ProfileValues>, ctx: EstimatorCtx, entries: readonly EntryDeclaration[]): string | undefined => {
  const base = observedValues(e.observe(s, lookupIn(values), ctx) as ReturnType<Estimator<unknown>['observe']>);
  for (const o of base) {
    const scale = resultScaleOf(entries, keyOfRef(o.ref), o.value);
    for (const [ref, sens] of Object.entries(o.sensitivities) as [ValueRef, number][]) {
      const profile = ref.slice(0, ref.indexOf('|'));
      const key = keyOfRef(ref);
      const at = values[profile]?.[key];
      const x = numberOf(at);
      if (at === undefined || x === undefined) continue;
      const [from, to] = secantPointsOf(x, at.own, rangeIn(entries, key));
      const shifted = (by: number): number | undefined => {
        const moved = { ...values, [profile]: { ...values[profile], [key]: { ...at, value: { known: true, value: x + by, at: 0 } } } } as ProfileValues;
        return observedValues(e.observe(s, lookupIn(moved), ctx) as ReturnType<Estimator<unknown>['observe']>).find((p) => p.at === o.at)?.value;
      };
      const up = shifted(to);
      const down = shifted(from);
      if (up === undefined || down === undefined) return `${o.at} disappears when ${ref} moves`;
      const numeric = riseOn(scale, down, up, o.value) / (to - from);
      if (!(Math.abs(numeric - sens) <= 1e-6 * Math.max(1, Math.abs(sens)))) return `${o.at}: sensitivity to ${ref} ${sens}, secant ${numeric}${scale === 'linear' ? '' : ` (on the ${scale}, R96)`}`;
    }
  }
  return undefined;
};

/** The property `check` breaks, or `undefined` when it passes; any other throw propagates. */
export const brokenProperty = (check: () => void): CheckProperty | undefined => {
  try {
    check();
    return undefined;
  } catch (error) {
    if (error instanceof EstimatorCheckError) return error.property;
    throw error;
  }
};

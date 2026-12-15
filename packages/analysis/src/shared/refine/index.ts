// Refinement through the levels (race model Plan 2 Task M8; math §3, §3.2, §10, §12; design §8, §10; R24a, R30, R35,
// R40, R43–R47, R49, R57, R61, R68, R72, R78; contract C31, C39, C41, C43, C62, C62a, C62c): "a value in a session"
// (`sessionValue`, `rateSessionValue`, on the level's scale `levelScale`), the whole term's start spread (`termMembers`,
// `termVariance`), the sessions refinement reads (`basisRoleFrames`, `liveSlice`, `basisSlices`) and the round and
// refined calculators. Only kind-1 values of the profiles the roles name that are not deferred move; every other value
// passes through from the run snapshot unchanged. Each calculator computes over an `AsOfView` (simulator switch Task Q,
// user B1 a, review N4): the projection and situation as of a frame, the session's settings from `fixed`; the live
// calculator is that computation as of the current frame (`asOfNow`), its form registered for `as-of.ts` (`asOfFormOf`).
import {
  carDriverSpans,
  isDeferred,
  isPerRaceLength,
  isRefined,
  known,
  LEARN_HYPER_DEFAULTS,
  profileAbove,
  profileKindOf,
  tausAt,
  weekendPhaseSpans,
  type Association,
  type CarKey,
  type ChainedValue,
  type EntryDeclaration,
  type EntryKey,
  type Known,
  type LevelDraw,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionKind,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import {
  asOfNow,
  roleFramesOf,
  type AsOfView,
  type CalculatorId,
  type ChangeTag,
  type ChangeTrigger,
  type DeepReadonly,
  type Dependency,
  type EngineView,
  type Estimator,
  type EstimatorCtx,
  type EstimatorId,
  type FrameRange,
  type Observation,
  type ProfileValues,
  type QuickCalculator,
  type ReadValue,
  type SessionSlice,
  type StoredSession,
} from '@pitwall/engine/readers';
import { ALL_ENTRIES, entryOf } from '../entries/index.ts';
import type { RefinedValues } from '../entries/refined.ts';
import { chainIndex, chainSpreads, diagonalVariance, type ChainIndex, type ChainPart, type ChainSpread } from '../estimation/chain.ts';
import { chainCovariance, rateLevel, tUpdate } from '../estimation/index.ts';
import { progressLapsAt, type LapState } from '../lap-formula/index.ts';
import { roundIdOf } from '../slices/rounds.ts';
import { rangeOf, secantPoints } from './secant.ts';
import { sliceOf } from '../slices/slice.ts';
import { emptiesRow, jointCache, jointOddsIn, observationId, type CategoricalSession, type JointCache, type JointFigures, type JointLevel, type Shift } from './categorical.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Types

/**
 * The level's scale (P0's `levelUnit`; math §0, §2.2; review F2): the learned value, `termVar` and every observation go
 * onto it, are updated there and come back in the entry's unit. 'pctLap': x / T, variance / T² (`session-levels.base` in
 * ms, its τs in % of lap); 'log': ln x, variance / x² (wear, fuel, rates); 'entry': as is.
 */
export type LevelScale = { unit: 'entry' } | { unit: 'pctLap'; baseMs: number } | { unit: 'log' };

/** One observation of a level in a session (its session name `${sessionUid}@${weekendId}`, as `LevelDraw.observations[].session` holds it). */
export type RoundObservation = { session: string; obs: Observation };

/** The round part's output (`round:<id>`). */
export type RoundOutput = {
  /** The round level given the basis. */
  round: ProfileValues;
  /** θ_b per basis session: leave-b-out, then y_b. */
  bySession: Record<string, ProfileValues>;
  observations: Record<ValueRef, RoundObservation[]>;
};

/** The refined part's output (`refined:<id>`). */
export type LiveOutput = {
  /** θ_live: own conditional on the reads, total = chainCovariance's diagonal. */
  live: ProfileValues;
  /** The next session's value (math §3): `sessionValue(…, 'new')` with this session as one more round observation, built with session kind race. */
  next: ProfileValues;
  /** What C7 draws in a live race. */
  levels: LevelDraw[];
  /** The same with target 'new': what the planning pass hands C7. */
  nextLevels: LevelDraw[];
};

/** A driver role's slot as `termMembers` reads it: the car driven now, the driver, the role; the track and the fitted compound's tyre (absent: their population profile). */
export type TermSlot = { car: ProfileId | null; driver: ProfileId | null; role: 'ai' | 'human'; track?: ProfileId; tyre?: ProfileId };

/** The session `termMembers` linearises at. */
export type TermSession = { kind: SessionKind; difficulty: number | null; raceLength: RaceLength | 'unknown' };

type Levels = { tauRound: number; tauSession: number; nu: number; scale: LevelScale };
type Member = { ref: ValueRef; coef: number };
type Values = DeepReadonly<ProfileValues>;

// ---------------------------------------------------------------------------------------------------------------------
// Small helpers

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => {
  const at = ref.indexOf('|');
  return [ref.slice(0, at), ref.slice(at + 1)];
};

/** The generated spreads' suffixes (a τ, a between spread, a race-length spread). */
const GENERATED = /\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/;

/** A held key without its `#<rl>`. */
const withoutSetting = (key: EntryKey): EntryKey => {
  const hash = key.indexOf('#');
  return hash < 0 ? key : key.slice(0, hash);
};

/**
 * The entry a held key belongs to: its key without `#<rl>` and without a generated spread's suffix. A generated spread
 * is declared with its entry's estimator; a key the catalogue declares by name (`session-levels.base.tauSession`, its
 * `.tauBetween`: another estimator's) is its own root, never a generated τ of the entry it extends (E5 round 2 Req 4).
 */
const rootOf = (key: EntryKey): EntryKey => {
  let root = ROOTS.get(key);
  if (root === undefined) ROOTS.set(key, (root = rootFrom(key)));
  return root;
};

/** Each key's root, found once (`rootOf`; the catalogue is fixed). */
const ROOTS = new Map<EntryKey, EntryKey>();

const rootFrom = (key: EntryKey): EntryKey => {
  let k = key;
  while (GENERATED.test(k)) {
    const base = k.replace(GENERATED, '');
    const own = entryOf(withoutSetting(k));
    const of = entryOf(withoutSetting(base));
    if (own !== undefined && of !== undefined && own.estimator !== of.estimator) break;
    k = base;
  }
  return withoutSetting(k);
};

/** The key a session with setting `rl` reads of entry `e` (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const keyAt = (e: EntryDeclaration | undefined, key: EntryKey, rl: RaceLength | 'unknown'): EntryKey =>
  e !== undefined && rl !== 'unknown' && isPerRaceLength(e) && !key.includes('#') ? `${key}#${rl}` : key;

const POPULATION_KINDS: ReadonlySet<string> = new Set(['trackPopulation', 'carPopulation', 'tyrePopulation', 'aiPopulation', 'driverDefaults']);

const isPopulation = (profile: ProfileId): boolean => {
  try {
    return POPULATION_KINDS.has(profileKindOf(profile));
  } catch {
    return false;
  }
};

const own = <T extends object>(o: T | undefined, key: string): T[keyof T] | undefined => (o !== undefined && Object.hasOwn(o, key) ? (o as Record<string, T[keyof T]>)[key] : undefined);

/** The value `values` holds for `profile` and `key`, as is. */
const held = (values: Values, profile: ProfileId, key: EntryKey): ProfileValue | undefined => own(own(values, profile) as Record<EntryKey, ProfileValue> | undefined, key) as ProfileValue | undefined;

/** The Student-t's predictive variance factor ν / (ν − 2) (math §3.2); 1 for ν ≤ 2 or ν = ∞. */
const tFactor = (nu: number): number => (Number.isFinite(nu) && nu > 2 ? nu / (nu - 2) : 1);

/** A session's name in observations and level draws (supervisor ruling Q4). */
const sessionName = (ref: { sessionUid: string; weekendId: string }): string => `${ref.sessionUid}@${ref.weekendId}`;

/** A pinned session deviation for the count level's own-session step (its level fixed at 0: the widening carries it). */
const PINNED_SCALE = 1e-6;

const DIFFICULTY_CENTRE = 90;

// ---------------------------------------------------------------------------------------------------------------------
// The level's scale

/** The level's scale of an entry (P0's `levelUnit`); `baseMs` the track's T for a `pctLap` level. */
export function levelScale(e: EntryDeclaration, baseMs: number | null): LevelScale {
  if (e.levelUnit === 'pctLap' && e.unit !== 'pctLap') {
    if (baseMs === null) throw new Error(`levelScale: ${e.key} is a pctLap level and needs the track's T`);
    return { unit: 'pctLap', baseMs };
  }
  if (e.levelUnit === 'dimensionless') return { unit: 'log' };
  return { unit: 'entry' };
}

/** A value and its variance onto the scale. */
const onScale = (scale: LevelScale, x: number, variance: number): { x: number; variance: number } => {
  switch (scale.unit) {
    case 'entry':
      return { x, variance };
    case 'pctLap':
      return { x: x / scale.baseMs, variance: variance / (scale.baseMs * scale.baseMs) };
    case 'log':
      return { x: Math.log(x), variance: variance / (x * x) };
  }
};

/** A mean and sd on the scale back in the entry's unit. */
const offScale = (scale: LevelScale, m: number, sd: number): { value: number; sd: number } => {
  switch (scale.unit) {
    case 'entry':
      return { value: m, sd };
    case 'pctLap':
      return { value: m * scale.baseMs, sd: sd * scale.baseMs };
    case 'log': {
      const value = Math.exp(m);
      return { value, sd: sd * value };
    }
  }
};

/** The entry-unit length of one unit on the scale at the learned value `x` (exact for pctLap, linearised for log). */
const unitAt = (scale: LevelScale, x: number): number => (scale.unit === 'pctLap' ? scale.baseMs : scale.unit === 'log' ? x : 1);

// ---------------------------------------------------------------------------------------------------------------------
// A value in a session

const withValue = (learned: ProfileValue, value: number, sd: number): ProfileValue => ({
  ...learned,
  value: known(value, 0),
  total: sd,
  own: sd,
  spreadKind: 'predictive',
});

/** The round level's posterior on the scale: prior the learned value ± √(termVar + τ_W²), each round observation but `target`'s with its session level (t, τ_S). */
const roundOnScale = (x: number, termVar: number, levels: Levels, round: readonly RoundObservation[], target: string | 'new'): { mean: number; sd: number } | null => {
  const at = onScale(levels.scale, x, termVar);
  if (!Number.isFinite(at.x)) return null;
  const obs = round.flatMap((o) => {
    if (o.session === target || o.obs.kind !== 'normal' || (levels.scale.unit === 'log' && !(o.obs.value > 0))) return [];
    const y = onScale(levels.scale, o.obs.value, o.obs.variance);
    return [{ value: y.x, variance: y.variance }];
  });
  return tUpdate({ mean: at.x, sd: Math.sqrt(at.variance + levels.tauRound * levels.tauRound) }, obs, levels.tauSession, levels.nu);
};

/**
 * The one meaning of "a value in a session" (math §3.2, R35): a kind-1 term starts at its learned value with the
 * variance `termVariance` gives, widened by its round and session τ (Student-t, its recorded ν); the round level is
 * updated by every round observation except `target`'s (each with variance + τ_S², t weights by tUpdate); θ_target =
 * that, widened by τ_S (its predictive variance τ_S² · ν / (ν − 2)), updated by target's own observation ('new': none,
 * the next session's prediction). Everything runs on the level's scale.
 */
export function sessionValue(learned: ProfileValue, termVar: number, levels: Levels, round: readonly RoundObservation[], target: string | 'new'): ProfileValue {
  if (!learned.value.known) return learned;
  const r = roundOnScale(learned.value.value, termVar, levels, round, target);
  if (r === null) return learned;
  const widened = Math.sqrt(r.sd * r.sd + levels.tauSession * levels.tauSession * tFactor(levels.nu));
  const own = target === 'new' ? [] : round.filter((o) => o.session === target && o.obs.kind === 'normal' && (levels.scale.unit !== 'log' || o.obs.value > 0));
  const obs = own.map((o) => {
    const n = o.obs as Extract<Observation, { kind: 'normal' }>;
    const y = onScale(levels.scale, n.value, n.variance);
    return { value: y.x, variance: y.variance };
  });
  const t = tUpdate({ mean: r.mean, sd: widened }, obs, 0, levels.nu);
  const back = offScale(levels.scale, t.mean, t.sd);
  return withValue(learned, back.value, back.sd);
}

/** The count level's round posterior on the log-rate (R43). */
const rateRound = (x: number, termVar: number, levels: { tauRound: number; tauSession: number; nu: number }, round: readonly RoundObservation[], target: string | 'new') => {
  const sessions = round.flatMap((o) => (o.session !== target && o.obs.kind === 'counts' ? [{ events: o.obs.events, exposure: o.obs.exposure, weight: 1 }] : []));
  return rateLevel({ logMean: Math.log(x), logSd: Math.sqrt(termVar / (x * x) + levels.tauRound * levels.tauRound) }, { round: 0, session: levels.tauSession }, levels.nu, sessions);
};

/** `sessionValue` for a count entry (R43), through M2b's rateLevel (on the log-rate). */
export function rateSessionValue(
  learned: ProfileValue,
  termVar: number,
  levels: { tauRound: number; tauSession: number; nu: number },
  round: readonly RoundObservation[],
  target: string | 'new',
): ProfileValue {
  if (!learned.value.known || !(learned.value.value > 0)) return learned;
  const r = rateRound(learned.value.value, termVar, levels, round, target);
  const widened = { logMean: r.logMean, logSd: Math.sqrt(r.logSd * r.logSd + levels.tauSession * levels.tauSession * tFactor(levels.nu)) };
  const own = target === 'new' ? [] : round.flatMap((o) => (o.session === target && o.obs.kind === 'counts' ? [{ events: o.obs.events, exposure: o.obs.exposure, weight: 1 }] : []));
  const t = own.length === 0 ? widened : rateLevel(widened, { round: 0, session: PINNED_SCALE }, levels.nu, own);
  const value = Math.exp(t.logMean);
  return withValue(learned, value, t.logSd * value);
}

/**
 * The round level's own value given `round`'s observations (no session widening, no target of its own; R88's
 * `roundPush` reference when `round` holds the round's push sessions only, review 3 N2), in the entry's unit; a count
 * entry's on the log-rate (R43).
 */
export function roundLevelValue(learned: ProfileValue, termVar: number, levels: Levels, round: readonly RoundObservation[], rate: boolean): ProfileValue {
  if (!learned.value.known) return learned;
  const x = learned.value.value;
  if (rate || round.some((o) => o.obs.kind === 'counts')) {
    if (!(x > 0)) return learned;
    const r = rateRound(x, termVar, levels, round, 'new');
    const value = Math.exp(r.logMean);
    return withValue(learned, value, r.logSd * value);
  }
  const r = roundOnScale(x, termVar, levels, round, 'new');
  if (r === null) return learned;
  const back = offScale(levels.scale, r.mean, r.sd);
  return withValue(learned, back.value, back.sd);
}

// ---------------------------------------------------------------------------------------------------------------------
// The term's start spread (R45)

/** Per entries list, the kind-2 entries by the term they lie in (`in`; a `<compound>` placeholder kept as written). */
const membersIndex = new WeakMap<readonly EntryDeclaration[], { byIn: Map<EntryKey, EntryDeclaration[]>; byKey: Map<EntryKey, EntryDeclaration> }>();
const indexOf = (entries: readonly EntryDeclaration[]) => {
  let ix = membersIndex.get(entries);
  if (ix === undefined) {
    const byIn = new Map<EntryKey, EntryDeclaration[]>();
    const byKey = new Map<EntryKey, EntryDeclaration>();
    for (const e of entries) {
      byKey.set(e.key, e);
      // the pooled entries only: a member's per-setting copy is read through `keyAt` (R68)
      if (e.in !== undefined && !e.key.includes('#') && !GENERATED.test(e.key)) byIn.set(e.in, [...(byIn.get(e.in) ?? []), e]);
    }
    ix = { byIn, byKey };
    membersIndex.set(entries, ix);
  }
  return ix;
};

/** The compound a per-compound term names (`wear-factors.trackCorrection.16` → 16), for `in` placeholders. */
const COMPOUND_TERM = /\.(\d+)$/;

/** The profile a member entry belongs to for this slot; null where the slot names none (or the entry's frames are not this role's). */
const memberProfile = (e: EntryDeclaration, slot: TermSlot, compound: string | null): ProfileId | null => {
  if (e.frames === 'ai' && slot.role !== 'ai') return null;
  if (e.frames === 'human' && slot.role !== 'human') return null;
  if (e.scope === 'population') {
    const holders = e.holders ?? (e.holder === undefined ? [] : [e.holder]);
    if (e.type === 'driver') return holders.find((h) => (slot.role === 'human' ? h === 'driver:defaults' : h === 'driver:ai-population')) ?? e.holder ?? null;
    return e.holder ?? null;
  }
  switch (e.type) {
    case 'track':
      return slot.track ?? 'track:population';
    case 'car':
      return slot.car;
    case 'tyre':
      return slot.tyre ?? (compound === null ? 'tyre:population' : `tyre:${compound}`);
    case 'driver':
      return slot.driver;
  }
};

/** A member's coefficient in ms per member unit from L1's lap formula linearised at `state` (T = `baseMs`); 1 for an entry outside the lap formula. */
const coefOf = (e: EntryDeclaration, slot: TermSlot, session: TermSession, state: LapState, baseMs: number): number => {
  if (e.teaches.length > 0 && e.teaches.every((k) => k === 'race') && session.kind !== 'race') return 0;   // race mode only in a race
  switch (e.unit) {
    case 'pctLap':
      return baseMs;
    case 'pctLapPerLap':
      return baseMs * state.progressLaps;
    case 'perPoint':
      return slot.role === 'ai' && session.difficulty !== null ? baseMs * (session.difficulty - DIFFICULTY_CENTRE) : 0;
    case 'msPerKg':
      return state.fuelKg;
    default:
      return 1;
  }
};

/**
 * R45: the whole term's members: the kind-1 value and every kind-2 value with `in: term`, for this car and session (the
 * car driven now, race mode only in a race, the difficulty term on AI frames at this lobby; no rating term, R60),
 * coefficients in ms per member unit from L1's lap formula linearised at `state` (T `baseMs`; so γ's is the lap's fuel
 * load), and with coefficient 0 the whole read closure of their estimators, transitively. Values at the session's
 * setting (`<key>#<rl>`, review L7). The AI difficulty coefficient is `driver-pace.difficultySlope`'s alone: the
 * population's δ_diff (its parent) enters only through the slope's chain (coefficient 0), so it is never counted twice.
 */
export function termMembers(
  entries: readonly EntryDeclaration[],
  estimators: readonly Estimator<unknown>[],
  term: EntryKey,
  slot: TermSlot,
  session: TermSession,
  state: LapState,
  baseMs = 1,
): Member[] {
  const { byIn, byKey } = indexOf(entries);
  const termEntry = byKey.get(term);
  if (termEntry === undefined) throw new Error(`termMembers: no entry ${term}`);
  const compound = COMPOUND_TERM.exec(term)?.[1] ?? null;
  const placeholder = compound === null ? undefined : term.replace(COMPOUND_TERM, '.<compound>');
  const inside = [...(byIn.get(term) ?? []), ...(placeholder === undefined ? [] : (byIn.get(placeholder) ?? []))];
  const out = new Map<ValueRef, number>();
  const add = (e: EntryDeclaration, coef: number): void => {
    const profile = memberProfile(e, slot, compound);
    if (profile === null) return;
    const ref = refOf(profile, keyAt(e, e.key, session.raceLength));
    if (!out.has(ref)) out.set(ref, coef);
  };
  const termProfile = memberProfile(termEntry, { ...slot, role: slot.role }, compound);
  if (termProfile !== null) out.set(refOf(termProfile, keyAt(termEntry, term, session.raceLength)), coefOf(termEntry, slot, session, state, baseMs));
  for (const e of inside) {
    if (e.key === 'session-levels.difficultySlope') continue;   // δ_diff: through driver-pace.difficultySlope's chain only
    const coef = coefOf(e, slot, session, state, baseMs);
    if (coef !== 0) add(e, coef);
  }
  // the whole read closure of the members' estimators, transitively (review C8, F7)
  const byId = new Map(estimators.map((x) => [x.id, x]));
  const seen = new Set<EstimatorId>();
  const visit = (id: EstimatorId): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const est = byId.get(id);
    if (est === undefined) return;
    for (const read of est.reads) {
      const r = byId.get(read);
      if (r === undefined) continue;
      for (const key of r.entries) {
        const e = byKey.get(key);
        if (e !== undefined) add(e, 0);
      }
      visit(read);
    }
  };
  for (const e of [termEntry, ...inside]) visit(e.estimator);
  return [...out].map(([ref, coef]) => ({ ref, coef }));
}

/** A value as the chain covariance reads it; undefined where `values` holds no known value. */
const chainedValue = (values: ReadValue, ref: ValueRef): ChainedValue | undefined => {
  const [profile, key] = splitRef(ref);
  const v = values(profile, key);
  if (v === undefined || !v.value.known) return undefined;
  return { ref, value: v.value.value, own: v.own, df: v.df, sensitivities: v.sensitivities, ...(v.block !== undefined && { block: v.block }) };
};

/** The chained values of `refs` and of every value their sensitivities reach, transitively (known values only), each from `lookup`. */
const closureOf = (refs: Iterable<ValueRef>, lookup: (ref: ValueRef) => ChainedValue | undefined): ChainedValue[] => {
  const out = new Map<ValueRef, ChainedValue>();
  const queue = [...refs];
  while (queue.length > 0) {
    const ref = queue.pop() as ValueRef;
    if (out.has(ref)) continue;
    const c = lookup(ref);
    if (c === undefined) continue;
    out.set(ref, c);
    for (const s of Object.keys(c.sensitivities) as ValueRef[]) if (!out.has(s)) queue.push(s);
  }
  return [...out.values()];
};

/** The chained values of `refs` and of every value their sensitivities reach, transitively (known values only). */
const chainedClosure = (refs: Iterable<ValueRef>, values: ReadValue): ChainedValue[] => closureOf(refs, (ref) => chainedValue(values, ref));

/** The variance of Σ coef · value over the members, by chainCovariance over the values `values` gives (and every value they read). */
export function termVariance(members: readonly Member[], values: ReadValue, covs?: Map<string, TermCov>): number {
  // what the values alone give (the closure, the chain covariance over the used members), kept in `covs` by the members' refs
  const key = covs === undefined ? '' : members.map((m) => (m.coef === 0 ? `${m.ref}\t0` : m.ref)).join('\n');
  let tc = covs?.get(key);
  if (tc === undefined) {
    tc = termCovOf(members, values);
    covs?.set(key, tc);
  }
  const { present, ownOf, cov } = tc;
  const used = members.filter((m) => present.has(m.ref) && m.coef !== 0);
  if (used.length === 0) return 0;
  // independent values (no sensitivity, no block): the chain covariance is diag(own²)
  if (ownOf !== null) return used.reduce((s, m) => s + m.coef * m.coef * (ownOf.get(m.ref) as number) ** 2, 0);
  let v = 0;
  used.forEach((a, i) => used.forEach((b, j) => (v += a.coef * b.coef * (((cov as number[][])[i] as number[])[j] as number))));
  return Math.max(0, v);
}

/**
 * A term's chain covariance from the values alone: the known values its members' closure holds (`present`), and either
 * each one's own spread (`ownOf`, the values independent) or the chain covariance over the used members (present, at a
 * coefficient other than 0), in the members' order (`cov`).
 */
type TermCov = { present: ReadonlySet<ValueRef>; ownOf: ReadonlyMap<ValueRef, number> | null; cov: number[][] | null };

const termCovOf = (members: readonly Member[], values: ReadValue): TermCov => {
  const chained = chainedClosure(
    members.map((m) => m.ref),
    values,
  );
  const present = new Set(chained.map((c) => c.ref));
  const used = members.filter((m) => present.has(m.ref) && m.coef !== 0);
  if (used.length === 0) return { present, ownOf: null, cov: null };
  if (chained.every((c) => c.block === undefined && Object.keys(c.sensitivities).length === 0)) return { present, ownOf: new Map(chained.map((c) => [c.ref, c.own])), cov: null };
  return { present, ownOf: null, cov: chainCovariance(chained, [], used.map((m) => m.ref)) };
};

// ---------------------------------------------------------------------------------------------------------------------
// The sessions refinement reads

/** R47: the frames of basis session `b` that count for a driver role whose profile is now `profile`: the seat's role frames where b's recorded final association names `profile`. */
export function basisRoleFrames(b: DeepReadonly<StoredSession>, seat: CarKey, role: 'ai' | 'human', profile: ProfileId): FrameRange[] {
  const car = b.cars.find((c) => c.carKey.teamId === seat.teamId && c.carKey.raceNumber === seat.raceNumber);
  if (car === undefined) return [];
  const named = role === 'ai' ? b.association.aiDriver[car.carId] : b.association.humanDriver[car.carId];
  if (named !== profile) return [];
  return roleFramesOf({ history: b.projection as never }, car.carId)[role];
}

const sessionKindOf = (kind: string | undefined): SessionKind | 'none' => (kind === 'practice' || kind === 'qualifying' || kind === 'race' ? kind : 'none');

/** This session's race-length setting (R68, R72): the session's (`fixed`); a practice or qualifying reads pooled ('unknown'). */
const raceLengthOf = (view: AsOfView): RaceLength | 'unknown' => view.fixed.raceLength;

const associationOf = (view: Pick<AsOfView, 'profiles'>): Association => {
  if (!view.profiles.known) throw new Error('refine: no profiles in the view');
  return view.profiles.value.association as Association;
};

/** This session's ref (`fixed.session`, P1): its uid and weekend id `String(session.link.weekend)`. */
const liveRef = (view: AsOfView): SessionRef => view.fixed.session;

/**
 * The round of this session and its basis sessions (C62 "Rounds"): the round its basis defines, its id by the stored
 * rounds' rule (`roundIdOf`) over this session and every basis session; never a weekend id.
 */
const liveRoundOf = (view: AsOfView): string =>
  roundIdOf([liveRef(view), ...(view.basis?.sessions ?? []).map((b) => ({ sessionUid: b.sessionUid, weekendId: b.weekendId }))]);

/**
 * This session as a slice as of the view's frame (review H8, I14; simulator switch Task Q): weekend id
 * `String(session.link.weekend)`, no game version, no start time (C2); its projection the view's (cut at its frame); its
 * settings the session's (`fixed`); its role frames from the closed and open car-driver spans; its round its basis's.
 * Throws without our car (a live or stored session always has it).
 */
export function liveSliceAsOf(view: AsOfView): DeepReadonly<SessionSlice> {
  const { fixed } = view;
  if (!fixed.playerCar.known) throw new Error('refine: no player car in the view');
  const association = associationOf(view);
  const roleFrames = association.car.map((_, slot) => ({ car: slot as never, ...roleFramesOf(view, slot as never) }));
  return {
    ref: liveRef(view),
    round: liveRoundOf(view),
    feedCar: fixed.playerCar.value,
    kind: sessionKindOf(view.situation.weekendPhase.kind),
    startedAt: '',
    projection: view.history,
    settings: {
      aiDifficulty: fixed.aiDifficulty,
      equalCars: fixed.equalCars,
      totalLaps: fixed.totalLaps,
      raceLength: raceLengthOf(view),
    },
    track: view.track,
    association,
    gameVersion: null,
    roleFrames,
  } as DeepReadonly<SessionSlice>;
}

/** This session as a slice now: `liveSliceAsOf` as of the current frame (`asOfNow`). */
export const liveSlice = (view: EngineView): DeepReadonly<SessionSlice> => liveSliceAsOf(asOfNow(view));

/** The basis's sessions as slices, oldest first: each with its recorded association, settings and start time, this run's race-length setting (R72) and this session's round. */
export const basisSlices = (view: EngineView): DeepReadonly<SessionSlice>[] => basisSlicesAsOf(asOfNow(view));

/** `basisSlices` of an as-of view (the basis is the run's, whatever the frame). */
export function basisSlicesAsOf(view: AsOfView): DeepReadonly<SessionSlice>[] {
  const rl = raceLengthOf(view);
  const sessions = view.basis?.sessions ?? [];
  const round = sessions.length === 0 ? '' : liveRoundOf(view);
  return sessions.map((b) =>
    sliceOf({
      ref: { sessionUid: b.sessionUid, weekendId: b.weekendId },
      round,
      feedCar: b.playerCar,
      kind: sessionKindOf(b.projection.spans[weekendPhaseSpans.machine]?.[0]?.kind),
      startedAt: b.startedAt,
      projection: b.projection as never,
      settings: { ...(b.settings as SessionSlice['settings']), raceLength: rl },
      track: view.track as SessionSlice['track'],
      association: b.association as Association,
      gameVersion: null,
    }) as DeepReadonly<SessionSlice>,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// The calculators

/** 'round:<id>'. */
export const roundId = (e: EstimatorId): CalculatorId => `round:${e}`;

/** 'refined:<id>'. */
export const refinedId = (e: EstimatorId): CalculatorId => `refined:${e}`;

/** What one pass knows of the run: the values, the setting, the association, T and the context. */
type Run = {
  values: Values;
  rl: RaceLength | 'unknown';
  association: Association;
  baseMs: number | null;
  ctx: EstimatorCtx;
  kind: SessionKind | 'none';
  /** The session's AI difficulty; null where the view holds none (its term's coefficient is then 0). */
  difficulty: number | null;
  progressLaps: () => number;
  /** The progress if the pass read it (`progressLaps`), else undefined: a pass that did not read it does not depend on it. */
  progressRead: () => number | undefined;
  fuelKg: (driver: ProfileId | null) => number;
};

/** What one pass knows of the run as of the view's frame: the session's settings from `fixed`, the progress as of `at` (R48). */
const runOf = (view: AsOfView, withLaps: boolean): Run => {
  const profiles = view.profiles as Extract<AsOfView['profiles'], { known: true }>;
  const values = profiles.value.values as Values;
  const association = profiles.value.association as Association;
  const t = held(values, association.track, 'session-levels.base');
  const baseMs = t !== undefined && t.value.known ? t.value.value : null;
  const rl = raceLengthOf(view);
  const kind = sessionKindOf(view.situation.weekendPhase.kind);
  const { aiDifficulty, totalLaps } = view.fixed;
  // session progress (R48) once per pass, read only by the terms whose coefficients need it
  let progress: number | undefined;
  const progressLaps = (): number => (progress ??= withLaps ? progressLapsAt(view.history.laps, view.at) : 0);
  const learnedAt = (profile: ProfileId | null, key: EntryKey): number | null => {
    if (profile === null) return null;
    const v = held(values, profile, keyAt(entryOf(key), key, rl));
    return v !== undefined && v.value.known ? v.value.value : null;
  };
  return {
    values,
    rl,
    association,
    baseMs,
    ctx: { config: view.config, hyper: LEARN_HYPER_DEFAULTS },
    kind,
    difficulty: aiDifficulty.known ? aiDifficulty.value : null,
    progressLaps,
    progressRead: () => progress,
    // γ's coefficient: the lap's fuel load, the laps left × fuel.base × fuel.burnFactor; none outside a race or without
    // the race's laps (unknown there)
    fuelKg: (driver) => {
      if (kind !== 'race' || !totalLaps.known) return 0;
      const base = learnedAt(association.track, 'fuel.base');
      if (base === null) return 0;
      return Math.max(0, totalLaps.value - progressLaps()) * base * (learnedAt(driver, 'fuel.burnFactor') ?? 1);
    },
  };
};

/** The learned value a session reads (R68: at its setting), from the snapshot; undefined where the view holds none (C39, R49). */
const learnedRead =
  (run: Run): ReadValue =>
  (profile, key) =>
    held(run.values, profile, keyAt(entryOf(key), key, run.rl));

/** A read that gives the upstream levels' session values where `levelValues` holds them (R40), else the learned value. */
const readWith = (run: Run, levelValues: readonly Values[]): ReadValue => {
  const learned = learnedRead(run);
  return (profile, key) => {
    const k = keyAt(entryOf(key), key, run.rl);
    for (const lv of levelValues) {
      const v = held(lv, profile, k);
      if (v !== undefined) return v;
    }
    return learned(profile, key);
  };
};

/**
 * Whether the estimator reads its levelReads at its round's push sessions (R88, run5 revision §1: race mode alone declares
 * `levelsAt: 'roundPush'`): its observation reads their round output. Every other estimator reads each session's own
 * session values (a race's included), whatever its entries teach.
 */
const readsRoundPush = (e: Estimator<unknown>): boolean => e.levelsAt === 'roundPush';

/** One moving value: its ref, profile, held key, entry, learned value and levels. */
type Moving = { ref: ValueRef; profile: ProfileId; key: EntryKey; entry: EntryDeclaration; learned: ProfileValue; levels: Levels; rate: boolean };

/** The ν recorded with a τ (R25a; ruling Q3): its source's, else the pipeline's default for a declared τ. */
const nuOf = (v: ProfileValue | undefined): number => (v !== undefined && v.source.kind === 'learned' ? v.source.hyper.nu : LEARN_HYPER_DEFAULTS.nu);

/** The estimator's values a pass reads: per profile (populations included) the held keys of its entries, as the snapshot holds them. */
const ownValues = (e: Estimator<unknown>, values: Values): Record<ProfileId, Record<EntryKey, ProfileValue>> => {
  const byRoot = keysByRootOf(values);
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  // the profiles in the values' order, each one's keys in its own order (as a scan of every key finds them)
  const found = new Map<ProfileId, Set<EntryKey>>();
  for (const root of e.entries) {
    for (const [profile, key] of byRoot.get(root) ?? []) {
      let keys = found.get(profile);
      if (keys === undefined) found.set(profile, (keys = new Set()));
      keys.add(key);
    }
  }
  for (const [profile, byKey] of Object.entries(values)) {
    const keys = found.get(profile);
    if (keys === undefined) continue;
    const own: Record<EntryKey, ProfileValue> = {};
    for (const k of Object.keys(byKey)) if (keys.has(k)) own[k] = byKey[k] as ProfileValue;
    out[profile] = own;
  }
  return out;
};

/** Per snapshot's values, every held key by its root (`rootOf`), made once for every estimator that reads them. */
const KEYS_BY_ROOT = new WeakMap<Values, Map<EntryKey, [ProfileId, EntryKey][]>>();

const keysByRootOf = (values: Values): Map<EntryKey, [ProfileId, EntryKey][]> => {
  let byRoot = KEYS_BY_ROOT.get(values);
  if (byRoot === undefined) {
    byRoot = new Map();
    for (const [profile, byKey] of Object.entries(values)) {
      for (const k of Object.keys(byKey)) {
        const root = rootOf(k);
        let list = byRoot.get(root);
        if (list === undefined) byRoot.set(root, (list = []));
        list.push([profile, k]);
      }
    }
    KEYS_BY_ROOT.set(values, byRoot);
  }
  return byRoot;
};

/** What moves (R24a, R30, R57, R68): the kind-1, not deferred values at the session's setting of the profiles the roles name. */
const movingOf = (e: Estimator<unknown>, run: Run): Moving[] => {
  const out: Moving[] = [];
  const refined = e.entries.flatMap((root) => {
    const entry = entryOf(root);
    return entry !== undefined && isRefined(entry) ? [{ root, entry, key: keyAt(entry, root, run.rl) }] : [];
  });
  if (refined.length === 0) return out;
  for (const [profile, byKey] of Object.entries(run.values) as [ProfileId, Record<EntryKey, ProfileValue>][]) {
    if (!refined.some((r) => Object.hasOwn(byKey, r.key)) || isPopulation(profile)) continue;
    const population = (profileAbove(profile) === null ? undefined : (run.values[profileAbove(profile) as ProfileId] as Record<EntryKey, ProfileValue> | undefined)) ?? {};
    for (const { root, entry, key } of refined) {
      const learned = own(byKey, key);
      if (learned === undefined || isDeferred(entry, profile, key) || !learned.value.known) continue;
      const rl = isPerRaceLength(entry) ? run.rl : 'unknown';   // a kind-1 entry with no per-setting copies reads its pooled τs
      const taus = tausAt(byKey, root, rl, population);
      const tauKey = `${rl === 'unknown' ? root : `${root}#${rl}`}.tauSession`;
      const nu = nuOf(own(byKey, tauKey) ?? own(population, tauKey));
      const scale = levelScale(entry, entry.key === 'session-levels.base' ? learned.value.value : run.baseMs);
      out.push({ ref: refOf(profile, key), profile, key, entry, learned, levels: { tauRound: taus.round, tauSession: taus.session, nu, scale }, rate: entry.unit === 'perLap' });
    }
  }
  return out;
};

/** The slot a moving value's term is linearised for (R45). */
const slotOf = (m: Moving, run: Run): TermSlot => {
  const a = run.association;
  const base = { track: a.track };
  switch (m.entry.type) {
    case 'driver': {
      const ai = a.aiDriver.indexOf(m.profile);
      const human = a.humanDriver.indexOf(m.profile);
      const slot = ai >= 0 ? ai : human;
      return { ...base, car: slot >= 0 ? (a.car[slot] ?? null) : null, driver: m.profile, role: ai >= 0 || human < 0 ? 'ai' : 'human' };
    }
    case 'car':
      return { ...base, car: m.profile, driver: null, role: 'ai' };
    case 'tyre':
      return { ...base, car: null, driver: null, role: 'ai', tyre: m.profile };
    case 'track':
      return { ...base, car: null, driver: null, role: 'ai' };
  }
};

/** Whether a term's coefficients read the lap's state (a member per lap run or per kg of fuel). */
const termReadsState = (term: EntryKey): boolean => {
  const { byIn, byKey } = indexOf(ALL_ENTRIES);
  const placeholder = COMPOUND_TERM.test(term) ? term.replace(COMPOUND_TERM, '.<compound>') : undefined;
  const all = [byKey.get(term), ...(byIn.get(term) ?? []), ...(placeholder === undefined ? [] : (byIn.get(placeholder) ?? []))];
  return all.some((e) => e !== undefined && (e.unit === 'pctLapPerLap' || e.unit === 'msPerKg'));
};

/**
 * The term's members and its start variance in the term entry's unit (ruling Q2: own total² where the term's coefficient
 * is 0); `key` its memo key where it reads no lap state (the same every pass of the snapshot), else null.
 */
type Term = { members: Member[]; termVar: number; key: string | null };

/** A moving value's figures in one pass: its level draws (this session's, the next's), θ_live and the next session's value. */
type Figures = { draw: LevelDraw; nextDraw: LevelDraw; live: ProfileValue; next: ProfileValue };

/**
 * What a pass derives from the run snapshot alone (never from the projection, C31): per estimator, snapshot values,
 * association, race-length setting and AI difficulty, the moving values, the estimator's own values (`ownValues`) and
 * the terms that read no lap state, every value as the chain covariance reads it (shared by every moving value's
 * closure, M8c), and the figures of a moving value no observation reaches (`quiet`: its terms read no lap state and its
 * spread selects no upstream level, so they are the snapshot's alone, M8c). A pure memo: it holds for a pass whose view
 * holds the same profile entries (the same objects, as the run snapshot in force hands them every pass, C62a), the same
 * association (by content) and the same setting, so every pass answers what a fresh computation does. The newest few
 * per estimator are kept.
 */
type Memo = {
  values: Values;
  association: Association;
  rl: RaceLength | 'unknown';
  baseMs: number | null;
  moving: Moving[];
  base: Record<ProfileId, Record<EntryKey, ProfileValue>>;
  terms: Map<string, Term>;
  chained: Map<ValueRef, ChainedValue | null>;
  quiet: Map<string, Figures>;
  /** The snapshot values as `chainSpreads` reads them, with what they alone give (closures, `(I − S)⁻¹`; M8d). */
  chain: ChainIndex;
  /** Each term's chain covariance over its members (`termVariance`), by its members' refs (M8d). */
  termCovs: Map<string, TermCov>;
};
const MEMOS_KEPT = 4;
const memos = new WeakMap<Estimator<unknown>, Memo[]>();

/** The same profile entries: every profile's entries the same object. */
const sameValues = (a: Values, b: Values): boolean => {
  if (a === b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) if (!Object.hasOwn(b, k) || a[k] !== b[k]) return false;
  return true;
};

const sameList = (a: readonly (string | null)[], b: readonly (string | null)[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** The same association, by content. */
const sameAssociation = (a: Association, b: Association): boolean => {
  if (a === b) return true;
  if (a.track !== b.track || !sameList(a.car, b.car) || !sameList(a.aiDriver, b.aiDriver) || !sameList(a.humanDriver, b.humanDriver)) return false;
  const ta = Object.keys(a.tyre);
  const tb = Object.keys(b.tyre);
  return ta.length === tb.length && ta.every((k) => (a.tyre as Record<string, unknown>)[k] === (b.tyre as Record<string, unknown>)[k]);
};

const memoOf = (e: Estimator<unknown>, run: Run): Memo => {
  let kept = memos.get(e);
  if (kept === undefined) memos.set(e, (kept = []));
  const hit = kept.find((m) => m.rl === run.rl && m.baseMs === run.baseMs && sameValues(m.values, run.values) && sameAssociation(m.association, run.association));
  if (hit !== undefined) return hit;
  const chained = new Map<ValueRef, ChainedValue | null>();
  const memo: Memo = {
    values: run.values,
    association: run.association,
    rl: run.rl,
    baseMs: run.baseMs,
    moving: movingOf(e, run),
    base: ownValues(e, run.values),
    terms: new Map(),
    chained,
    quiet: new Map(),
    chain: chainIndex((ref) => chainedOfMemo(memo, ref)),
    termCovs: new Map(),
  };
  kept.unshift(memo);
  if (kept.length > MEMOS_KEPT) kept.pop();
  return memo;
};

/** A snapshot value as the chain covariance reads it, looked up once per snapshot. */
const chainedOfMemo = (memo: Memo, ref: ValueRef): ChainedValue | undefined => {
  let c = memo.chained.get(ref);
  if (c === undefined) {
    c = chainedValue((p, k) => held(memo.values, p, k), ref) ?? null;
    memo.chained.set(ref, c);
  }
  return c ?? undefined;
};

const termOf = (e: Estimator<unknown>, m: Moving, run: Run, kind: SessionKind): Term => {
  const slot = slotOf(m, run);
  const difficulty = slot.role === 'ai' ? run.difficulty : null;
  const root = rootOf(m.key);
  // the state only where a coefficient reads it: evolution by progress, γ by the fuel load (R48)
  const stated = termReadsState(root);
  if (stated) return termAt(e, m, run, kind, slot, difficulty, root, null);
  // a term reading no state is the same every pass of the snapshot, the association and the session's settings
  const terms = memoOf(e, run).terms;
  const key = `${m.ref}|${kind}|${difficulty}`;
  let term = terms.get(key);
  if (term === undefined) {
    term = termAt(e, m, run, kind, slot, difficulty, root, key);
    terms.set(key, term);
  }
  return term;
};

/** `termOf`'s figures, computed; `key` its memo key, null for a term reading the lap's state. */
const termAt = (e: Estimator<unknown>, m: Moving, run: Run, kind: SessionKind, slot: TermSlot, difficulty: number | null, root: EntryKey, key: string | null): Term => {
  const stated = key === null;
  const state: LapState = { progressLaps: stated ? run.progressLaps() : 0, fuelKg: stated ? run.fuelKg(slot.driver) : 0, setAgeLaps: 0, wearPct: 0, difficulty, race: kind === 'race' };
  const members = termMembers(ALL_ENTRIES, [e], root, slot, { kind, difficulty, raceLength: run.rl }, state, run.baseMs ?? 1);
  const own = members.find((x) => x.ref === m.ref)?.coef ?? 0;
  const read: ReadValue = (p, k) => held(run.values, p, k);
  const termVar = own === 0 ? m.learned.total * m.learned.total : termVariance(members, read, memoOf(e, run).termCovs) / (own * own);
  return { members, termVar, key };
};

/** A moving value's learned number (movingOf keeps known values only). */
const learnedNumber = (m: Moving): number => (m.learned.value.known ? m.learned.value.value : Number.NaN);

/**
 * What a categorical observation's joint refinement reads in one pass (R87): every moving value by ref (the odds it
 * refines together), each one's term variance, the values the posteriors read (their spreads, by secants), and the pass's
 * memo of the joint integration (`JointCache`: the two odds of a pair and their secants share it; dropped with the pass).
 */
type JointCtx = {
  byRef: ReadonlyMap<ValueRef, Moving>;
  termVar: (m: Moving) => number;
  read: ReadValue;
  cache: JointCache;
  /** Each joint's fit at a target, and each set of reads' secants, once per pass. */
  fits: Map<string, JointFit | null>;
  secants: Map<string, { secants: JointFit['secants']; shifts: readonly Shift[] }>;
};

/** The pass's joint context (`JointCtx`), each moving value's term variance asked once. */
const jointCtx = (byRef: ReadonlyMap<ValueRef, Moving>, termVar: (m: Moving) => number, read: ReadValue): JointCtx => {
  const vars = new Map<Moving, number>();
  const memo = (m: Moving): number => {
    let v = vars.get(m);
    if (v === undefined) {
      v = termVar(m);
      vars.set(m, v);
    }
    return v;
  };
  return { byRef, termVar: memo, read, cache: jointCache(), fits: new Map(), secants: new Map() };
};

/**
 * A joint's fit at a target: its figures (index 0 unshifted, then each secant's shifted points) and each read value's
 * secant, its points' indices into the figures (0 where a point is the read's own value).
 */
type JointFit = { figures: readonly JointFigures[]; secants: readonly { from: number; to: number; fromAt: number; toAt: number; total: number }[] };

/**
 * A value refined jointly with its odds' partners by its categorical observations (R87, run5 revision §2.4;
 * `categorical.ts`): at `target` ('session') or its round level ('round'), its spread widened by each read value's spread
 * through the secant of the refined mean in it (math §8.1). Null where no categorical observation reaches it; the
 * learned value where a partner of the joint does not move.
 */
const jointValue = (m: Moving, round: readonly RoundObservation[], target: string | 'new', joint: JointCtx, which: 'session' | 'round'): ProfileValue | null => {
  const sessions: CategoricalSession[] = [];
  for (const o of round) if (o.obs.kind === 'categorical') sessions.push({ session: o.session, obs: o.obs });
  if (sessions.length === 0) return null;
  const refs = (sessions[0] as CategoricalSession).obs.joint;
  const at = refs.indexOf(m.ref);
  if (at < 0) return m.learned;
  const fit = jointFitOf(joint, refs, sessions, target);
  if (fit === null) return m.learned;
  const meanAt = (k: number): number => (fit.figures[k] as JointFigures)[which].mean[at] as number;
  const base = (fit.figures[0] as JointFigures)[which];
  let readVar = 0;
  for (const s of fit.secants) readVar += (((meanAt(s.toAt) - meanAt(s.fromAt)) / (s.to - s.from)) * s.total) ** 2;
  return withValue(m.learned, base.mean[at] as number, Math.sqrt(Math.max(0, (base.cov[at] as number[])[at] as number) + readVar));
};

/**
 * A joint's fit at `target` (`JointFit`), once per pass for every odds of the joint: its levels, each read value's secant
 * points (math §8.1), integrated with the unshifted sessions on one grid. Null where a partner of the joint does not move,
 * or where a secant's point empties a posterior row (`emptiesRow`: no likelihood there, so no fit; Task O Q2 b, C3).
 */
const jointFitOf = (joint: JointCtx, refs: readonly ValueRef[], sessions: readonly CategoricalSession[], target: string | 'new'): JointFit | null => {
  const key = `${target}|${refs.join(',')}|${sessions.map((s) => `${s.session}#${observationId(joint.cache, s.obs)}`).join(',')}`;
  const hit = joint.fits.get(key);
  if (hit !== undefined) return hit;
  const ms = refs.map((r) => joint.byRef.get(r));
  if (ms.some((x) => x === undefined)) return null;
  const levels: JointLevel[] = (ms as Moving[]).map((x) => ({ value: learnedNumber(x), termVar: joint.termVar(x), tauRound: x.levels.tauRound, tauSession: x.levels.tauSession, nu: x.levels.nu }));
  const reads = sessions.length === 1 ? Object.keys((sessions[0] as CategoricalSession).obs.sensitivities) : [...new Set(sessions.flatMap((s) => Object.keys(s.obs.sensitivities)))];
  const { secants, shifts } = secantsOf(joint, reads);
  if (emptiesRow(joint.cache, sessions, shifts)) {
    joint.fits.set(key, null);
    return null;
  }
  const fit: JointFit = { figures: jointOddsIn(joint.cache, levels, sessions, target, shifts), secants };
  joint.fits.set(key, fit);
  return fit;
};

/** The secants of the read values `reads` (math §8.1, `secantPoints`) and their shifted points, once per pass for each set of reads. */
const secantsOf = (joint: JointCtx, reads: readonly string[]): { secants: JointFit['secants']; shifts: readonly Shift[] } => {
  const key = reads.join(',');
  const hit = joint.secants.get(key);
  if (hit !== undefined) return hit;
  const secants: { from: number; to: number; fromAt: number; toAt: number; total: number }[] = [];
  const shifts: Shift[] = [];
  const point = (ref: string, by: number): number => (by === 0 ? 0 : shifts.push({ ref, by }));
  for (const ref of [...reads].sort()) {
    const [profile, k] = splitRef(ref as ValueRef);
    const rv = joint.read(profile, k);
    if (rv === undefined || !rv.value.known || !(rv.total > 0)) continue;
    const [from, to] = secantPoints(rv.value.value, rv.own, rangeOf(k));
    secants.push({ from, to, fromAt: point(ref, from), toAt: point(ref, to), total: rv.total });
  }
  const got = { secants, shifts };
  joint.secants.set(key, got);
  return got;
};

/** A session value, normal, count or categorical (joint, R87), by the moving value's kind and its observations. */
const valueIn = (m: Moving, termVar: number, round: readonly RoundObservation[], target: string | 'new', joint?: JointCtx): ProfileValue => {
  const categorical = joint === undefined ? null : jointValue(m, round, target, joint, 'session');
  if (categorical !== null) return categorical;
  return m.rate || round.some((o) => o.obs.kind === 'counts')
    ? rateSessionValue(m.learned, termVar, m.levels, round, target)
    : sessionValue(m.learned, termVar, m.levels, round, target);
};

/** The round level's own value (no session widening), in the entry's unit. */
const roundValue = (m: Moving, termVar: number, round: readonly RoundObservation[], joint?: JointCtx): ProfileValue => {
  const categorical = joint === undefined ? null : jointValue(m, round, 'new', joint, 'round');
  if (categorical !== null) return categorical;
  return roundLevelValue({ ...m.learned, value: known(learnedNumber(m), 0) }, termVar, m.levels, round, m.rate);
};

/**
 * The observation refs at the session's setting (R68): an estimator names the pooled key, the session reads `<key>#<rl>`.
 * A block's values enter as their marginals (math §8.1; M8b): per ref i one normal observation (values[i],
 * covariance[i][i], the block's df, sensitivities[ref_i]); the off-diagonals are ignored by design, as refinement updates
 * each moving value on its own marginal.
 */
const observationsAt = (observed: ReturnType<Estimator<unknown>['observe']>, run: Run): [ValueRef, Observation][] => {
  const at = (ref: ValueRef): ValueRef => {
    const [profile, key] = splitRef(ref);
    return refOf(profile, keyAt(entryOf(key), key, run.rl));
  };
  const out = (Object.entries(observed.values) as [ValueRef, Observation][]).map(([ref, o]): [ValueRef, Observation] => [at(ref), o]);
  for (const b of observed.blocks ?? []) {
    b.refs.forEach((ref, i) => {
      out.push([at(ref), { kind: 'normal', value: b.values[i] as number, variance: (b.covariance[i] as number[])[i] as number, df: b.df, sensitivities: b.sensitivities[ref] ?? {} }]);
    });
  }
  return out;
};

/** Whether `session` is in the value's provenance (design §8: it enters only as history, never twice). */
const inProvenance = (v: ProfileValue, session: string): boolean => v.source.kind === 'learned' && v.source.sessions.some((s) => sessionName(s.ref) === session);

const valuesWith = (base: Record<ProfileId, Record<EntryKey, ProfileValue>>, replaced: ReadonlyMap<ValueRef, ProfileValue>): ProfileValues => {
  const out: ProfileValues = {};
  for (const [profile, byKey] of Object.entries(base)) out[profile] = { ...byKey };
  for (const [ref, v] of replaced) {
    const [profile, key] = splitRef(ref);
    (out[profile] ??= {})[key] = v;
  }
  return out;
};

const unknownOf = <T>(k: unknown): Known<T> | undefined => {
  if (k === undefined) return { known: false, reason: 'notApplicable' } as Known<T>;
  const known_ = k as Known<T>;
  return known_.known ? undefined : known_;
};

/**
 * R47: whether basis session `b`'s observation of a driver role's value counts: this role's seat (team and race number
 * of the car slot the association names its profile for, the session's `fixed.carKeys`, C62) has frames in `b` where b's
 * recorded final association names the same profile for that role (`basisRoleFrames`). A slot whose seat is no seat of
 * `b`, or unknown, takes no frames of `b` (C62). Car and field values: by seat (C62), always counted.
 */
const countsForRole = (view: AsOfView, run: Run, b: DeepReadonly<StoredSession>, m: Moving): boolean => {
  if (m.entry.type !== 'driver') return true;
  const a = run.association;
  const keys = view.fixed.carKeys;
  for (const role of ['ai', 'human'] as const) {
    const slots = (role === 'ai' ? a.aiDriver : a.humanDriver).flatMap((p, slot) => (p === m.profile ? [slot] : []));
    for (const slot of slots) {
      const key = keys.known ? keys.value[slot] : undefined;
      const seat = key === undefined || key === null ? undefined : b.cars.find((c) => c.carKey.teamId === key.teamId && c.carKey.raceNumber === key.raceNumber)?.carKey;
      if (seat !== undefined && basisRoleFrames(b, seat, role, m.profile).length > 0) return true;
    }
  }
  return false;
};

/**
 * Each round, refined and aggregate calculator's as-of form, by its `compute` (simulator switch Task Q; review N4): the
 * one computation, over an `AsOfView`; the live calculator runs it as of the current frame (`asOfNow`). Keyed by the
 * function, so a unit's copy of the calculator (`{ ...calc, reads }`) keeps its form.
 */
const AS_OF_FORMS = new WeakMap<object, (view: AsOfView) => unknown>();

/**
 * A live `compute` that is `asOf` as of the current frame (`asOfNow`), its form registered (`asOfFormOf`). Both read a
 * slot's seat from `fixed.carKeys` alone (team and race number from Participants, C62; Task Q's open question 1, ruled b).
 */
const withAsOf = <T>(asOf: (view: AsOfView) => T): ((view: EngineView) => T) => {
  const compute = (view: EngineView): T => asOf(asOfNow(view));
  AS_OF_FORMS.set(compute, asOf);
  return compute;
};

/** A round, refined or aggregate calculator's as-of form (the live `compute` as of a frame); undefined for any other calculator. */
export const asOfFormOf = (calc: { kind: string; compute?: unknown }): ((view: AsOfView) => unknown) | undefined =>
  typeof calc.compute === 'function' ? AS_OF_FORMS.get(calc.compute) : undefined;

/** The round part: the round levels from the basis (R47 by the stored association, never twice by provenance). */
export function roundCalculator(e: Estimator<unknown>): QuickCalculator<Known<DeepReadonly<RoundOutput>>> {
  const upstream = e.levelReads ?? [];
  return {
    id: roundId(e.id),
    kind: 'quick',
    reads: [...upstream.map((id) => ({ calculator: roundId(id) })), 'decisions', 'session', 'identity'],
    cadence: { onChange: ['basis', 'profiles'] },
    compute: withAsOf((view): Known<DeepReadonly<RoundOutput>> => {
      if (!view.profiles.known) return view.profiles;
      const ups: DeepReadonly<RoundOutput>[] = [];
      for (const id of upstream) {
        const out = view.outputs.get(roundId(id));
        const bad = unknownOf<DeepReadonly<RoundOutput>>(out);
        if (bad !== undefined) return bad;
        ups.push((out as { value: DeepReadonly<RoundOutput> }).value);
      }
      const run = runOf(view, false);
      const moving = memoOf(e, run).moving;
      const byRef = new Map(moving.map((m) => [m.ref, m]));
      const observations: Record<ValueRef, RoundObservation[]> = {};
      const names: string[] = [];
      const stored = view.basis?.sessions ?? [];
      for (const [i, slice] of basisSlicesAsOf(view).entries()) {
        const name = sessionName(slice.ref);
        const b = stored[i] as DeepReadonly<StoredSession>;
        names.push(name);
        const levelValues = readsRoundPush(e) ? ups.map((u) => u.round as Values) : ups.map((u) => (u.bySession[name] ?? {}) as Values);
        const stat = e.measure(slice, run.ctx);
        for (const [ref, obs] of observationsAt(e.observe(stat, readWith(run, levelValues), run.ctx), run)) {
          const m = byRef.get(ref);
          if (m === undefined || inProvenance(m.learned, name) || !countsForRole(view, run, b, m)) continue;
          (observations[ref] ??= []).push({ session: name, obs });
        }
      }
      const round = new Map<ValueRef, ProfileValue>();
      const bySession = new Map<string, Map<ValueRef, ProfileValue>>(names.map((n) => [n, new Map()]));
      const kind = run.kind === 'none' ? 'practice' : run.kind;
      const joint = jointCtx(byRef, (x) => termOf(e, x, run, kind).termVar, (p, k) => held(run.values, p, k));
      for (const m of moving) {
        const { termVar } = termOf(e, m, run, kind);
        const obs = observations[m.ref] ?? [];
        round.set(m.ref, roundValue(m, termVar, obs, joint));
        for (const n of names) bySession.get(n)?.set(m.ref, valueIn(m, termVar, obs, n, joint));
      }
      const base = memoOf(e, run).base;
      return known(
        {
          round: valuesWith(base, round),
          bySession: Object.fromEntries([...bySession].map(([n, r]) => [n, valuesWith(base, r)])),
          observations,
        } as DeepReadonly<RoundOutput>,
        0,
      );
    }),
  };
}

/**
 * A moving value's level-draw observations (math §12): in the entry's unit (exact for pctLap, linearised at the learned
 * value for log), a count level on the log-rate; the same for every target (this session's draw and the next's share them).
 */
const drawObservations = (m: Moving, round: readonly RoundObservation[]): LevelDraw['observations'] => {
  const x = learnedNumber(m);
  const k = m.rate ? 1 : unitAt(m.levels.scale, x);
  // the previous observation's sensitivities and their copy: an observation with the same ones (by content, at the same
  // factor) shares that copy, as the chain covariance reads it the same (M8d)
  let prev: { from: Readonly<Record<ValueRef, number>>; keys: readonly ValueRef[]; d: number; copy: Record<ValueRef, number> } | null = null;
  const at = onScale(m.levels.scale, x, 0).x;
  return round.flatMap((o): LevelDraw['observations'] => {
    if (o.obs.kind === 'counts') {
      const events = Math.max(o.obs.events, 0.5);
      return [{ session: o.session, value: Math.log(events / o.obs.exposure) - Math.log(x), variance: 1 / events, events: o.obs.events, exposure: o.obs.exposure, sensitivities: { ...o.obs.sensitivities, [m.ref]: -1 } }];
    }
    // R87: a categorical observation refines its odds jointly (`jointValue`), never as a level draw of one value
    if (o.obs.kind === 'categorical') return [];
    if (m.levels.scale.unit === 'log' && !(o.obs.value > 0)) return [];
    const y = onScale(m.levels.scale, o.obs.value, o.obs.variance);
    const d = m.levels.scale.unit === 'log' ? x / o.obs.value : 1;
    const from = o.obs.sensitivities;
    const keys = Object.keys(from) as ValueRef[];
    let sensitivities: Record<ValueRef, number>;
    if (prev !== null && prev.d === d && sameSensitivities(from, keys, prev.from, prev.keys)) sensitivities = prev.copy;
    else {
      // copied key by key: the fastest copy of an observation's (often dictionary-mode) sensitivities (M8d)
      sensitivities = {};
      for (let i = 0; i < keys.length; i++) sensitivities[keys[i] as ValueRef] = (from[keys[i] as ValueRef] as number) * d;
      sensitivities[m.ref] = (sensitivities[m.ref] ?? 0) - 1;
      prev = { from, keys, d, copy: sensitivities };
    }
    return [{ session: o.session, value: (y.x - at) * k, variance: y.variance * k * k, sensitivities }];
  });
};

/** Whether two sensitivities hold the same refs, in the same order, at the same figures. */
const sameSensitivities = (a: Readonly<Record<ValueRef, number>>, aKeys: readonly ValueRef[], b: Readonly<Record<ValueRef, number>>, bKeys: readonly ValueRef[]): boolean => {
  if (a === b) return true;
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i++) {
    const r = aKeys[i] as ValueRef;
    if (r !== bKeys[i] || !Object.is(a[r], b[r])) return false;
  }
  return true;
};

/** The level draw of a moving value for `target` over its observations (`drawObservations`). */
const levelDrawAt = (m: Moving, round: readonly RoundObservation[], observations: LevelDraw['observations'], target: string | 'new'): LevelDraw => {
  const k = m.rate ? 1 : unitAt(m.levels.scale, learnedNumber(m));
  return { ref: m.ref, target, tauRound: m.levels.tauRound * k, tauSession: m.levels.tauSession * k, nu: m.levels.nu, rate: m.rate || round.some((o) => o.obs.kind === 'counts'), observations };
};

/**
 * `chainSpreads`' figures where its covariance is diagonal without building the closure: the term's own level unobserved, every
 * upstream level it selects unobserved, every member value independent (no sensitivity, no block), so the closure is
 * the members themselves and nothing outside them is read. The same figures as the general path (`diagonalVariance`);
 * null where any of that does not hold.
 */
const directSpread = (m: Moving, others: readonly Member[], termCoef: number, draws: readonly LevelDraw[], ownDraw: LevelDraw, run: Run): { total: number; own: number } | null => {
  if (ownDraw.observations.length > 0) return null;
  const values: ChainedValue[] = [];
  const add = (ref: ValueRef): boolean => {
    const [profile, key] = splitRef(ref);
    const v = held(run.values, profile, key);
    if (v === undefined || !v.value.known) return true;
    if (v.block !== undefined) return false;
    for (const _ in v.sensitivities) return false;
    if (!values.some((c) => c.ref === ref)) values.push({ ref, value: v.value.value, own: v.own, df: v.df, sensitivities: v.sensitivities });
    return true;
  };
  if (!add(m.ref)) return null;
  for (const x of others) if (!add(x.ref)) return null;
  if (!values.some((c) => c.ref === m.ref)) return { total: 0, own: 0 };
  const upstream: LevelDraw[] = [];
  for (const d of draws) {
    if (d.ref === m.ref || !others.some((x) => x.ref === d.ref)) continue;
    if (d.observations.length > 0 || upstream.some((u) => u.ref === d.ref)) return null;
    upstream.push(d);
  }
  const sel = [{ ref: m.ref, c: 1 }, ...others.filter((x) => values.some((c) => c.ref === x.ref)).map((x) => ({ ref: x.ref, c: x.coef / termCoef }))];
  const total = diagonalVariance(values, [...upstream, ownDraw], sel);
  if (total === null) return null;
  const t = Math.sqrt(total);
  if (upstream.length === 0) return { total: t, own: t };
  const own = diagonalVariance(values, [ownDraw], sel);
  return own === null ? null : { total: t, own: Math.min(t, Math.sqrt(own)) };
};

/**
 * The spread of Σ c · (value + level) over the term by the chain covariance (layer 1 and 2): `total` with every value
 * and the upstream levels its observations read; `own` conditional on the reads (every value outside the term's members
 * at own spread 0, no upstream level). Either its figures at once (`directSpread`) or its part of the pass's one
 * `chainSpreads` call (M8d: values whose closures coincide share one joint chain covariance).
 */
const spreadOrPart = (members: readonly Member[], m: Moving, draws: readonly LevelDraw[], ownDraw: LevelDraw, run: Run): ChainSpread | ChainPart => {
  const { termCoef, others } = othersOf(members, m);
  const direct = directSpread(m, others, termCoef, draws, ownDraw, run);
  if (direct !== null) return direct;
  return { draw: ownDraw, sel: [{ ref: m.ref, c: 1 }, ...others.map((x) => ({ ref: x.ref, c: x.coef / termCoef }))] };
};

/** The term's other members `chainSpread` selects: none where the value's own coefficient is 0. */
const othersOf = (members: readonly Member[], m: Moving): { termCoef: number; others: Member[] } => {
  const termCoef = members.find((x) => x.ref === m.ref)?.coef ?? 0;
  return { termCoef, others: termCoef === 0 ? [] : members.filter((x) => x.ref !== m.ref && x.coef !== 0) };
};

/**
 * A level draw's term members (R45; math §12 as amended, R81; ruling B): the level's own value first at `c` 1, then the
 * term's other members at their coefficient relative to its; undefined (the level's value alone) where its own
 * coefficient is 0.
 */
const drawMembers = (members: readonly Member[], m: Moving): { ref: ValueRef; c: number }[] | undefined => {
  const { termCoef, others } = othersOf(members, m);
  return termCoef === 0 ? undefined : [{ ref: m.ref, c: 1 }, ...others.map((x) => ({ ref: x.ref, c: x.coef / termCoef }))];
};

const withMembers = (d: LevelDraw, members: { ref: ValueRef; c: number }[] | undefined): LevelDraw => (members === undefined ? d : { ...d, members });

/** Whether `chainSpread` of an unobserved value reads an upstream level: a draw of one of the term's other members. */
const selectsUpstream = (members: readonly Member[], m: Moving, draws: readonly LevelDraw[]): boolean => {
  if (draws.length === 0) return false;
  const { others } = othersOf(members, m);
  return draws.some((d) => d.ref !== m.ref && others.some((x) => x.ref === d.ref));
};

/**
 * A moving value's figures in one pass: its level draws, θ_live and the next session's value; `part` where θ_live's
 * spread waits for the pass's `chainSpreads` (its `live` then holds sessionValue's spread until it is filled in).
 */
const valueFigures = (m: Moving, all: readonly RoundObservation[], name: string, here: Term, race: Term, upLevels: readonly LevelDraw[], run: Run, joint: JointCtx): { figures: Figures; part: ChainPart | null } => {
  const observations = drawObservations(m, all);
  const draw = withMembers(levelDrawAt(m, all, observations, name), drawMembers(here.members, m));
  const nextDraw = withMembers(levelDrawAt(m, all, observations, 'new'), drawMembers(race.members, m));
  const v = valueIn(m, here.termVar, all, name, joint);
  const n = valueIn(m, race.termVar, all, 'new', joint);
  // a jointly refined odds (R87): its spread is the joint posterior's, widened by its read values' (`jointValue`)
  if (draw.rate || all.some((o) => o.obs.kind === 'categorical')) return { figures: { draw, nextDraw, live: v, next: n }, part: null };
  // θ_live's total: the chain covariance's diagonal; next: sessionValue's predictive form (math §3), the race's term
  const spread = spreadOrPart(here.members, m, upLevels, draw, run);
  if ('draw' in spread) return { figures: { draw, nextDraw, live: v, next: n }, part: spread };
  return { figures: { draw, nextDraw, live: { ...v, ...spread }, next: n }, part: null };
};

/** The refined part: this session's values, the next session's, the level draws (R35, R40, R44, R45). */
export function refinedCalculator(
  e: Estimator<unknown>,
  spec: { live: readonly ChangeTrigger[]; liveFrom?: { unit: CalculatorId; statistic: (output: unknown, slice: DeepReadonly<SessionSlice>) => unknown } },
): QuickCalculator<Known<DeepReadonly<LiveOutput>>> {
  const upstream = e.levelReads ?? [];
  const tags = spec.live.filter((t): t is ChangeTag => t !== 'leaderLap' && t !== 'ourLap' && t !== 'sessionSettings' && t !== 'basis' && t !== 'profiles');
  // the live slice (its feed car, its role frames from the car-driver spans) is read with and without liveFrom
  const reads: Dependency[] = [
    { calculator: roundId(e.id) },
    ...upstream.map((id) => ({ calculator: refinedId(id) })),
    ...(readsRoundPush(e) ? upstream.map((id) => ({ calculator: roundId(id) })) : []),
    ...(spec.liveFrom === undefined ? [] : [{ calculator: spec.liveFrom.unit }]),
    'decisions',
    'session',
    // both paths measure `liveSlice` (liveFrom's statistic takes it too): identity (feed car), the weekend phase (kind), the car-driver spans (role frames)
    ...(['laps', 'identity', `spans:${weekendPhaseSpans.machine}`, `spans:${carDriverSpans.machine}`] as ChangeTag[]),
    ...tags,
  ];
  const unique = reads.filter((r, i) => reads.findIndex((x) => (typeof x === 'object' && typeof r === 'object' ? x.calculator === r.calculator : x === r)) === i);
  // the last pass (a cache: a pass is a function of its key, so the same key gives the same output, the same object)
  let last: { stat: unknown; key: unknown[]; progress: number | undefined; out: Known<DeepReadonly<LiveOutput>> } | undefined;
  return {
    id: refinedId(e.id),
    kind: 'quick',
    reads: unique,
    cadence: { onChange: [...spec.live, 'profiles'] },
    compute: withAsOf((view): Known<DeepReadonly<LiveOutput>> => {
      if (!view.profiles.known) return view.profiles;
      const roundOut = view.outputs.get(roundId(e.id));
      const badRound = unknownOf<DeepReadonly<LiveOutput>>(roundOut);
      if (badRound !== undefined) return badRound;
      const round = (roundOut as { value: DeepReadonly<RoundOutput> }).value;
      const ups: DeepReadonly<LiveOutput>[] = [];
      for (const id of upstream) {
        const out = view.outputs.get(refinedId(id));
        const bad = unknownOf<DeepReadonly<LiveOutput>>(out);
        if (bad !== undefined) return bad;
        ups.push((out as { value: DeepReadonly<LiveOutput> }).value);
      }
      const upRounds: DeepReadonly<RoundOutput>[] = [];
      if (readsRoundPush(e)) {
        for (const id of upstream) {
          const out = view.outputs.get(roundId(id));
          const bad = unknownOf<DeepReadonly<LiveOutput>>(out);
          if (bad !== undefined) return bad;
          upRounds.push((out as { value: DeepReadonly<RoundOutput> }).value);
        }
      }
      const run = runOf(view, true);
      const memo = memoOf(e, run);
      if (!view.fixed.playerCar.known) return view.fixed.playerCar;
      const name = sessionName(liveRef(view));
      const slice = liveSliceAsOf(view);
      const stat = spec.liveFrom === undefined ? e.measure(slice, run.ctx) : spec.liveFrom.statistic(view.outputs.get(spec.liveFrom.unit), slice);
      // what the pass reads besides the statistic: the round's and upstream outputs, the run (snapshot values, association,
      // setting, T, config, kind, difficulty, the race's laps, the session's progress) and the session
      const key: unknown[] = [roundOut, ...ups, ...upRounds, run.values, run.association, run.rl, run.baseMs, run.ctx.config, run.kind, run.difficulty, view.fixed.totalLaps.known ? view.fixed.totalLaps.value : null, name];
      // cheapest first: the identities, then the statistic, then the session's progress where the last pass read it (a
      // pass over the laps; with every other input the same, a pass that did not read it takes the same path again)
      if (last !== undefined && last.key.length === key.length && key.every((k, i) => k === last?.key[i]) && sameData(stat, last.stat) && (last.progress === undefined || run.progressLaps() === last.progress)) return last.out;
      const levelValues = readsRoundPush(e) ? upRounds.map((u) => u.round as Values) : ups.map((u) => u.live as Values);
      const liveObs = new Map<ValueRef, RoundObservation[]>();
      for (const [ref, o] of observationsAt(e.observe(stat, readWith(run, levelValues), run.ctx), run)) liveObs.set(ref, [...(liveObs.get(ref) ?? []), { session: name, obs: o }]);
      const upLevels = ups.flatMap((u) => u.levels as LevelDraw[]);
      const live = new Map<ValueRef, ProfileValue>();
      const next = new Map<ValueRef, ProfileValue>();
      const levels: LevelDraw[] = [];
      const nextLevels: LevelDraw[] = [];
      const kind = run.kind === 'none' ? 'practice' : run.kind;
      // θ_live spreads still to compute: one chainSpreads call for the whole pass (M8d), then filled in
      const pending: { ref: ValueRef; quiet: string | null; figures: Figures; part: ChainPart }[] = [];
      const joint = jointCtx(new Map(memo.moving.map((x) => [x.ref, x])), (x) => termOf(e, x, run, kind).termVar, (p, k) => held(run.values, p, k));
      for (const m of memo.moving) {
        const basisObs = (round.observations[m.ref] ?? []) as RoundObservation[];
        const own = inProvenance(m.learned, name) ? [] : (liveObs.get(m.ref) ?? []);
        const here = termOf(e, m, run, kind);
        const race = kind === 'race' ? here : termOf(e, m, run, 'race');
        // a value no observation reaches, whose terms read no lap state and whose spread selects no upstream level: its
        // figures are the run snapshot's alone (C31), computed once and shared by every pass of the snapshot
        const quiet = basisObs.length === 0 && own.length === 0 && here.key !== null && race.key !== null && !selectsUpstream(here.members, m, upLevels) ? `${here.key}|${race.key}|${name}` : null;
        let got = quiet === null ? undefined : memo.quiet.get(quiet);
        if (got === undefined) {
          const { figures, part } = valueFigures(m, [...basisObs, ...own], name, here, race, upLevels, run, joint);
          got = figures;
          if (part !== null) pending.push({ ref: m.ref, quiet, figures, part });
          else if (quiet !== null) memo.quiet.set(quiet, got);
        }
        levels.push(got.draw);
        nextLevels.push(got.nextDraw);
        live.set(m.ref, got.live);
        next.set(m.ref, got.next);
      }
      if (pending.length > 0) {
        const spreads = chainSpreads(
          memo.chain,
          upLevels,
          pending.map((p) => p.part),
        );
        pending.forEach((p, i) => {
          const figures: Figures = { ...p.figures, live: { ...p.figures.live, ...(spreads[i] as ChainSpread) } };
          live.set(p.ref, figures.live);
          if (p.quiet !== null) memo.quiet.set(p.quiet, figures);
        });
      }
      const out = known({ live: valuesWith(memo.base, live), next: valuesWith(memo.base, next), levels, nextLevels } as DeepReadonly<LiveOutput>, 0);
      last = { stat, key, progress: run.progressRead(), out };
      return out;
    }),
  };
}

/**
 * Whether two statistics hold the same data (a refined pass's key): primitives by `Object.is`, arrays and typed arrays
 * element by element, maps and sets by their entries in order, objects by their own keys; a length or key count first.
 */
const sameData = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a)) {
    const y = b as unknown[];
    if (a.length !== y.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameData(a[i], y[i])) return false;
    return true;
  }
  if (ArrayBuffer.isView(a)) {
    const x = a as unknown as ArrayLike<unknown>;
    const y = b as unknown as ArrayLike<unknown>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (a instanceof Map || a instanceof Set) {
    const y = b as Map<unknown, unknown> | Set<unknown>;
    if (a.size !== y.size) return false;
    const xs = [...a.entries()];
    const ys = [...y.entries()];
    return xs.every((e, i) => sameData(e, ys[i]));
  }
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!Object.hasOwn(b, k) || !sameData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
};

/** F8's `<unit>-refined`: the union of its estimators' `live`; read only by consumers. */
export function unitRefinedCalculator<Out extends RefinedValues>(id: CalculatorId, estimators: readonly Estimator<unknown>[]): QuickCalculator<Known<DeepReadonly<Out>>> {
  let last: { outs: unknown[]; union: Known<DeepReadonly<Out>> } | undefined;
  return {
    id,
    kind: 'quick',
    reads: [...estimators.map((e) => ({ calculator: refinedId(e.id) })), 'decisions'],
    cadence: 'frame',
    compute: withAsOf((view): Known<DeepReadonly<Out>> => {
      if (!view.profiles.known) return view.profiles;
      const outs: unknown[] = [];
      for (const e of estimators) {
        const out = view.outputs.get(refinedId(e.id));
        const bad = unknownOf<DeepReadonly<Out>>(out);
        if (bad !== undefined) return bad;
        outs.push(out);
      }
      // the same estimators' outputs as the last frame: the same union, the same object (a cache)
      if (last !== undefined && last.outs.every((o, i) => o === outs[i])) return last.union;
      const byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
      for (const out of outs) {
        for (const [profile, byKey] of Object.entries((out as { value: DeepReadonly<LiveOutput> }).value.live)) byProfile[profile] = { ...byProfile[profile], ...(byKey as Record<EntryKey, ProfileValue>) };
      }
      const union = known({ byProfile } as DeepReadonly<Out>, 0);
      last = { outs, union };
      return union;
    }),
  };
}
export { REFINE_BEHAVIOUR, type RefineEffect } from './behaviour.ts';

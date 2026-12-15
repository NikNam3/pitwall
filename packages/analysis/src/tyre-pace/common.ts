// What `tyre-pace`'s four estimators share (race model Plan 2 E3; math §3.2, §4.3, §8.1; R16, R31, R57, R61, R63, R65;
// C3, C31, C62a): the keys and ids, the parents of entry-keys §3, the values an estimate writes, the session's tyre and
// driver roles, and the two ways a profile's value is pulled toward its population's:
// - `kind3Pool` (a game statement or a spread, kind 3): each profile's own data-only value ± se, the between spread
//   `<key>.tauBetween` from the own values (`tauPosterior`), the population's value from them shrunk toward its declared
//   default (the population is a root), each profile pulled toward it through `tShrink` (Student-t, R65);
// - `kind1Stage` (a term with its own level, kind 1): the same, with each profile's round and session τ through
//   `profileTaus` toward the population's (R61) and its own value from its sessions through `perSessionPooled`.
// A profile the sessions name without data of its own is exactly its parent ± its between spread (R63); an inter or wet
// profile keeps its declared default (R31, R57: `isDeferred`), its τs from the population's.
import {
  ActualCompound,
  isDeferred,
  known,
  type CarId,
  type EntryDeclaration,
  type EntryKey,
  type ParentRef,
  type ProfileId,
  type ProfileKind,
  type ProfileValue,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import type { DeepReadonly, EstimatorCtx, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { ALL_ENTRIES, entryOf } from '../shared/entries/index.ts';
import { noDataTauValue, perSessionPooled, profileTaus, shrink, storedTau, tauPosterior, tauValue, tShrink, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { declarationOf, scaleOf, secantOf } from '../shared/refine/secant.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

export const UNIT = 'tyre-pace';
/** D16 (run5 revision §6): the lap noise's measure moved into the field and driver estimators (R84). */
export const VERSION = 2;

export const FRESH_OFFSET = 'tyre-pace.freshOffset';
export const FRESH_SPREAD = 'tyre-pace.freshOffset.spread';
export const CURVE_SPREAD = 'tyre-pace.lossCurve.spread';
export const LOSS_SCALE = 'tyre-pace.lossScale';
/** R84 (run5 revision §2.3): the field's lap noise (track each, ms) and a driver role's factor against it (driver each). */
export const FIELD_LAP_NOISE = 'tyre-pace.fieldLapNoiseMs';
export const DRIVER_LAP_NOISE = 'tyre-pace.driverLapNoiseFactor';
export const FUEL_EFFECT = 'track-evolution.fuelEffect';

/** The curve's knots in wear % (R80), as L1's `LOSS_CURVE_KNOTS_PCT`; the curve is 0 at 0 %. */
export const KNOTS = [3, 6, 9, 12, 15, 20, 30] as const;
export const CURVE_KEYS: readonly EntryKey[] = KNOTS.map((k) => `tyre-pace.lossCurve.${k}`);

export const IDS = {
  freshOffset: 'tyre-pace.fresh-offset',
  lossCurve: 'tyre-pace.loss-curve',
  fieldLapNoise: 'tyre-pace.field-lap-noise',
  driverLapNoise: 'tyre-pace.driver-lap-noise',
  lossScale: 'tyre-pace.loss-scale',
} as const;

export const TYRE_POPULATION: ProfileId = 'tyre:population';
export const AI_POPULATION: ProfileId = 'driver:ai-population';
export const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';
export const TRACK_POPULATION: ProfileId = 'track:population';

/** R84: an AI driver's lap-noise factor shrinks toward the zero point `ai-lap-noise-1` (the AI field's factor is 1). */
export const AI_LAP_NOISE_ZERO = { id: 'ai-lap-noise-1', value: 1 } as const;

/** C3 (game id 18): every fresh offset is against it (zero point `tyre-c3-0`). */
export const C3_PROFILE: ProfileId = 'tyre:18';

export const Z95 = 1.959963984540054;

// ---------------------------------------------------------------------------------------------------------------------
// Values

export const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

export const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** An entry's declared default (`value ± spread`); every `tyre-pace` entry declares one. */
export const declaredOf = (key: EntryKey): { value: number; spread: number; note: string } => {
  const d = entryOf(key)?.declared;
  if (d === undefined || !('value' in d) || !d.value.known) throw new Error(`tyre-pace: ${key} has no declared default`);
  return { value: d.value.value, spread: d.spread, note: d.from.note };
};

/** An entry's declared default as a value (a root parent with no data, C86). */
export const declaredValue = (key: EntryKey): ProfileValue => {
  const d = declaredOf(key);
  return { value: known(d.value, 0), total: d.spread, own: d.spread, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'declared', from: d.note }, stale: false };
};

/** A value read from `read`, else its declared default. */
export const readOr = (read: ReadValue, profile: ProfileId, key: EntryKey): { value: number; total: number } => {
  const v = read(profile, key);
  const x = numberOf(v);
  if (v !== undefined && x !== undefined) return { value: x, total: v.total };
  const d = declaredOf(key);
  return { value: d.value, total: d.spread };
};

/** A learned value. */
export const learned = (
  value: number,
  total: number,
  own: number,
  o: { ctx: EstimatorCtx; sessions: readonly SessionRef[]; sensitivities?: Record<ValueRef, number>; noData?: boolean; df?: number },
): ProfileValue => ({
  value: known(value, 0),
  total,
  own,
  df: o.df ?? o.sessions.length,
  spreadKind: 'parameter',
  sensitivities: o.sensitivities ?? {},
  source: {
    kind: 'learned',
    sessions: o.sessions.map((ref) => ({ ref, stats: '' })),
    used: {},
    hyper: o.ctx.hyper,
    against: '',
    gameVersion: null,
    estimatorVersion: VERSION,
    learnedAt: '',
    ...(o.noData === true && { noData: true as const }),
  },
  stale: false,
});

/** A spread's posterior as a value (the one stored form, `tauValue`), learned from `sessions`. */
const tauOf = (t: TauPosterior, ctx: EstimatorCtx, sessions: readonly SessionRef[]): ProfileValue => tauValue(t, ctx, { sessions, df: sessions.length });

/** R61: a level τ with no data of its own: its parent `parentRef` widened by the spread of log τ `between` (C86). */
const noDataTauOf = (parent: ProfileValue, parentRef: ValueRef, between: ProfileValue, ctx: EstimatorCtx): ProfileValue =>
  noDataTauValue(storedTau({ value: numberOf(parent) as number, total: parent.total }), storedTau({ value: numberOf(between) as number, total: between.total }), ctx, parentRef);

/** R63: a value with no data of its own: its parent `parentRef` ± its between spread (C86). */
export const noDataValue = (parent: ProfileValue, parentRef: ValueRef, between: number, ctx: EstimatorCtx): ProfileValue => {
  const p = numberOf(parent) as number;
  return learned(p, Math.hypot(between, parent.total), between, { ctx, sessions: [], sensitivities: { [parentRef]: 1 }, noData: true, df: 0 });
};

/** A positive value ± spread as a log-normal prior on it (math §4.3). */
export const logPrior = (v: { value: number; total: number }): TauPrior => ({ logMean: Math.log(v.value), logSd: Math.max(Math.sqrt(Math.log1p((v.total / v.value) ** 2)), 1e-3) });

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
export const fromPosterior = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: Math.max((Math.log(p.hi) - Math.log(p.lo)) / (2 * Z95), 1e-6) });

/** A TauPosterior as a stored value's own number ± spread read back (no data: the prior itself). */
const priorPosterior = (p: TauPrior): TauPosterior => ({ median: Math.exp(p.logMean), lo: Math.exp(p.logMean - Z95 * p.logSd), hi: Math.exp(p.logMean + Z95 * p.logSd) });

// ---------------------------------------------------------------------------------------------------------------------
// The declaration: entries and parents (entry-keys §3)

/** The estimator's entries (P0's catalogue, the generated spreads included; the per-setting copies are M7a's, R68). */
export const entriesOf = (id: string): EntryDeclaration[] => ALL_ENTRIES.filter((e) => e.estimator === id && !e.key.includes('#'));

const isLevelTau = (key: EntryKey): boolean => /\.(tauRound|tauSession)$/.test(key);

/**
 * Entry-keys §3: a tyre value of a slick toward the tyre population's same key, the inter and the wet roots on their
 * declared defaults, a level τ of every compound toward the population's; a driver value of an AI driver toward the AI
 * driver population's, of a person toward driver defaults'; the populations roots.
 */
export const parentsOf = (entries: readonly EntryDeclaration[]): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> =>
  Object.fromEntries(
    entries.map((e): [EntryKey, Partial<Record<ProfileKind, ParentRef>>] => {
      if (e.type === 'tyre') {
        if (e.scope === 'population') return [e.key, { tyrePopulation: null }];
        const pop = { profile: TYRE_POPULATION, key: e.key };
        return [e.key, isLevelTau(e.key) ? { slick: pop, inter: pop, wet: pop, tyrePopulation: null } : { slick: pop, inter: null, wet: null, tyrePopulation: null }];
      }
      if (e.type === 'track') {
        if (e.scope === 'population') return [e.key, { trackPopulation: null }];
        return [e.key, { track: { profile: TRACK_POPULATION, key: e.key }, trackPopulation: null }];
      }
      if (e.scope === 'population') return [e.key, { aiPopulation: null, driverDefaults: null }];
      const ai: ParentRef = e.key === DRIVER_LAP_NOISE ? { zeroPoint: AI_LAP_NOISE_ZERO.id } : { profile: AI_POPULATION, key: e.key };
      return [e.key, { aiDriver: ai, person: { profile: DRIVER_DEFAULTS, key: e.key }, aiPopulation: null, driverDefaults: null }];
    }),
  );

/** Whether `profile`'s value of `key` is deferred (R31, R57: the inter and the wet, by profile). */
export const deferred = (profile: ProfileId, key: EntryKey): boolean => {
  const e = entryOf(key);
  return e !== undefined && isDeferred(e, profile, key);
};

// ---------------------------------------------------------------------------------------------------------------------
// The session's roles

/** The game's actual compound ids by compound (F1 25 UDP spec): what the association's tyre roles are keyed by. */
const CODE_OF: Readonly<Partial<Record<ActualCompound, number>>> = {
  [ActualCompound.C5]: 16,
  [ActualCompound.C4]: 17,
  [ActualCompound.C3]: 18,
  [ActualCompound.C2]: 19,
  [ActualCompound.C1]: 20,
  [ActualCompound.C0]: 21,
  [ActualCompound.C6]: 22,
  [ActualCompound.inter]: 7,
  [ActualCompound.wet]: 8,
};

/** The tyre profile the session's association names for compound `c`; null for a compound it names none for. */
export const tyreProfileOf = (slice: DeepReadonly<SessionSlice>, c: ActualCompound): ProfileId | null => {
  const code = CODE_OF[c];
  if (code === undefined) return null;
  const tyre = slice.association.tyre as Readonly<Record<number, ProfileId | null | undefined>>;
  return Object.hasOwn(tyre, code) ? (tyre[code] ?? null) : null;
};

/** Every tyre profile the session's association names (its tyre roles), in id order. */
export const namedTyres = (slice: DeepReadonly<SessionSlice>): ProfileId[] =>
  [...new Set(Object.values(slice.association.tyre as Readonly<Record<number, ProfileId | null>>).filter((p): p is ProfileId => typeof p === 'string'))].sort();

export type Role = 'ai' | 'human';

const covers = (r: { from: number; to?: number }, frame: number): boolean => r.from <= frame && (r.to === undefined || frame < r.to);

/**
 * The driver role of car `car` at `frame` and the profile the association names for it, from the slice's role frames
 * (the engine's one role reader, `roleFramesOf`, C39); null where no role covers the frame or the role names no profile.
 */
export const roleAt = (slice: DeepReadonly<SessionSlice>, car: CarId, frame: number): { role: Role; profile: ProfileId } | null => {
  const frames = slice.roleFrames.find((r) => r.car === car);
  if (frames === undefined) return null;
  const role: Role | null = frames.ai.some((r) => covers(r, frame)) ? 'ai' : frames.human.some((r) => covers(r, frame)) ? 'human' : null;
  if (role === null) return null;
  const profile = (role === 'ai' ? slice.association.aiDriver : slice.association.humanDriver)[car] ?? null;
  return profile === null ? null : { role, profile };
};

/** Every driver role the session names with frames in it (an unassigned human role names no profile and teaches none). */
export const namedDrivers = (slice: DeepReadonly<SessionSlice>): { profile: ProfileId; role: Role }[] => {
  const out = new Map<string, { profile: ProfileId; role: Role }>();
  for (const f of slice.roleFrames) {
    for (const role of ['ai', 'human'] as const) {
      const profile = (role === 'ai' ? slice.association.aiDriver : slice.association.humanDriver)[f.car] ?? null;
      if (profile === null || f[role].length === 0) continue;
      out.set(`${role}|${profile}`, { profile, role });
    }
  }
  return [...out.values()].sort((a, b) => (a.role === b.role ? (a.profile < b.profile ? -1 : a.profile > b.profile ? 1 : 0) : a.role === 'ai' ? -1 : 1));
};

/** The session's ref without anything else a stored or live ref may carry. */
export const refOfSlice = (slice: DeepReadonly<SessionSlice>): SessionRef => ({ sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId }) as SessionRef;

/** Whether the session teaches entry `key` (its kind among the entry's `teaches`). */
export const teaches = (slice: DeepReadonly<SessionSlice>, key: EntryKey): boolean => {
  const e = entryOf(key);
  return e !== undefined && slice.kind !== 'none' && e.teaches.includes(slice.kind);
};

export const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
};

// ---------------------------------------------------------------------------------------------------------------------
// Kind 3: each profile's own value pulled toward the population's

/** One profile's own data-only value ± se, the sessions it rests on and its sensitivities to read values. */
export type Own = { value: number; se: number; sessions: readonly SessionRef[]; sensitivities?: Record<ValueRef, number> };

/**
 * The population's value of `key` and every named profile's (math §4.3): the between spread from the own values (its
 * prior the population's, read through `prior`, else declared), the population's value from the own values under it
 * (shrunk toward its declared default, a root), each profile with data pulled toward it (`tShrink`, R65), each without
 * from its parent (R63); a deferred profile (R57) and a profile `fixed` holds (a zero point) as given.
 */
export function kind3Pool(o: {
  key: EntryKey;
  population: ProfileId;
  named: readonly ProfileId[];
  own: ReadonlyMap<ProfileId, Own>;
  prior: ReadValue;
  read: ReadValue;
  ctx: EstimatorCtx;
  out: ProfileValues;
  fixed?: ReadonlyMap<ProfileId, ProfileValue>;
}): void {
  const { key, population: pop, ctx, out } = o;
  const nu = ctx.hyper.nu;
  const tbKey = `${key}.tauBetween`;
  const withData = [...o.own.keys()].filter((p) => !deferred(p, key) && !o.fixed?.has(p)).sort();
  const groups = withData.map((p) => {
    const w = o.own.get(p) as Own;
    return { y: w.value, v: w.se * w.se };
  });
  let popValue: ProfileValue;
  let tbValue: ProfileValue;
  if (groups.length === 0) {
    popValue = declaredValue(key);
    tbValue = declaredValue(tbKey);
  } else {
    const tbPost = tauPosterior(groups, logPrior(readOr(o.prior, pop, tbKey)), 401, nu);
    const tb = tbPost.median;
    let sw = 0;
    let swy = 0;
    for (const g of groups) {
      const w = 1 / (g.v + tb * tb);
      sw += w;
      swy += w * g.y;
    }
    const root = declaredOf(key);
    const r = shrink(swy / sw, 1 / Math.sqrt(sw), root.value, root.spread);
    const sessions = withData.flatMap((p) => (o.own.get(p) as Own).sessions);
    popValue = learned(r.value, r.spread, r.spread, { ctx, sessions });
    tbValue = tauOf(tbPost, ctx, sessions);
  }
  out[pop] = { ...out[pop], [key]: popValue, [tbKey]: tbValue };
  const tb = numberOf(tbValue) as number;
  const popRef = refOf(pop, key);
  for (const p of o.named) {
    if (p === pop) continue;
    const fixed = o.fixed?.get(p);
    if (fixed !== undefined) {
      out[p] = { ...out[p], [key]: fixed };
      continue;
    }
    if (deferred(p, key)) {
      out[p] = { ...out[p], [key]: declaredValue(key) };
      continue;
    }
    const own = o.own.get(p);
    if (own === undefined) {
      out[p] = { ...out[p], [key]: noDataValue(popValue, popRef, tb, ctx) };
      continue;
    }
    out[p] = { ...out[p], [key]: pulledValue(own, popValue, popRef, tb, o.read, ctx) };
  }
}

/**
 * The sensitivities of a pull `at(value)` of `own` to the read values `own.sensitivities` names, each a §8.1 secant over
 * the read's own spread within its declared range (the own value moved by its sensitivity times the read's shift), with
 * their part of the variance (each × the read's total spread), on the result `key`'s scale (R96). A read `read` lacks:
 * the secant's limit, the derivative.
 */
const readSecants = (own: Own, at: (value: number) => number, read: ReadValue, f0: number, key0: EntryKey): { sensitivities: Record<ValueRef, number>; readVar: number } => {
  const scale = scaleOf(declarationOf(key0), f0);
  const sensitivities: Record<ValueRef, number> = {};
  let readVar = 0;
  for (const [ref, s] of Object.entries(own.sensitivities ?? {}) as [ValueRef, number][]) {
    const [profile, key] = [ref.slice(0, ref.indexOf('|')), ref.slice(ref.indexOf('|') + 1)] as [ProfileId, EntryKey];
    const rv = read(profile, key);
    const x = numberOf(rv);
    const sens =
      rv !== undefined && x !== undefined
        ? secantOf((by) => at(own.value + s * by), x, rv.own, key, f0, scale)
        : s * secantOf((by) => at(own.value + by), own.value, 0, undefined, f0, scale);
    if (sens === 0 || !Number.isFinite(sens)) continue;
    sensitivities[ref] = sens;
    if (rv !== undefined) readVar += (sens * rv.total) ** 2;
  }
  return { sensitivities, readVar };
};

/**
 * `own` pulled toward its parent (`tShrink`, R65): its value, `own` the pulled spread, the sensitivity to the parent and
 * to every read value `own.sensitivities` names (each a §8.1 secant over the read's own spread), `total` by the chain.
 */
export const pulledValue = (own: Own, parent: ProfileValue, parentRef: ValueRef, tb: number, read: ReadValue, ctx: EstimatorCtx, df?: number): ProfileValue => {
  const nu = ctx.hyper.nu;
  const pv = numberOf(parent) as number;
  const at = (mean: number, value = own.value) => tShrink({ value, se: own.se }, { mean, tauBetween: tb }, nu);
  const p = at(pv);
  // the pulled value is its parent's entry (the population's same key): the result's scale is that entry's (R96)
  const parentKey = parentRef.slice(parentRef.indexOf('|') + 1) as EntryKey;
  const sensitivities: Record<ValueRef, number> = { [parentRef]: secantOf((by) => at(pv + by).value, pv, parent.own, parentKey, p.value, scaleOf(declarationOf(parentKey), p.value)) };
  const reads = readSecants(own, (value) => at(pv, value).value, read, p.value, parentKey);
  for (const [ref, sens] of Object.entries(reads.sensitivities) as [ValueRef, number][]) sensitivities[ref] = (sensitivities[ref] ?? 0) + sens;
  const total = Math.sqrt(p.sd * p.sd + ((sensitivities[parentRef] as number) * parent.total) ** 2 + reads.readVar);
  return learned(p.value, total, p.sd, { ctx, sessions: own.sessions, sensitivities, ...(df !== undefined && { df }) });
};

/** `own` pulled toward a zero point `zero` (exact: no spread, no sensitivity of its own), its read values' sensitivities §8.1 secants. */
export const pulledToZero = (own: Own, zero: number, tb: number, read: ReadValue, ctx: EstimatorCtx, df: number, key: EntryKey): ProfileValue => {
  const nu = ctx.hyper.nu;
  const at = (value: number) => tShrink({ value, se: own.se }, { mean: zero, tauBetween: tb }, nu);
  const p = at(own.value);
  const { sensitivities, readVar } = readSecants(own, (value) => at(value).value, read, p.value, key);
  return learned(p.value, Math.sqrt(p.sd * p.sd + readVar), p.sd, { ctx, sessions: own.sessions, sensitivities, df });
};

/** A spread's own data-only value from sessions' values `y ± √v` about a common mean (`tauPosterior`, wide log prior about the declared default). */
export const ownSpread = (groups: readonly { y: number; v: number }[], key: EntryKey): { value: number; se: number } | null => {
  if (groups.length < 2) return null;
  const d = declaredOf(key);
  const p = tauPosterior(groups, { logMean: Math.log(d.value), logSd: 2 }, 1201);
  return { value: p.median, se: (p.hi - p.lo) / (2 * Z95) };
};

// ---------------------------------------------------------------------------------------------------------------------
// Kind 1: a level per profile (round and session τ, R61), its value from its sessions

/** One session of one profile on the level's scale: `y ± √v`, its age weight, its round, its ref and `∂y / ∂` each read value. */
export type Group = { y: number; v: number; a: number; round: string; ref: SessionRef; dy: Record<ValueRef, number> };

/**
 * The normal nested marginal of one profile's sessions, `y_i = μ + u_round + u_session + e_i`, μ flat and integrated out,
 * an age weight `a` multiplying each session's precision: what `profileTaus` grids (as `pit-stop`'s).
 */
const nestedLogLik = (groups: readonly Group[]): ((lr: number, ls: number) => number) => {
  const rounds = new Map<string, Group[]>();
  for (const g of groups) rounds.set(g.round, [...(rounds.get(g.round) ?? []), g]);
  const byRound = [...rounds.values()].map((gs) => ({ gs, meanA: gs.reduce((s, g) => s + g.a, 0) / gs.length }));
  return (lr, ls) => {
    const tauR2 = Math.exp(2 * lr);
    const tauS2 = Math.exp(2 * ls);
    let logDet = 0;
    let quad = 0;
    let num = 0;
    let prec = 0;
    for (const { gs, meanA } of byRound) {
      const w = tauR2 / meanA;
      let sd = 0;
      let sdy = 0;
      let sdyy = 0;
      for (const g of gs) {
        const v = (g.v + tauS2) / g.a;
        logDet += Math.log(v);
        sd += 1 / v;
        sdy += g.y / v;
        sdyy += (g.y * g.y) / v;
      }
      const k = 1 + w * sd;
      logDet += Math.log(k);
      quad += sdyy - (w * sdy * sdy) / k;
      prec += sd / k;
      num += sdy / k;
    }
    return -0.5 * (logDet + Math.log(prec) + quad - (num * num) / prec);
  };
};

/** The weight of each session in the normal nested mean at τs `tauR`, `tauS` (∂ mean / ∂ y_i). */
const nestedWeights = (groups: readonly Group[], tauR: number, tauS: number): number[] => {
  const rounds = new Map<string, number[]>();
  groups.forEach((g, i) => rounds.set(g.round, [...(rounds.get(g.round) ?? []), i]));
  const w = new Array<number>(groups.length).fill(0);
  let prec = 0;
  for (const members of rounds.values()) {
    const meanA = members.reduce((s, i) => s + (groups[i] as Group).a, 0) / members.length;
    const wr = (tauR * tauR) / meanA;
    let sd = 0;
    for (const i of members) {
      const g = groups[i] as Group;
      sd += g.a / (g.v + tauS * tauS);
    }
    const k = 1 + wr * sd;
    for (const i of members) {
      const g = groups[i] as Group;
      w[i] = g.a / (g.v + tauS * tauS) / k;
    }
    prec += sd / k;
  }
  return w.map((x) => x / prec);
};

/** A level-scale mean and sd back in the entry's unit (logs: linearised at the value). */
const offScale = (log: boolean, m: number, sd: number): { value: number; se: number } => {
  if (!log) return { value: m, se: sd };
  const value = Math.exp(m);
  return { value, se: value * sd };
};

/**
 * One stage of a kind-1 entry (an AI driver population and its drivers, driver defaults and its persons, the tyre
 * population and its compounds): each profile's round and session τ through `profileTaus` toward the population's
 * (R61); each profile's own data-only value from its sessions (`perSessionPooled`, design §6) at its τs; the between
 * spread, the population's value (a root, shrunk toward its declared default) and each profile's pull toward it (R65);
 * a profile without data (or deferred) from its parent, its τs the population's (R61, R63).
 */
export function kind1Stage(o: {
  key: EntryKey;
  population: ProfileId;
  named: readonly ProfileId[];
  data: ReadonlyMap<ProfileId, readonly Group[]>;
  log: boolean;
  prior: ReadValue;
  read: ReadValue;
  ctx: EstimatorCtx;
  out: ProfileValues;
  /** A zero point the stage's profiles shrink toward instead of their population's value (R84: an AI driver's noise factor, 1). */
  zero?: number;
}): void {
  const { key, population: pop, ctx, out } = o;
  const nu = ctx.hyper.nu;
  const k = {
    tauRound: `${key}.tauRound`,
    tauSession: `${key}.tauSession`,
    tauRoundBetween: `${key}.tauRound.tauBetween`,
    tauSessionBetween: `${key}.tauSession.tauBetween`,
    between: `${key}.tauBetween`,
  };
  const withData = [...o.data.keys()].filter((p) => !deferred(p, key) && (o.data.get(p) as readonly Group[]).length > 0).sort();
  const popValues: Record<EntryKey, ProfileValue> = {};
  const own = new Map<ProfileId, Own & { df: number }>();
  let taus: ReturnType<typeof profileTaus> | null = null;
  if (withData.length === 0) {
    for (const key2 of [key, k.tauRound, k.tauSession, k.tauRoundBetween, k.tauSessionBetween, k.between]) popValues[key2] = declaredValue(key2);
  } else {
    taus = profileTaus(
      withData.map((id) => ({ id, logLik: nestedLogLik(o.data.get(id) as readonly Group[]) })),
      { round: logPrior(readOr(o.prior, pop, k.tauRound)), session: logPrior(readOr(o.prior, pop, k.tauSession)) },
      logPrior(readOr(o.prior, pop, k.tauRoundBetween)),
    );
    for (const id of withData) {
      const groups = o.data.get(id) as readonly Group[];
      const t = taus.byProfile[id] ?? taus.population;
      const est = perSessionPooled(
        { estimate: (g: Group) => ({ value: g.y, se: Math.sqrt(g.v) }) },
        groups.map((g) => ({ s: g, weight: g.a, round: g.round })),
        { mean: 0, sd: Number.POSITIVE_INFINITY },
        { session: fromPosterior(t.session), round: fromPosterior(t.round) },
        nu,
      );
      const back = offScale(o.log, est.value, est.spread);
      // ∂ own / ∂ read: each session's weight in the nested mean times its observation's sensitivity (math §8.1)
      const weights = nestedWeights(groups, t.round.median, t.session.median);
      const sensitivities: Record<ValueRef, number> = {};
      groups.forEach((g, i) => {
        for (const [ref, d] of Object.entries(g.dy) as [ValueRef, number][]) sensitivities[ref] = (sensitivities[ref] ?? 0) + (weights[i] as number) * d * (o.log ? back.value : 1);
      });
      own.set(id, { value: back.value, se: back.se, sessions: groups.map((g) => g.ref), sensitivities, df: Math.max(0, groups.length - 1) });
    }
    // the between spread about the parent: the population's value integrated out, a zero point subtracted
    const groups = withData.map((id) => {
      const w = own.get(id) as Own;
      return { y: w.value - (o.zero ?? 0), v: w.se * w.se };
    });
    const tbPost = tauPosterior(groups, logPrior(readOr(o.prior, pop, k.between)), 401, nu);
    const tb = tbPost.median;
    let sw = 0;
    let swy = 0;
    for (const g of groups) {
      const w = 1 / (g.v + tb * tb);
      sw += w;
      swy += w * g.y;
    }
    const root = declaredOf(key);
    const r = shrink(swy / sw, 1 / Math.sqrt(sw), root.value, root.spread);
    const sessions = withData.flatMap((id) => (own.get(id) as Own).sessions);
    popValues[key] = learned(r.value, r.spread, r.spread, { ctx, sessions });
    popValues[k.between] = tauOf(tbPost, ctx, sessions);
    popValues[k.tauRound] = tauOf(taus.population.round, ctx, sessions);
    popValues[k.tauSession] = tauOf(taus.population.session, ctx, sessions);
    popValues[k.tauRoundBetween] = tauOf(taus.spread, ctx, sessions);
    popValues[k.tauSessionBetween] = tauOf(taus.spread, ctx, sessions);
  }
  out[pop] = { ...out[pop], ...popValues };
  const popValue = popValues[key] as ProfileValue;
  const tb = numberOf(popValues[k.between]) as number;
  const popRef = refOf(pop, key);
  const noDataTaus = (): Record<EntryKey, ProfileValue> => ({
    [k.tauRound]: noDataTauOf(popValues[k.tauRound] as ProfileValue, refOf(pop, k.tauRound), popValues[k.tauRoundBetween] as ProfileValue, ctx),
    [k.tauSession]: noDataTauOf(popValues[k.tauSession] as ProfileValue, refOf(pop, k.tauSession), popValues[k.tauSessionBetween] as ProfileValue, ctx),
  });
  for (const id of o.named) {
    if (id === pop) continue;
    if (deferred(id, key)) {
      out[id] = { ...out[id], [key]: declaredValue(key), ...noDataTaus() };
      continue;
    }
    const w = own.get(id);
    if (w === undefined || taus === null) {
      const none = o.zero === undefined ? noDataValue(popValue, popRef, tb, ctx) : learned(o.zero, tb, tb, { ctx, sessions: [], noData: true, df: 0 });
      out[id] = { ...out[id], [key]: none, ...noDataTaus() };
      continue;
    }
    const t = taus.byProfile[id] ?? taus.population;
    out[id] = {
      ...out[id],
      [key]: o.zero === undefined ? pulledValue(w, popValue, popRef, tb, o.read, ctx, w.df) : pulledToZero(w, o.zero, tb, o.read, ctx, w.df, key),
      [k.tauRound]: tauOf(t.round, ctx, w.sessions),
      [k.tauSession]: tauOf(t.session, ctx, w.sessions),
    };
  }
}

/** A τ prior's posterior with no data (the prior itself): for a stage's population before any profile has data. */
export const priorOnly = priorPosterior;

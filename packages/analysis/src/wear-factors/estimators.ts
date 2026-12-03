// `wear-factors`' estimators (race model Plan 2 E12; math §2.2, §3.2, §4.2, §4.3, §8.1; design §8 "wear"; R31, R36,
// R42, R44, R46, R49, R57, R60, R61, R63, R65, R68; E12 Q1 (a), Q2 (c); C31, C62a, C86). One statistic for all
// (`measureWear`, quick: the raw wear laps per session, no read value, C31); the chain:
// - `lap-noise` (`.lapNoise`, kind 1, driver role): one lap's log wear around its own session's centre for that driver
//   and compound; reads nothing;
// - `tyre` (`.tyre`, kind 2): the AI field's wear against 70 / usableLife over every track, per compound;
// - `track-correction` (`.trackCorrection`, kind 2): the AI field on one track against the tyre factor;
// - `track-correction-<id>` (`.trackCorrection.<id>`, kind 1, the field's level; 7 and 8 deferred, R31): the AI field
//   on one track and compound against the tyre factor;
// - `driver` (`.driver`, kind 1, driver role): the driver against the leave-one-out field of its session and compound.
// Every observation subtracts the learned factors the wear formula holds for the lap (R44) and takes its variance from
// the read lap noise (E12 Q1 (a)). Per stage (the field; AI drivers, then persons with those fixed: the cut, R60)
// `estimate`:
// 1. per profile its sessions on the level's scale (logs); a kind-1 entry pooled through `perSessionPooled` with each
//    profile's round and session τ from `profileTaus`, pulled toward its population's (R61); a kind-2 entry by its
//    sessions' precisions (it learns no τ);
// 2. the between spread `<key>.tauBetween` of the profiles around their parents, and the population's value from its
//    profiles' data-only values (a root: its current value, else its declared default);
// 3. each profile pulled toward its parent through `tShrink` (Student-t, R65); a profile the session names without data
//    of its own is exactly its parent ± its between spread (C86, R63); a deferred one keeps its declared default (R57).
import { isDeferred, known, type EntryDeclaration, type EntryKey, type ParentRef, type ProfileId, type ProfileKind, type ProfileValue, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { noDataTauValue, perSessionPooled, profileTaus, shrink, tauPosterior, tauValue, tShrink, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { compoundObs, driverObs, noiseObs, overallObs, refOf, tyreObs, type SessionObs, type Stage } from './observations.ts';
import { combineWear, compoundKey, discountWear, DRIVER_KEY, measureWear, NOISE_KEY, OVERALL_KEY, SLICK_CODES, subtractWear, TYRE_KEY, type SessionWear, type WearStat } from './wear.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Ids and parents

const UNIT = 'wear-factors';
const VERSION = 1;

const ID = {
  lapNoise: 'wear-factors.lap-noise',
  tyre: 'wear-factors.tyre',
  overall: 'wear-factors.track-correction',
  compound: (c: number): string => `wear-factors.track-correction-${c}`,
  driver: 'wear-factors.driver',
} as const;

const AI_POPULATION = 'driver:ai-population';
const DRIVER_DEFAULTS = 'driver:defaults';
const TYRE_POPULATION = 'tyre:population';
const TRACK_POPULATION = 'track:population';

/** What a profile's value shrinks toward (the estimator's `parents`, applied exactly): its population, a zero point, or another value of its own profile. */
type ParentOf = { kind: 'population' } | { kind: 'zero'; value: number } | { kind: 'own'; key: EntryKey };

/** One stage of an estimator: the profiles it fits together, their population (a root) and their parent. */
type StageSpec = { stage: Stage; population: ProfileId; parent: ParentOf };

type Spec = {
  id: string;
  key: EntryKey;
  /** Kind 1: a term with its own level (each profile's τs); kind 2: a value inside one (no τ). */
  levelled: boolean;
  isolatedBy: string;
  reads: readonly string[];
  subtracts: readonly EntryKey[];
  parents: Partial<Record<ProfileKind, ParentRef>>;
  stages: readonly StageSpec[];
  /** Every profile of `stage` the session names (data or none). */
  named(s: SessionWear, stage: Stage): readonly ProfileId[];
  observations(s: SessionWear, read: ReadValue): readonly SessionObs[];
};

const driverNamed = (s: SessionWear, stage: Stage): ProfileId[] => s.drivers.filter((d) => d.role === stage).map((d) => d.profile);

const DRIVER_PARENTS = (key: EntryKey, ai: ParentRef): Partial<Record<ProfileKind, ParentRef>> => ({
  aiDriver: ai,
  person: { profile: DRIVER_DEFAULTS, key },
  aiPopulation: null,
  driverDefaults: null,
});

const SPECS: readonly Spec[] = [
  {
    id: ID.lapNoise,
    key: NOISE_KEY,
    levelled: true,
    isolatedBy: "one lap's log wear (mean of four corners) around its own session's centre for that driver and compound, pooled over the compounds it ran; a session with one such lap gives none",
    reads: [],
    subtracts: [],
    parents: DRIVER_PARENTS(NOISE_KEY, { profile: AI_POPULATION, key: NOISE_KEY }),
    stages: [
      { stage: 'ai', population: AI_POPULATION, parent: { kind: 'population' } },
      { stage: 'human', population: DRIVER_DEFAULTS, parent: { kind: 'population' } },
    ],
    named: driverNamed,
    observations: (s) => noiseObs(s),
  },
  {
    id: ID.tyre,
    key: TYRE_KEY,
    levelled: false,
    isolatedBy: "the AI field's wear (mean of four corners, telemetry) against the game's rate 70 / usableLife over every track, per actual compound, the drivers' learned factors subtracted",
    reads: [ID.lapNoise],
    subtracts: [DRIVER_KEY],
    parents: { slick: { profile: TYRE_POPULATION, key: TYRE_KEY }, inter: null, wet: null, tyrePopulation: null },
    stages: [{ stage: 'field', population: TYRE_POPULATION, parent: { kind: 'population' } }],
    named: (s) => s.tyres.map(([, p]) => p),
    observations: tyreObs,
  },
  {
    id: ID.overall,
    key: OVERALL_KEY,
    levelled: false,
    isolatedBy: "the AI field's wear on one track against the tyre factor of each lap's compound (and the game's rate), over every slick, the drivers' learned factors subtracted",
    reads: [ID.tyre, ID.lapNoise],
    subtracts: [DRIVER_KEY],
    parents: { track: { zeroPoint: 'track-wear-1' }, trackPopulation: null },
    stages: [{ stage: 'field', population: TRACK_POPULATION, parent: { kind: 'zero', value: 1 } }],
    named: (s) => (s.track === null ? [] : [s.track]),
    observations: overallObs,
  },
  ...SLICK_CODES.map(
    (c): Spec => ({
      id: ID.compound(c),
      key: compoundKey(c),
      levelled: true,
      isolatedBy: `the AI field's wear on one track on compound ${c} against its tyre factor (and the game's rate), the drivers' learned factors subtracted: the field's wear level per compound`,
      reads: [ID.overall, ID.lapNoise],
      subtracts: [TYRE_KEY, DRIVER_KEY],
      parents: { track: { profile: 'self', key: OVERALL_KEY }, trackPopulation: null },
      stages: [{ stage: 'field', population: TRACK_POPULATION, parent: { kind: 'own', key: OVERALL_KEY } }],
      named: (s) => (s.track === null ? [] : [s.track]),
      observations: compoundObs(c),
    }),
  ),
  {
    id: ID.driver,
    key: DRIVER_KEY,
    levelled: true,
    isolatedBy:
      "the driver role's wear against the leave-one-out field of its session and compound (each other car's lap against its full learned prediction; AI-driven laps only for an AI driver, R46); R36: from wear data, never from the lap-time slope",
    reads: [ID.tyre, ...SLICK_CODES.map(ID.compound), ID.lapNoise],
    subtracts: [],
    parents: DRIVER_PARENTS(DRIVER_KEY, { zeroPoint: 'ai-wear-1' }),
    stages: [
      { stage: 'ai', population: AI_POPULATION, parent: { kind: 'zero', value: 1 } },
      { stage: 'human', population: DRIVER_DEFAULTS, parent: { kind: 'population' } },
    ],
    named: driverNamed,
    observations: driverObs,
  },
];

// ---------------------------------------------------------------------------------------------------------------------
// Values

const Z95 = 1.959963984540054;
/** A flat prior: the data alone. */
const FLAT = { mean: 0, sd: Number.POSITIVE_INFINITY };

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

const declaredOf = (key: EntryKey): { value: number; spread: number } => {
  const d: EntryDeclaration | undefined = entryOf(key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`wear-factors: ${key} has no declared number`);
  return { value: d.declared.value.value, spread: d.declared.spread };
};

/** A positive value ± spread as a log-normal prior on it (a τ's). */
const logPrior = (v: DeepReadonly<ProfileValue> | undefined, fallback: { value: number; spread: number }): TauPrior => {
  const value = numberOf(v) ?? fallback.value;
  const spread = v === undefined ? fallback.spread : v.total;
  // numerics only: a log-normal needs a positive sd
  return { logMean: Math.log(value), logSd: Math.max(Math.sqrt(Math.log1p((spread / value) ** 2)), 1e-3) };
};

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
const fromPosterior = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: Math.max((Math.log(p.hi) - Math.log(p.lo)) / (2 * Z95), 1e-6) });

/** A log-normal prior as a τ posterior (no data: the prior itself). */
const asPosterior = (p: TauPrior): TauPosterior => ({ median: Math.exp(p.logMean), lo: Math.exp(p.logMean - Z95 * p.logSd), hi: Math.exp(p.logMean + Z95 * p.logSd) });

const value = (x: number, total: number, own: number, o: { ctx: EstimatorCtx; df?: number; sensitivities?: Record<ValueRef, number>; sessions?: readonly SessionRef[]; noData?: boolean }): ProfileValue => ({
  value: known(x, 0),
  total,
  own,
  df: o.df ?? 0,
  spreadKind: 'parameter',
  sensitivities: o.sensitivities ?? {},
  source: {
    kind: 'learned',
    sessions: (o.sessions ?? []).map((ref) => ({ ref, stats: '' })),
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

// ---------------------------------------------------------------------------------------------------------------------
// One profile's sessions on the level's scale

/** One session of one profile: `y ± √v` (logs), its age weight, its round and its derivatives in the values it read. */
type Group = { y: number; v: number; a: number; round: string; dy: Readonly<Record<ValueRef, number>>; dv: Readonly<Record<ValueRef, number>> };
type ProfileData = { groups: Group[]; sessions: SessionRef[] };
type Taus = { round: TauPosterior; session: TauPosterior };

/**
 * The normal nested marginal of one profile's sessions, `y_i = μ + u_round + u_session + e_i`, μ flat and integrated out,
 * an age weight `a` multiplying each session's precision: what `profileTaus` grids.
 */
const nestedLogLik = (groups: readonly Group[]): ((lr: number, ls: number) => number) => (lr, ls) => {
  const r = nested(groups, Math.exp(lr), Math.exp(ls));
  return -0.5 * (r.logDet + Math.log(r.prec) + r.quad - (r.num * r.num) / r.prec);
};

/** The nested model's sums at τs `tauR`, `tauS`: its GLS mean is `num / prec`, its variance `1 / prec`. */
function nested(groups: readonly Group[], tauR: number, tauS: number): { logDet: number; quad: number; num: number; prec: number } {
  const rounds = new Map<string, Group[]>();
  for (const g of groups) rounds.set(g.round, [...(rounds.get(g.round) ?? []), g]);
  let logDet = 0;
  let quad = 0;
  let num = 0;
  let prec = 0;
  for (const gs of rounds.values()) {
    const meanA = gs.reduce((s, g) => s + g.a, 0) / gs.length;
    const w = (tauR * tauR) / meanA;
    let sd = 0;
    let sdy = 0;
    let sdyy = 0;
    for (const g of gs) {
      const v = (g.v + tauS * tauS) / g.a;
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
  return { logDet, quad, num, prec };
}

/** The level-scale mean and sd back in the entry's unit (logs, linearised at the value). */
const offScale = (m: number, sd: number): { value: number; se: number } => {
  const x = Math.exp(m);
  return { value: x, se: x * sd };
};

/** The GLS mean of `groups` at fixed τs in the entry's unit: kind 2's own value (τs 0), and every secant's. */
const glsValue = (groups: readonly Group[], tau: { round: number; session: number }): { value: number; se: number } => {
  const r = nested(groups, tau.round, tau.session);
  return offScale(r.num / r.prec, 1 / Math.sqrt(r.prec));
};

/** One profile's data-only value in the entry's unit (flat prior): kind 1 pooled with its τs (`perSessionPooled`, design §6), kind 2 by precision. */
const ownValue = (spec: Spec, groups: readonly Group[], taus: Taus | null, nu: number): { value: number; se: number } => {
  if (!spec.levelled || taus === null) return glsValue(groups, { round: 0, session: 0 });
  const est = perSessionPooled(
    { estimate: (g: Group) => ({ value: g.y, se: Math.sqrt(g.v) }) },
    groups.map((g) => ({ s: g, weight: g.a, round: g.round })),
    FLAT,
    { session: fromPosterior(taus.session), round: fromPosterior(taus.round) },
    nu,
  );
  return offScale(est.value, est.spread);
};

/** Every profile `stage` names in `s` and each one's sessions with data. */
function stageData(spec: Spec, s: WearStat, stage: Stage, read: ReadValue): { named: ProfileId[]; data: Map<ProfileId, ProfileData> } {
  const named = new Set<ProfileId>();
  const data = new Map<ProfileId, ProfileData>();
  for (const session of s) {
    for (const p of spec.named(session, stage)) named.add(p);
    if (!(session.weight > 0)) continue;
    for (const o of spec.observations(session, read)) {
      if (o.stage !== stage || isDeferred(entryOf(spec.key) as EntryDeclaration, o.profile, spec.key)) continue;
      named.add(o.profile);
      let d = data.get(o.profile);
      if (d === undefined) {
        d = { groups: [], sessions: [] };
        data.set(o.profile, d);
      }
      d.groups.push({ y: o.y, v: o.v, a: session.weight, round: session.round, dy: o.dy, dv: o.dv });
      d.sessions.push(session.ref);
    }
  }
  return { named: [...named].sort(), data };
}

/** The profile and key of a value reference. */
const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => [ref.slice(0, ref.indexOf('|')), ref.slice(ref.indexOf('|') + 1)];

/** `groups` with every read value `ref` moved by `by` (its derivatives `dy`, `dv`, linear: the observations are). */
const shifted = (groups: readonly Group[], ref: ValueRef, by: number): Group[] =>
  groups.map((g) => ({ ...g, y: g.y + by * (g.dy[ref] ?? 0), v: Math.max(g.v + by * (g.dv[ref] ?? 0), Number.MIN_VALUE) }));

// ---------------------------------------------------------------------------------------------------------------------
// The estimate

/** The fit of one stage: its population's value, its between spread, its profiles' values (written into `out`). */
function estimateStage(spec: Spec, st: StageSpec, s: WearStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx, out: ProfileValues): void {
  const key = spec.key;
  const nu = ctx.hyper.nu;
  const entry = entryOf(key) as EntryDeclaration;
  const { named, data } = stageData(spec, s, st.stage, read);
  const pop = st.population;
  const withData = [...data.keys()].sort();

  // 1. each profile's round and session τ, pulled toward the population's (R61; kind 1 only)
  let taus: { population: Taus; spread: TauPosterior; byProfile: Record<ProfileId, Taus> } | null = null;
  if (spec.levelled) {
    const tauR = logPrior(prior(pop, `${key}.tauRound`), declaredOf(`${key}.tauRound`));
    const tauS = logPrior(prior(pop, `${key}.tauSession`), declaredOf(`${key}.tauSession`));
    const spread = logPrior(prior(pop, `${key}.tauSession.tauBetween`), declaredOf(`${key}.tauSession.tauBetween`));
    taus =
      withData.length === 0
        ? { population: { round: asPosterior(tauR), session: asPosterior(tauS) }, spread: asPosterior(spread), byProfile: {} }
        : profileTaus(
            withData.map((id) => ({ id, logLik: nestedLogLik((data.get(id) as ProfileData).groups) })),
            { round: tauR, session: tauS },
            spread,
          );
  }
  const tausOf = (id: ProfileId): Taus | null => (taus === null ? null : (taus.byProfile[id] ?? taus.population));

  // the parent of a profile: its value and spread, and the reference a sensitivity names (none for a zero point)
  const parentOf = (id: ProfileId, population: { value: number; sd: number }): { value: number; total: number; own: number; ref: ValueRef | null } => {
    switch (st.parent.kind) {
      case 'population':
        return { value: population.value, total: population.sd, own: population.sd, ref: refOf(pop, key) };
      case 'zero':
        return { value: st.parent.value, total: 0, own: 0, ref: null };
      case 'own': {
        const v = read(id, st.parent.key);
        const x = numberOf(v);
        if (v === undefined || x === undefined) throw new Error(`wear-factors: no learned ${st.parent.key} for ${id}`);
        return { value: x, total: v.total, own: v.own, ref: refOf(id, st.parent.key) };
      }
    }
  };

  // 2. each profile's data-only value; the between spread around the parents; the population's value (a root)
  const own = new Map<ProfileId, { value: number; se: number }>();
  for (const id of withData) own.set(id, ownValue(spec, (data.get(id) as ProfileData).groups, tausOf(id), nu));
  const tbPrior = logPrior(prior(pop, `${key}.tauBetween`), declaredOf(`${key}.tauBetween`));
  // the population parent is integrated out by `tauPosterior` (μ flat); a zero point or an own value is subtracted
  const deviation = (id: ProfileId): number => {
    const o = own.get(id) as { value: number };
    return st.parent.kind === 'population' ? o.value : o.value - parentOf(id, { value: 0, sd: 0 }).value;
  };
  const groups = withData.map((id) => ({ y: deviation(id), v: (own.get(id) as { se: number }).se ** 2 }));
  const tbPost: TauPosterior = groups.length === 0 ? asPosterior(tbPrior) : tauPosterior(groups, tbPrior, 401, nu);
  const tb = tbPost.median;
  const root = (() => {
    const v = prior(pop, key);
    const x = numberOf(v);
    return v === undefined || x === undefined ? declaredOf(key) : { value: x, spread: v.total };
  })();
  const population = (() => {
    if (withData.length === 0) return { value: root.value, sd: root.spread };
    let sw = 0;
    let swy = 0;
    for (const id of withData) {
      const o = own.get(id) as { value: number; se: number };
      const w = 1 / (o.se * o.se + tb * tb);
      sw += w;
      swy += w * o.value;
    }
    const r = shrink(swy / sw, 1 / Math.sqrt(sw), root.value, root.spread);
    return { value: r.value, sd: r.spread };
  })();
  const popSessions = withData.flatMap((id) => (data.get(id) as ProfileData).sessions);
  out[pop] = {
    ...out[pop],
    [key]: value(population.value, population.sd, population.sd, { ctx, sessions: popSessions, ...(withData.length === 0 && { noData: true }) }),
    [`${key}.tauBetween`]: tauValue(tbPost, ctx),
    ...(taus !== null && {
      [`${key}.tauRound`]: tauValue(taus.population.round, ctx),
      [`${key}.tauSession`]: tauValue(taus.population.session, ctx),
      [`${key}.tauRound.tauBetween`]: tauValue(taus.spread, ctx),
      [`${key}.tauSession.tauBetween`]: tauValue(taus.spread, ctx),
    }),
  };

  // 3. each profile pulled toward its parent (R65); without data exactly its parent ± its between spread (C86)
  for (const id of named) {
    if (id === pop) continue;
    if (isDeferred(entry, id, key)) {
      // R31, R57: a deferred value never moves
      const d = declaredOf(key);
      out[id] = { ...out[id], [key]: value(d.value, d.spread, d.spread, { ctx, noData: true }) };
      continue;
    }
    const t = tausOf(id);
    // a profile without data: its population's τs widened by the spread of log τ between profiles (R61, C86)
    const levelTaus =
      taus === null || t === null
        ? {}
        : taus.byProfile[id] === undefined
          ? {
              [`${key}.tauRound`]: noDataTauValue(taus.population.round, taus.spread, ctx, refOf(pop, `${key}.tauRound`)),
              [`${key}.tauSession`]: noDataTauValue(taus.population.session, taus.spread, ctx, refOf(pop, `${key}.tauSession`)),
            }
          : { [`${key}.tauRound`]: tauValue(t.round, ctx), [`${key}.tauSession`]: tauValue(t.session, ctx) };
    const parent = parentOf(id, population);
    const o = own.get(id);
    if (o === undefined) {
      const sens = parent.ref === null ? {} : { [parent.ref]: 1 };
      out[id] = { ...out[id], [key]: value(parent.value, Math.hypot(tb, parent.total), tb, { ctx, sensitivities: sens, noData: true }), ...levelTaus };
      continue;
    }
    const d = data.get(id) as ProfileData;
    const pulled = (x: { value: number; se: number }, mean: number) => tShrink(x, { mean, tauBetween: tb }, nu);
    const p = pulled(o, parent.value);
    const sensitivities: Record<ValueRef, number> = {};
    let variance = p.sd * p.sd;
    // the sensitivities (math §8.1): central secants, each step the read value's own spread
    if (parent.ref !== null) {
      const h = parent.own > 0 ? parent.own : 1e-6 * Math.max(1, Math.abs(parent.value));
      const sens = (pulled(o, parent.value + h).value - pulled(o, parent.value - h).value) / (2 * h);
      sensitivities[parent.ref] = sens;
      variance += (sens * parent.total) ** 2;
    }
    // a read value moves each session's observation linearly (dy, dv): the GLS mean at the profile's τs, pulled
    const at = t === null ? { round: 0, session: 0 } : { round: t.round.median, session: t.session.median };
    const refs = new Set<ValueRef>();
    for (const g of d.groups) for (const r of [...Object.keys(g.dy), ...Object.keys(g.dv)] as ValueRef[]) refs.add(r);
    for (const r of [...refs].sort()) {
      const [rp, rk] = splitRef(r);
      const rv = read(rp, rk);
      const x = numberOf(rv);
      if (rv === undefined || x === undefined) continue;
      const h = rv.own > 0 ? rv.own : 1e-6 * Math.max(1, Math.abs(x));
      const f = (by: number): number => pulled(glsValue(shifted(d.groups, r, by), at), parent.value).value;
      const sens = (f(h) - f(-h)) / (2 * h);
      if (sens === 0) continue;
      sensitivities[r] = sens;
      variance += (sens * rv.total) ** 2;
    }
    out[id] = { ...out[id], [key]: value(p.value, Math.sqrt(variance), p.sd, { ctx, sensitivities, sessions: d.sessions, df: Math.max(0, d.groups.length - 1) }), ...levelTaus };
  }
}

/** R68, review M1: one setting group's data-only estimate (flat prior, no parent, no tShrink), a kind-1 entry's τs as given. */
function estimateGroup(spec: Spec, s: WearStat, read: ReadValue, taus: Record<ValueRef, { round: number; session: number }>, ctx: EstimatorCtx) {
  const values: Record<ValueRef, { value: number; se: number }> = {};
  const nu = ctx.hyper.nu;
  // a τ given for the value, else the profile's learned one, else its population's
  const tauAt = (id: ProfileId, pop: ProfileId, suffix: 'tauRound' | 'tauSession'): number => {
    const k = `${spec.key}.${suffix}`;
    return numberOf(read(id, k)) ?? numberOf(read(pop, k)) ?? declaredOf(k).value;
  };
  for (const st of spec.stages) {
    const { data } = stageData(spec, s, st.stage, read);
    for (const [id, d] of [...data].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))) {
      const ref = refOf(id, spec.key);
      // kind 2 learns no τ (its sessions by precision)
      const given = spec.levelled ? (taus[ref] ?? { round: tauAt(id, st.population, 'tauRound'), session: tauAt(id, st.population, 'tauSession') }) : null;
      const t: Taus | null = given === null ? null : { round: { median: given.round, lo: given.round, hi: given.round }, session: { median: given.session, lo: given.session, hi: given.session } };
      values[ref] = ownValue(spec, d.groups, t, nu);
    }
  }
  return { values, blocks: [], rates: {} };
}

/** The estimator of `spec` (C62a): parents per entry keys §3. */
function wearEstimator(spec: Spec): Estimator<WearStat> {
  const key = spec.key;
  return {
    id: spec.id,
    unit: UNIT,
    entries: [key],
    isolatedBy: spec.isolatedBy,
    reads: spec.reads,
    ...(spec.subtracts.length > 0 && { subtracts: spec.subtracts }),
    kind: 'quick',
    version: VERSION,
    parents: { [key]: spec.parents },
    measure: (slice: DeepReadonly<SessionSlice>) => measureWear(slice),
    empty: [],
    combine: combineWear,
    subtract: subtractWear,
    discount: discountWear,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      // the field, or AI drivers then persons with the AI stage fixed (the cut): the stages read nothing of each other
      for (const st of spec.stages) estimateStage(spec, st, s, prior, read, ctx, out);
      return out;
    },
    estimateGroup: (s, read, taus, ctx) => estimateGroup(spec, s, read, taus, ctx),
    fromValue: () => [],
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      const entry = entryOf(key) as EntryDeclaration;
      for (const session of s) {
        for (const o of spec.observations(session, read)) {
          if (isDeferred(entry, o.profile, key)) continue;
          // in the entry's unit (review F2): the level-scale mean linearised at the value
          const x = Math.exp(o.y);
          const sensitivities: Record<ValueRef, number> = {};
          for (const [r, d] of Object.entries(o.dy) as [ValueRef, number][]) sensitivities[r] = x * d;
          values[refOf(o.profile, key)] = { kind: 'normal', value: x, variance: x * x * o.v, df: o.df, sensitivities };
        }
      }
      return { values, blocks: [] };
    },
  };
}

/** The unit's estimators, one per entry (C62a), in chain order: the lap noise first, the driver's factor last. */
export const WEAR_FACTORS_ESTIMATORS: readonly Estimator<unknown>[] = SPECS.map((spec) => wearEstimator(spec) as Estimator<unknown>);

export { greenWearPct, type WearRoles } from './wear.ts';

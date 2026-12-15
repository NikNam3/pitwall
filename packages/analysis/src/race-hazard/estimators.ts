// `race-hazard`'s estimators (race model Plan 2 E15; math §2.6, §3.2, §4.3, §8.2; R43, R61, R62, R63, R65, R68; C31,
// C62a; supervisor rulings Q1–Q3): the SC and VSC hazards as counts over race laps (levels on the log-rate, R43) and
// their durations in laps (robust per session, levels in logs, R62), each track pulled toward the track population.
//
// Per estimate: each track's round and session τ through `profileTaus` toward the population's (R61), from its nested
// levels' marginal likelihood (`levels.ts`); each track's own data-only value (the hazard's likelihood on a log-rate
// grid; a duration's sessions pooled at those τs); the between-tracks spread `<key>.tauBetween` from the own values
// (`tauPosterior`); the population's value from its declared default and the own values (`tUpdate`, Student-t between
// tracks); each track's value pulled toward the population's (Student-t, R65: on the grid for a hazard, `tShrink` for a
// duration). A track with no data of its own is its parent ± its between spread (R63). The statistic is the list of
// each session's raw counts or durations (C31: no read value); track values are unweighted (R16: `discount` is the
// identity).
import { known, type EntryDeclaration, type EntryKey, type ParentRef, type ProfileId, type ProfileKind, type ProfileValue, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { ALL_ENTRIES, entryOf } from '../shared/entries/index.ts';
import { noDataTauValue, profileTaus, robust, storedTau, tauPosterior, tauValue, tShrink, tUpdate, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { dropTail } from '../shared/estimation/matrix.ts';
import { logStudent } from '../shared/estimation/quadrature.ts';
import { declarationOf, scaleOf, secantOf } from '../shared/refine/secant.ts';
import { levelState, moments, nestedLaplace, thetaLogLik, type LevelObs, type LevelRounds, type LevelState } from './levels.ts';
import { RACE_HAZARD_PACE_ESTIMATORS } from './pace.ts';
import { racePeriods } from './periods.ts';

const UNIT = 'race-hazard';
const POPULATION: ProfileId = 'track:population';
const VERSION = 1;

/** The hazard's and the scatter's log-rate grid. */
const GRID = 801;
/** The grid spans the data's and the parent's log-rate ± this many log units, widened by 4 level spreads. */
const GRID_REACH = 4;
/** `tauPosterior`'s grid points. */
const TAU_GRID = 1201;

// ---------------------------------------------------------------------------------------------------------------------
// The statistics

/** One session's counts of one kind of period over its race laps (exposure 0: the session concerns the track, teaches nothing). */
export type RateRecord = { profile: ProfileId; ref: SessionRef; round: string; events: number; exposure: number };
/** One session's durations of one kind of period, in whole laps (none: the session concerns the track, teaches nothing). */
export type DurationRecord = { profile: ProfileId; ref: SessionRef; round: string; durations: readonly number[] };

/** Records concatenated in order (C31: raw per-session values, so `combine`, `subtract` and the folds are exact). */
const listFamily = <R>() => ({
  empty: [] as readonly R[],
  combine: (a: readonly R[], b: readonly R[]): readonly R[] => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a: readonly R[], b: readonly R[]): readonly R[] => dropTail(a, b),
  // R16: track values are unweighted; the runner still calls it (M7a)
  discount: (s: readonly R[]): readonly R[] => s,
});


// ---------------------------------------------------------------------------------------------------------------------
// Values

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

const numberOf = (v: ProfileValue | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** An entry's declared default (`value ± spread`); every `race-hazard` entry declares one. */
const declaredOf = (key: EntryKey): { value: number; spread: number; note: string } => {
  const d = entryOf(key)?.declared;
  if (d === undefined || !('value' in d) || !d.value.known) throw new Error(`race-hazard: ${key} has no declared default`);
  return { value: d.value.value, spread: d.spread, note: d.from.note };
};

const declaredValue = (key: EntryKey): ProfileValue => {
  const d = declaredOf(key);
  return { value: known(d.value, 0), total: d.spread, own: d.spread, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'declared', from: d.note }, stale: false };
};

/** A value read from `read`, else its declared default. */
const readOr = (read: ReadValue, profile: ProfileId, key: EntryKey): { value: number; total: number } => {
  const v = read(profile, key);
  const x = numberOf(v);
  if (v !== undefined && x !== undefined) return { value: x, total: v.total };
  const d = declaredOf(key);
  return { value: d.value, total: d.spread };
};

/** A spread's value ± its spread as a log-normal prior (math §4.3). */
const tauPriorOf = (v: { value: number; total: number }): TauPrior => ({ logMean: Math.log(v.value), logSd: Math.max(v.total / v.value, 1e-3) });

const learned = (value: number, total: number, own: number, o: { ctx: EstimatorCtx; sessions: readonly SessionRef[]; sensitivities?: Record<ValueRef, number>; noData?: boolean }): ProfileValue => ({
  value: known(value, 0),
  total,
  own,
  df: o.sessions.length,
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

/** A τ's posterior as a value (the one stored form, `tauValue`), learned from `sessions`. */
const tauOf = (t: TauPosterior, ctx: EstimatorCtx, sessions: readonly SessionRef[]): ProfileValue => tauValue(t, ctx, { sessions, df: sessions.length });

/** R61: a level τ with no data of its own: its parent (the population's same key) widened by the spread of log τ. */
const noDataTauOf = (parent: ProfileValue, between: ProfileValue, key: EntryKey, ctx: EstimatorCtx): ProfileValue =>
  noDataTauValue(storedTau({ value: numberOf(parent) as number, total: parent.total }), storedTau({ value: numberOf(between) as number, total: between.total }), ctx, refOf(POPULATION, key));

/** R63: a value with no data of its own: its parent (the population's same key) ± its between spread. */
const noDataValue = (parent: ProfileValue, between: number, key: EntryKey, ctx: EstimatorCtx): ProfileValue => {
  const p = numberOf(parent) as number;
  return learned(p, Math.hypot(between, parent.total), between, { ctx, sessions: [], sensitivities: { [refOf(POPULATION, key)]: 1 }, noData: true });
};

/**
 * A track's value pulled toward the population's: `value`, `own` (the population fixed), the sensitivity to it (a §8.1
 * secant over the population value's own spread), `total` by the chain.
 */
export const pulled = (pull: (parent: number) => { value: number; sd: number }, parent: ProfileValue, key: EntryKey, ctx: EstimatorCtx, sessions: readonly SessionRef[]): ProfileValue => {
  const p = numberOf(parent) as number;
  const at = pull(p);
  const sens = secantOf((by) => pull(p + by).value, p, parent.own, key, at.value, scaleOf(declarationOf(key), at.value));
  return learned(at.value, Math.hypot(at.sd, sens * parent.total), at.sd, { ctx, sessions, sensitivities: { [refOf(POPULATION, key)]: sens } });
};

// ---------------------------------------------------------------------------------------------------------------------
// The declaration

/** The estimator's entries (P0's catalogue, the generated spreads included; the per-setting copies are M7a's, R68). */
const entriesOf = (id: string): EntryDeclaration[] => ALL_ENTRIES.filter((e) => e.estimator === id && !e.key.includes('#'));

/** Entry-keys §3: each track toward the track population's same key; the population a root on its declared default. */
const parentsOf = (entries: readonly EntryDeclaration[]): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> =>
  Object.fromEntries(entries.map((e) => [e.key, e.scope === 'each' ? { track: { profile: POPULATION, key: e.key }, trackPopulation: null } : { trackPopulation: null }]));

/** The keys a profile's estimate holds: the value and its two τs on every track (and the population); the population's spreads. */
type Keys = { value: EntryKey; tauRound: EntryKey; tauSession: EntryKey; tauRoundBetween: EntryKey; tauSessionBetween: EntryKey; between: EntryKey; population: readonly EntryKey[] };

const keysOf = (key: EntryKey, entries: readonly EntryDeclaration[]): Keys => ({
  value: key,
  tauRound: `${key}.tauRound`,
  tauSession: `${key}.tauSession`,
  tauRoundBetween: `${key}.tauRound.tauBetween`,
  tauSessionBetween: `${key}.tauSession.tauBetween`,
  between: `${key}.tauBetween`,
  population: entries.map((e) => e.key),
});

/** Every key of the estimator at its declared default on the population (no data anywhere). */
const declaredPopulation = (k: Keys): Record<EntryKey, ProfileValue> => Object.fromEntries(k.population.map((key) => [key, declaredValue(key)]));

/**
 * What both families share in `estimate`: the profiles in order of first mention, those with data, the population's
 * τs and every track's through `profileTaus` (R61), and every track without data from its parent (R63).
 */
type TrackData<T> = { profile: ProfileId; rounds: LevelRounds; sessions: SessionRef[]; data: T };

const profilesIn = <R extends { profile: ProfileId }>(s: readonly R[]): ProfileId[] => [...new Set(s.map((r) => r.profile))].filter((p) => p !== POPULATION);

/** Sessions grouped by their round (`SessionSlice.round`, C62 "Rounds": never a weekend id), in order of first mention. */
const byRound = <R extends { round: string }>(records: readonly R[], obs: (r: R) => LevelObs): LevelRounds => {
  const rounds = new Map<string, LevelObs[]>();
  for (const r of records) {
    const key = r.round;
    const list = rounds.get(key) ?? [];
    list.push(obs(r));
    rounds.set(key, list);
  }
  return [...rounds.values()];
};

/** Each data track's round and session τ and the population's, toward the population's prior τs (R61). */
const learnTaus = (
  tracks: readonly TrackData<unknown>[],
  k: Keys,
  prior: ReadValue,
  logLik: (t: TrackData<unknown>, state: LevelState) => (lr: number, ls: number) => number,
): ReturnType<typeof profileTaus> =>
  profileTaus(
    tracks.map((t) => ({ id: t.profile, logLik: logLik(t, levelState(t.rounds)) })),
    { round: tauPriorOf(readOr(prior, POPULATION, k.tauRound)), session: tauPriorOf(readOr(prior, POPULATION, k.tauSession)) },
    tauPriorOf(readOr(prior, POPULATION, k.tauRoundBetween)),
  );

/** The population's and every track's values: data tracks by `own`'s pull, the rest from their parent (R63). */
const assemble = (
  k: Keys,
  profiles: readonly ProfileId[],
  tracks: readonly TrackData<unknown>[],
  ctx: EstimatorCtx,
  fit: (() => { population: ProfileValue; between: ProfileValue; taus: ReturnType<typeof profileTaus>; values: Record<ProfileId, ProfileValue> }) | null,
): ProfileValues => {
  const population = declaredPopulation(k);
  const out: ProfileValues = { [POPULATION]: population };
  const all = tracks.flatMap((t) => t.sessions);
  if (fit !== null) {
    const f = fit();
    population[k.value] = f.population;
    population[k.between] = f.between;
    population[k.tauRound] = tauOf(f.taus.population.round, ctx, all);
    population[k.tauSession] = tauOf(f.taus.population.session, ctx, all);
    population[k.tauRoundBetween] = tauOf(f.taus.spread, ctx, all);
    population[k.tauSessionBetween] = tauOf(f.taus.spread, ctx, all);
    for (const t of tracks) {
      const taus = f.taus.byProfile[t.profile] as { round: TauPosterior; session: TauPosterior };
      out[t.profile] = {
        [k.value]: f.values[t.profile] as ProfileValue,
        [k.tauRound]: tauOf(taus.round, ctx, t.sessions),
        [k.tauSession]: tauOf(taus.session, ctx, t.sessions),
      };
    }
  }
  const withData = new Set(tracks.map((t) => t.profile));
  for (const p of profiles) {
    if (withData.has(p)) continue;
    out[p] = {
      [k.value]: noDataValue(population[k.value] as ProfileValue, numberOf(population[k.between]) as number, k.value, ctx),
      [k.tauRound]: noDataTauOf(population[k.tauRound] as ProfileValue, population[k.tauRoundBetween] as ProfileValue, k.tauRound, ctx),
      [k.tauSession]: noDataTauOf(population[k.tauSession] as ProfileValue, population[k.tauSessionBetween] as ProfileValue, k.tauSession, ctx),
    };
  }
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------
// The grid fit (the hazards on the log-rate, R43; the scatters on the log-scatter, Q4 A)

/**
 * The fit of a positive kind-1 value whose sessions observe it on the log scale: each track's τs through `profileTaus`
 * (θ integrated against the parent as a run snapshot holds it, normal on the log scale); each track's own data-only
 * value from its log-scale likelihood on a grid at its τs (flat in the value: the Jacobian dx = x dθ); the between
 * spread, the population's value (`tUpdate`) and each track's Student-t pull toward it in the value (R65). `crude`: a
 * track's data-only log value, where its grid centres (the parent's when its data give none).
 */
const gridFit =
  (key: EntryKey, k: Keys, tracks: readonly TrackData<unknown>[], prior: ReadValue, ctx: EstimatorCtx, crude: (t: TrackData<unknown>) => number | null) =>
  (): ReturnType<NonNullable<Parameters<typeof assemble>[4]>> => {
    const nu = ctx.hyper.nu;
    const p0 = readOr(prior, POPULATION, key);
    const tb0 = readOr(prior, POPULATION, k.between).value;
    const thetaPrior = { mean: Math.log(p0.value), sd: Math.hypot(tb0, p0.total) / p0.value };
    const taus = learnTaus(tracks, k, prior, (t, state) => (lr, ls) => nestedLaplace(t.rounds, Math.exp(lr), Math.exp(ls), nu, { prior: thetaPrior }, state).log);
    const grids = tracks.map((t) => {
      const tau = taus.byProfile[t.profile] as { round: TauPosterior; session: TauPosterior };
      const reach = GRID_REACH * (1 + Math.hypot(tau.round.median, tau.session.median));
      const c = crude(t) ?? thetaPrior.mean;
      const lo = Math.min(c, thetaPrior.mean) - reach;
      const hi = Math.max(c, thetaPrior.mean) + reach;
      const theta = Array.from({ length: GRID }, (_, j) => lo + ((hi - lo) * j) / (GRID - 1));
      const x = Float64Array.from(theta, (th) => Math.exp(th));
      const logL = thetaLogLik(t.rounds, tau.round.median, tau.session.median, nu, theta);
      const logJ = Float64Array.from(theta, (th, j) => (logL[j] as number) + th);
      return { x, logJ, own: moments(x, logJ) };
    });
    const between = tauPosterior(
      grids.map((g) => ({ y: g.own.mean, v: g.own.sd * g.own.sd })),
      tauPriorOf(readOr(prior, POPULATION, k.between)),
      TAU_GRID,
      nu,
    );
    const tb = between.median;
    const d = declaredOf(key);
    const pop = tUpdate({ mean: d.value, sd: d.spread }, grids.map((g) => ({ value: g.own.mean, variance: g.own.sd * g.own.sd })), tb, nu);
    const all = tracks.flatMap((t) => t.sessions);
    const population = learned(pop.mean, pop.sd, pop.sd, { ctx, sessions: all });
    const values: Record<ProfileId, ProfileValue> = {};
    tracks.forEach((t, i) => {
      const g = grids[i] as (typeof grids)[number];
      // R65: the track's value Student-t around the population's (in the value, the between spread's unit)
      const pull = (parent: number): { value: number; sd: number } => {
        const logW = Float64Array.from(g.logJ, (l, j) => l + logStudent((g.x[j] as number) - parent, tb, nu));
        const m = moments(g.x, logW);
        return { value: m.mean, sd: m.sd };
      };
      values[t.profile] = pulled(pull, population, key, ctx, t.sessions);
    });
    return { population, between: tauOf(between, ctx, all), taus, values };
  };

// ---------------------------------------------------------------------------------------------------------------------
// The hazards (R43)

/** A rate estimator of `key` from the periods of `kind`. */
function rateEstimator(id: string, key: EntryKey, kind: 'SC' | 'VSC'): Estimator<readonly RateRecord[]> {
  const entries = entriesOf(id);
  const k = keysOf(key, entries);
  const family = listFamily<RateRecord>();
  const dataOf = (s: readonly RateRecord[], profile: ProfileId): RateRecord[] => s.filter((r) => r.profile === profile && r.exposure > 0);

  const estimate = (s: readonly RateRecord[], prior: ReadValue, _read: ReadValue, ctx: EstimatorCtx): ProfileValues => {
    const profiles = profilesIn(s);
    const tracks: TrackData<{ events: number; exposure: number }>[] = profiles.flatMap((profile) => {
      const recs = dataOf(s, profile);
      if (recs.length === 0) return [];
      const events = recs.reduce((n, r) => n + r.events, 0);
      const exposure = recs.reduce((n, r) => n + r.exposure, 0);
      return [{ profile, rounds: byRound(recs, (r) => ({ kind: 'counts', events: r.events, exposure: r.exposure })), sessions: recs.map((r) => r.ref), data: { events, exposure } }];
    });
    const crude = (t: TrackData<unknown>): number => {
      const d = t.data as { events: number; exposure: number };
      return Math.log((d.events + 0.5) / d.exposure);
    };
    const fit = tracks.length === 0 ? null : gridFit(key, k, tracks, prior, ctx, crude);
    return { [POPULATION]: {}, ...assemble(k, profiles, tracks, ctx, fit) };
  };

  return {
    id,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    isolatedBy: `the race's ${kind} periods (confirmed, red flags none) over its laps, the leader's, lap 1 included`,
    reads: [],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice: DeepReadonly<SessionSlice>): readonly RateRecord[] => {
      const r = racePeriods(slice);
      const ref = { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId };
      const round = slice.round;
      if (!r.teaches) return [{ profile: r.track, ref, round, events: 0, exposure: 0 }];
      return [{ profile: r.track, ref, round, events: r.periods.filter((p) => p.kind === kind).length, exposure: r.laps }];
    },
    ...family,
    estimate,
    fromValue: () => family.empty,
    observe: (s) => {
      const values: Record<ValueRef, Observation> = {};
      for (const profile of profilesIn(s)) {
        const recs = dataOf(s, profile);
        if (recs.length === 0) continue;
        values[refOf(profile, key)] = { kind: 'counts', events: recs.reduce((n, r) => n + r.events, 0), exposure: recs.reduce((n, r) => n + r.exposure, 0), sensitivities: {} };
      }
      return { values, blocks: [] };
    },
    // R68: the rate form's per-session counts, what M2b's settingPoolRate pools
    estimateGroup: (s) => {
      const rates: Record<ValueRef, { events: number; exposure: number; weight: number }[]> = {};
      for (const profile of profilesIn(s)) {
        const recs = dataOf(s, profile);
        if (recs.length > 0) rates[refOf(profile, key)] = recs.map((r) => ({ events: r.events, exposure: r.exposure, weight: 1 }));
      }
      return { values: {}, blocks: [], rates };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The durations (R62)

/** Huber's tuning constant, as `robust`'s default. */
const HUBER_K = 1.345;

/**
 * A session's durations' robust centre (Huber at the read scatter's scale, Q4 A; R62) and its variance (one period's
 * scatter over n_eff), in laps.
 */
const centreOf = (durations: readonly number[], scale: number): { value: number; variance: number; n: number } => {
  const r = robust.estimate(robust.of(durations), { mean: 0, sd: Number.POSITIVE_INFINITY }, scale, HUBER_K);
  return { value: r.centre, variance: (scale * scale) / r.nEff, n: durations.length };
};

/** A duration estimator of `key` from the periods of `kind`, its noise scale the scatter `noise` that estimator `noiseId` learns (Q4 A). */
function durationEstimator(id: string, key: EntryKey, kind: 'SC' | 'VSC', noise: { id: string; key: EntryKey }): Estimator<readonly DurationRecord[]> {
  const entries = entriesOf(id);
  const k = keysOf(key, entries);
  const family = listFamily<DurationRecord>();
  const dataOf = (s: readonly DurationRecord[], profile: ProfileId): DurationRecord[] => s.filter((r) => r.profile === profile && r.durations.length > 0);
  const scatterScaleOf = (read: ReadValue, profile: ProfileId): number => readOr(read, profile, noise.key).value;

  const estimate = (s: readonly DurationRecord[], prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues => {
    const nu = ctx.hyper.nu;
    const profiles = profilesIn(s);
    // each session's centre in logs, its spread there (the level's scale, levelUnit dimensionless), at a track's scatter
    const roundsAt = (recs: readonly DurationRecord[], scale: number): LevelRounds =>
      byRound(recs, (r): LevelObs => {
        const c = centreOf(r.durations, scale);
        return { kind: 'normal', y: Math.log(c.value), v: c.variance / (c.value * c.value) };
      });
    const tracks: (TrackData<null> & { recs: DurationRecord[]; scale: number })[] = profiles.flatMap((profile) => {
      const recs = dataOf(s, profile);
      if (recs.length === 0) return [];
      const scale = scatterScaleOf(read, profile);
      return [{ profile, rounds: roundsAt(recs, scale), sessions: recs.map((r) => r.ref), data: null, recs, scale }];
    });
    const fit =
      tracks.length === 0
        ? null
        : () => {
            const taus = learnTaus(tracks, k, prior, (t, state) => (lr, ls) => nestedLaplace(t.rounds, Math.exp(lr), Math.exp(ls), nu, { prior: null }, state).log);
            // each track's own data-only duration: its sessions pooled at its τs (flat), back in laps
            const ownAt = (t: (typeof tracks)[number], scale: number): { value: number; se: number } => {
              const tau = taus.byProfile[t.profile] as { round: TauPosterior; session: TauPosterior };
              const rounds = scale === t.scale ? t.rounds : roundsAt(t.recs, scale);
              const r = nestedLaplace(rounds, tau.round.median, tau.session.median, nu, { prior: null }, levelState(rounds));
              const value = Math.exp(r.theta);
              return { value, se: r.sd * value };
            };
            const own = tracks.map((t) => ownAt(t, t.scale));
            const between = tauPosterior(
              own.map((o) => ({ y: o.value, v: o.se * o.se })),
              tauPriorOf(readOr(prior, POPULATION, k.between)),
              TAU_GRID,
              nu,
            );
            const tb = between.median;
            const d = declaredOf(key);
            const pop = tUpdate({ mean: d.value, sd: d.spread }, own.map((o) => ({ value: o.value, variance: o.se * o.se })), tb, nu);
            const all = tracks.flatMap((t) => t.sessions);
            const population = learned(pop.mean, pop.sd, pop.sd, { ctx, sessions: all });
            const values: Record<ProfileId, ProfileValue> = {};
            const parent = numberOf(population) as number;
            tracks.forEach((t, i) => {
              const o = own[i] as { value: number; se: number };
              // R65: Student-t toward the population's (math §4.3)
              const v = pulled((p) => tShrink(o, { mean: p, tauBetween: tb }, nu), population, key, ctx, t.sessions);
              // its sensitivity to the read scatter (C62a; a §8.1 secant over the scatter's own spread), its spread through the chain
              const scatter = readOr(read, t.profile, noise.key);
              const scatterOwn = read(t.profile, noise.key)?.own ?? declaredOf(noise.key).spread;
              const at = (scale: number): number => tShrink(ownAt(t, scale), { mean: parent, tauBetween: tb }, nu).value;
              const vHat = numberOf(v) as number;
              const sens = secantOf((by) => at(t.scale + by), t.scale, scatterOwn, noise.key, vHat, scaleOf(declarationOf(key), vHat));
              values[t.profile] = { ...v, total: Math.hypot(v.total, sens * scatter.total), sensitivities: { ...v.sensitivities, [refOf(t.profile, noise.key)]: sens } };
            });
            return { population, between: tauOf(between, ctx, all), taus, values };
          };
    return assemble(k, profiles, tracks, ctx, fit);
  };

  return {
    id,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    isolatedBy: `each ${kind} period's duration in the leader's laps it touches (a period cut short by the finish or a red flag none), its robust centre per session at the learned scatter's scale`,
    reads: [noise.id],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice: DeepReadonly<SessionSlice>): readonly DurationRecord[] => {
      const r = racePeriods(slice);
      const ref = { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId };
      const durations = r.periods.flatMap((p) => (p.kind === kind && p.laps !== null ? [p.laps] : []));
      return [{ profile: r.track, ref, round: slice.round, durations }];
    },
    ...family,
    estimate,
    fromValue: () => family.empty,
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      for (const profile of profilesIn(s)) {
        const durations = dataOf(s, profile).flatMap((r) => r.durations);
        if (durations.length === 0) continue;
        const scale = scatterScaleOf(read, profile);
        const c = centreOf(durations, scale);
        // in the entry's unit (review F2); the centre's sensitivity to the read scatter: the one helper's secant over the
        // scatter's own spread within its range (math §8.1, R18; C43)
        const scatterOwn = read(profile, noise.key)?.own ?? declaredOf(noise.key).spread;
        const sens = secantOf((by) => centreOf(durations, scale + by).value, scale, scatterOwn, noise.key, c.value, scaleOf(declarationOf(key), c.value));
        values[refOf(profile, key)] = { kind: 'normal', value: c.value, variance: c.variance, df: c.n, sensitivities: { [refOf(profile, noise.key)]: sens } };
      }
      return { values, blocks: [] };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The durations' scatters (Q4 A; the pattern of σ_stop, math §8.3, R62)

/** One session's scatter of one kind of period: the sum of squared deviations around their robust centre, with n − 1 degrees of freedom (0: teaches nothing). */
export type ScatterRecord = { profile: ProfileId; ref: SessionRef; round: string; ss: number; df: number };

/**
 * A duration is known only to the lap: each period carries a rounding variance of 1/12 lap², so a session's SS has
 * expectation df · (σ² + 1/12) (ruling Q5 C: the measurement's resolution, in the scatter's own likelihood only).
 */
const ROUNDING = 1 / 12;

/** MAD → σ at the normal. */
const MAD_SD = 1.482602218505602;

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
};

/**
 * A session's durations' sum of squared deviations around their robust centre (Huber at the session's own MAD scale:
 * the estimator reads no scatter, ruling Q2 a) and its n − 1 degrees of freedom (ruling Q1 a); periods that agree give
 * 0 with their degrees of freedom.
 */
const scatterOf = (durations: readonly number[]): { ss: number; df: number } => {
  if (durations.length < 2) return { ss: 0, df: 0 };
  const m = median(durations);
  const scale = MAD_SD * median(durations.map((x) => Math.abs(x - m)));
  const centre = robust.estimate(robust.of(durations), { mean: 0, sd: Number.POSITIVE_INFINITY }, scale, HUBER_K).centre;
  return { ss: durations.reduce((sum, x) => sum + (x - centre) ** 2, 0), df: durations.length - 1 };
};

/** A scatter estimator of `key` from the periods of `kind`: pooled on the variance scale (ruling Q1 a), levels on the log-scatter. */
function scatterEstimator(id: string, key: EntryKey, kind: 'SC' | 'VSC'): Estimator<readonly ScatterRecord[]> {
  const entries = entriesOf(id);
  const k = keysOf(key, entries);
  const family = listFamily<ScatterRecord>();
  const dataOf = (s: readonly ScatterRecord[], profile: ProfileId): ScatterRecord[] => s.filter((r) => r.profile === profile && r.df > 0);
  const pooledOf = (recs: readonly ScatterRecord[]): { ss: number; df: number } => ({ ss: recs.reduce((n, r) => n + r.ss, 0), df: recs.reduce((n, r) => n + r.df, 0) });

  const estimate = (s: readonly ScatterRecord[], prior: ReadValue, _read: ReadValue, ctx: EstimatorCtx): ProfileValues => {
    const profiles = profilesIn(s);
    const tracks: TrackData<{ ss: number; df: number }>[] = profiles.flatMap((profile) => {
      const recs = dataOf(s, profile);
      if (recs.length === 0) return [];
      return [{ profile, rounds: byRound(recs, (r) => ({ kind: 'scatter', ss: r.ss, df: r.df, rounding: ROUNDING })), sessions: recs.map((r) => r.ref), data: pooledOf(recs) }];
    });
    // where the track's pooled σ² = ss / df − rounding lies; the parent's centre when its periods agree within the rounding
    const crude = (t: TrackData<unknown>): number | null => {
      const d = t.data as { ss: number; df: number };
      const s2 = d.ss / d.df - ROUNDING;
      return s2 > 0 ? 0.5 * Math.log(s2) : null;
    };
    const fit = tracks.length === 0 ? null : gridFit(key, k, tracks, prior, ctx, crude);
    return assemble(k, profiles, tracks, ctx, fit);
  };

  return {
    id,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    isolatedBy: `the spread of a race's ${kind} durations (the leader's laps each touches; cut short by the finish or a red flag none) around their robust centre, pooled on the variance scale`,
    reads: [],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice: DeepReadonly<SessionSlice>): readonly ScatterRecord[] => {
      const r = racePeriods(slice);
      const ref = { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId };
      return [{ profile: r.track, ref, round: slice.round, ...scatterOf(r.periods.flatMap((p) => (p.kind === kind && p.laps !== null ? [p.laps] : []))) }];
    },
    ...family,
    estimate,
    fromValue: () => family.empty,
    observe: (s) => {
      const values: Record<ValueRef, Observation> = {};
      for (const profile of profilesIn(s)) {
        const recs = dataOf(s, profile);
        if (recs.length === 0) continue;
        const p = pooledOf(recs);
        const sd = Math.sqrt(p.ss / p.df);
        // in the entry's unit, laps (review F2); a sample sd's variance σ² / (2 df)
        values[refOf(profile, key)] = { kind: 'normal', value: sd, variance: (sd * sd) / (2 * p.df), df: p.df, sensitivities: {} };
      }
      return { values, blocks: [] };
    },
  };
}

const SC_NOISE = { id: 'race-hazard.sc-duration-noise', key: 'race-hazard.scLaps.noise' };
const VSC_NOISE = { id: 'race-hazard.vsc-duration-noise', key: 'race-hazard.vscLaps.noise' };

/** The hazards, the durations and their scatters (Q4 A), then R83's neutralised pace and SC queue (`pace.ts`). */
export const RACE_HAZARD_ESTIMATORS: readonly Estimator<unknown>[] = [
  rateEstimator('race-hazard.sc', 'race-hazard.sc', 'SC'),
  rateEstimator('race-hazard.vsc', 'race-hazard.vsc', 'VSC'),
  durationEstimator('race-hazard.sc-duration', 'race-hazard.scLaps', 'SC', SC_NOISE),
  durationEstimator('race-hazard.vsc-duration', 'race-hazard.vscLaps', 'VSC', VSC_NOISE),
  scatterEstimator(SC_NOISE.id, SC_NOISE.key, 'SC'),
  scatterEstimator(VSC_NOISE.id, VSC_NOISE.key, 'VSC'),
  ...RACE_HAZARD_PACE_ESTIMATORS,
] as unknown as readonly Estimator<unknown>[];

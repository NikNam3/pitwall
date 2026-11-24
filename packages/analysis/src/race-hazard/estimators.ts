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
import { profileTaus, robust, tauPosterior, tShrink, tUpdate, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { dropTail } from '../shared/estimation/matrix.ts';
import { logStudent } from '../shared/estimation/quadrature.ts';
import { levelState, moments, nestedLaplace, thetaLogLik, type LevelObs, type LevelRounds, type LevelState } from './levels.ts';
import { racePeriods } from './periods.ts';

const UNIT = 'race-hazard';
const POPULATION: ProfileId = 'track:population';
const VERSION = 1;

/** A count duration's rounding: a period measured in whole laps touched, its continuous length within ± ½ lap (sd √(1/12)). */
const LAP_ROUNDING_SD = Math.sqrt(1 / 12);
/** The hazard's log-rate grid. */
const GRID = 801;
/** The grid spans the data's and the parent's log-rate ± this many log units, widened by 4 level spreads. */
const GRID_REACH = 4;
/** `tauPosterior`'s grid points. */
const TAU_GRID = 1201;
const Z95 = 1.959963984540054;

// ---------------------------------------------------------------------------------------------------------------------
// The statistics

/** One session's counts of one kind of period over its race laps (exposure 0: the session concerns the track, teaches nothing). */
export type RateRecord = { profile: ProfileId; ref: SessionRef; events: number; exposure: number };
/** One session's durations of one kind of period, in whole laps (none: the session concerns the track, teaches nothing). */
export type DurationRecord = { profile: ProfileId; ref: SessionRef; durations: readonly number[] };

/** Records concatenated in order (C31: raw per-session values, so `combine`, `subtract` and the folds are exact). */
const listFamily = <R>() => ({
  empty: [] as readonly R[],
  combine: (a: readonly R[], b: readonly R[]): readonly R[] => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a: readonly R[], b: readonly R[]): readonly R[] => dropTail(a, b),
  // R16: track values are unweighted; the runner still calls it (M7a)
  discount: (s: readonly R[]): readonly R[] => s,
});

const roundOf = (ref: SessionRef): string => ref.weekendId;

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

/** A τ's posterior as a value: its median, its spread from the 95 % interval on the log scale. */
const tauValue = (t: TauPosterior, ctx: EstimatorCtx, sessions: readonly SessionRef[]): ProfileValue => {
  const spread = (t.median * Math.log(t.hi / t.lo)) / (2 * Z95);
  return learned(t.median, spread, spread, { ctx, sessions });
};

/** R63: a value with no data of its own: its parent (the population's same key) ± its between spread. */
const noDataValue = (parent: ProfileValue, between: number, key: EntryKey, ctx: EstimatorCtx): ProfileValue => {
  const p = numberOf(parent) as number;
  return learned(p, Math.hypot(between, parent.total), between, { ctx, sessions: [], sensitivities: { [refOf(POPULATION, key)]: 1 }, noData: true });
};

/** A track's value pulled toward the population's: `value`, `own` (the population fixed), the sensitivity to it, `total` by the chain. */
const pulled = (pull: (parent: number) => { value: number; sd: number }, parent: ProfileValue, key: EntryKey, ctx: EstimatorCtx, sessions: readonly SessionRef[]): ProfileValue => {
  const p = numberOf(parent) as number;
  const at = pull(p);
  const h = 1e-4 * Math.max(Math.abs(p), parent.total, 1e-6);
  const sens = (pull(p + h).value - pull(p - h).value) / (2 * h);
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

/** Sessions grouped by round (a round: the sessions sharing one weekend id, ruling Q3), in order of first mention. */
const byRound = <R extends { ref: SessionRef }>(records: readonly R[], obs: (r: R) => LevelObs): LevelRounds => {
  const rounds = new Map<string, LevelObs[]>();
  for (const r of records) {
    const key = roundOf(r.ref);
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
    population[k.tauRound] = tauValue(f.taus.population.round, ctx, all);
    population[k.tauSession] = tauValue(f.taus.population.session, ctx, all);
    population[k.tauRoundBetween] = tauValue(f.taus.spread, ctx, all);
    population[k.tauSessionBetween] = tauValue(f.taus.spread, ctx, all);
    for (const t of tracks) {
      const taus = f.taus.byProfile[t.profile] as { round: TauPosterior; session: TauPosterior };
      out[t.profile] = {
        [k.value]: f.values[t.profile] as ProfileValue,
        [k.tauRound]: tauValue(taus.round, ctx, t.sessions),
        [k.tauSession]: tauValue(taus.session, ctx, t.sessions),
      };
    }
  }
  const withData = new Set(tracks.map((t) => t.profile));
  for (const p of profiles) {
    if (withData.has(p)) continue;
    out[p] = {
      [k.value]: noDataValue(population[k.value] as ProfileValue, numberOf(population[k.between]) as number, k.value, ctx),
      [k.tauRound]: noDataValue(population[k.tauRound] as ProfileValue, numberOf(population[k.tauRoundBetween]) as number, k.tauRound, ctx),
      [k.tauSession]: noDataValue(population[k.tauSession] as ProfileValue, numberOf(population[k.tauSessionBetween]) as number, k.tauSession, ctx),
    };
  }
  return out;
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
    const nu = ctx.hyper.nu;
    const profiles = profilesIn(s);
    const tracks: TrackData<{ events: number; exposure: number }>[] = profiles.flatMap((profile) => {
      const recs = dataOf(s, profile);
      if (recs.length === 0) return [];
      const events = recs.reduce((n, r) => n + r.events, 0);
      const exposure = recs.reduce((n, r) => n + r.exposure, 0);
      return [{ profile, rounds: byRound(recs, (r) => ({ kind: 'counts', events: r.events, exposure: r.exposure })), sessions: recs.map((r) => r.ref), data: { events, exposure } }];
    });
    const fit =
      tracks.length === 0
        ? null
        : () => {
            // the τ likelihood integrates θ against the parent as a prior run snapshot holds it (normal on the log-rate)
            const p0 = readOr(prior, POPULATION, key);
            const tb0 = readOr(prior, POPULATION, k.between).value;
            const thetaPrior = { mean: Math.log(p0.value), sd: Math.hypot(tb0, p0.total) / p0.value };
            const taus = learnTaus(tracks, k, prior, (t, state) => (lr, ls) => nestedLaplace(t.rounds, Math.exp(lr), Math.exp(ls), nu, { prior: thetaPrior }, state).log);
            // each track's log-rate likelihood on a grid at its τs; its own data-only rate (flat in the rate)
            const grids = tracks.map((t) => {
              const tau = taus.byProfile[t.profile] as { round: TauPosterior; session: TauPosterior };
              const reach = GRID_REACH * (1 + Math.hypot(tau.round.median, tau.session.median));
              const crude = Math.log((t.data.events + 0.5) / t.data.exposure);
              const lo = Math.min(crude, thetaPrior.mean) - reach;
              const hi = Math.max(crude, thetaPrior.mean) + reach;
              const theta = Array.from({ length: GRID }, (_, j) => lo + ((hi - lo) * j) / (GRID - 1));
              const lambda = Float64Array.from(theta, (x) => Math.exp(x));
              const logL = thetaLogLik(t.rounds, tau.round.median, tau.session.median, nu, theta);
              // the rate's density on the log-rate grid carries the Jacobian dλ = λ dθ
              const logJ = Float64Array.from(theta, (x, j) => (logL[j] as number) + x);
              const own = moments(lambda, logJ);
              return { lambda, logJ, own };
            });
            const betweenPrior = tauPriorOf(readOr(prior, POPULATION, k.between));
            const between = tauPosterior(
              grids.map((g) => ({ y: g.own.mean, v: g.own.sd * g.own.sd })),
              betweenPrior,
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
              // R65: the track's rate Student-t around the population's (in the rate, the between spread's unit)
              const pull = (parent: number): { value: number; sd: number } => {
                const logW = Float64Array.from(g.logJ, (l, j) => l + logStudent((g.lambda[j] as number) - parent, tb, nu));
                const m = moments(g.lambda, logW);
                return { value: m.mean, sd: m.sd };
              };
              values[t.profile] = pulled(pull, population, key, ctx, t.sessions);
            });
            return { population, between: tauValue(between, ctx, all), taus, values };
          };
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
      if (!r.teaches) return [{ profile: r.track, ref, events: 0, exposure: 0 }];
      return [{ profile: r.track, ref, events: r.periods.filter((p) => p.kind === kind).length, exposure: r.laps }];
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

/** A session's durations' robust centre (Huber, the rounding's scale) and its spread, in laps. */
const centreOf = (durations: readonly number[]): { value: number; se: number; n: number } => {
  const r = robust.estimate(robust.of(durations), { mean: 0, sd: Number.POSITIVE_INFINITY }, LAP_ROUNDING_SD);
  return { value: r.centre, se: LAP_ROUNDING_SD / Math.sqrt(r.nEff), n: durations.length };
};

/** A duration estimator of `key` from the periods of `kind`. */
function durationEstimator(id: string, key: EntryKey, kind: 'SC' | 'VSC'): Estimator<readonly DurationRecord[]> {
  const entries = entriesOf(id);
  const k = keysOf(key, entries);
  const family = listFamily<DurationRecord>();
  const dataOf = (s: readonly DurationRecord[], profile: ProfileId): DurationRecord[] => s.filter((r) => r.profile === profile && r.durations.length > 0);

  const estimate = (s: readonly DurationRecord[], prior: ReadValue, _read: ReadValue, ctx: EstimatorCtx): ProfileValues => {
    const nu = ctx.hyper.nu;
    const profiles = profilesIn(s);
    const tracks: TrackData<null>[] = profiles.flatMap((profile) => {
      const recs = dataOf(s, profile);
      if (recs.length === 0) return [];
      // each session's centre in logs, its spread there (the level's scale, levelUnit dimensionless)
      const rounds = byRound(recs, (r): LevelObs => {
        const c = centreOf(r.durations);
        return { kind: 'normal', y: Math.log(c.value), v: (c.se / c.value) ** 2 };
      });
      return [{ profile, rounds, sessions: recs.map((r) => r.ref), data: null }];
    });
    const fit =
      tracks.length === 0
        ? null
        : () => {
            const taus = learnTaus(tracks, k, prior, (t, state) => (lr, ls) => nestedLaplace(t.rounds, Math.exp(lr), Math.exp(ls), nu, { prior: null }, state).log);
            // each track's own data-only duration: its sessions pooled at its τs (flat), back in laps
            const own = tracks.map((t) => {
              const tau = taus.byProfile[t.profile] as { round: TauPosterior; session: TauPosterior };
              const r = nestedLaplace(t.rounds, tau.round.median, tau.session.median, nu, { prior: null }, levelState(t.rounds));
              const value = Math.exp(r.theta);
              return { value, se: r.sd * value };
            });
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
            tracks.forEach((t, i) => {
              const o = own[i] as { value: number; se: number };
              // R65: Student-t toward the population's (math §4.3)
              values[t.profile] = pulled((parent) => tShrink(o, { mean: parent, tauBetween: tb }, nu), population, key, ctx, t.sessions);
            });
            return { population, between: tauValue(between, ctx, all), taus, values };
          };
    return assemble(k, profiles, tracks, ctx, fit);
  };

  return {
    id,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    isolatedBy: `each ${kind} period's duration in the leader's laps it touches (a period cut short by the finish or a red flag none)`,
    reads: [],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice: DeepReadonly<SessionSlice>): readonly DurationRecord[] => {
      const r = racePeriods(slice);
      const ref = { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId };
      const durations = r.periods.flatMap((p) => (p.kind === kind && p.laps !== null ? [p.laps] : []));
      return [{ profile: r.track, ref, durations }];
    },
    ...family,
    estimate,
    fromValue: () => family.empty,
    observe: (s) => {
      const values: Record<ValueRef, Observation> = {};
      for (const profile of profilesIn(s)) {
        const durations = dataOf(s, profile).flatMap((r) => r.durations);
        if (durations.length === 0) continue;
        const c = centreOf(durations);
        // in the entry's unit (review F2)
        values[refOf(profile, key)] = { kind: 'normal', value: c.value, variance: c.se * c.se, df: c.n, sensitivities: {} };
      }
      return { values, blocks: [] };
    },
  };
}

/** `race-hazard.sc`, `race-hazard.vsc`, `race-hazard.sc-duration`, `race-hazard.vsc-duration`. */
export const RACE_HAZARD_ESTIMATORS: readonly Estimator<unknown>[] = [
  rateEstimator('race-hazard.sc', 'race-hazard.sc', 'SC'),
  rateEstimator('race-hazard.vsc', 'race-hazard.vsc', 'VSC'),
  durationEstimator('race-hazard.sc-duration', 'race-hazard.scLaps', 'SC'),
  durationEstimator('race-hazard.vsc-duration', 'race-hazard.vscLaps', 'VSC'),
] as unknown as readonly Estimator<unknown>[];

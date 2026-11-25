// `pit-stop`'s estimators (race model Plan 2 E1; design §8, math §2.4, §3.2, §4.3, §8.1; R41, R41a, R44, R52, R60–R65,
// R71; C31, C62a): `stop-time` (the game's stationary time of routine stops), `stop-noise` (σ_stop, the spread of a
// session's routine stops around their own robust centre), `repair` (a repair stop's stationary time minus the driver's
// stop time) and `release-gap` (a double stack's second car: its box exit minus its stop time minus the first car's box
// exit, math §2.4's wait solved for the gap). Each a driver role's term with its own level (kind 1, R62).
//
// The chain (ruling change, 2026-11-24): `stop-noise` first, reading nothing (a session with one stop gives no
// observation of it); `stop-time`, `repair` and `release-gap` read its learned σ_stop: a stop-time observation's variance
// is σ_stop² / n_eff, its robust cutoff k · σ_stop; repair's and release-gap's spread σ_stop per value.
//
// One statistic for all four (`measure`, quick: the raw stops per driver role and session, no read value, C31). Per
// stage (AI drivers, then persons, R44, R60: the cut; the two stages share nothing, so a person's stops never move an AI
// value) `estimate`:
// 1. per profile and session its own observation (the session's value θ_s, on the level's scale: ms for the stop time,
//    logs for the others, `levelUnit`), pooled across sessions through `perSessionPooled` with each profile's round and
//    session τ from `profileTaus`, pulled toward its population's (R61);
// 2. the population's value from its profiles' data-only values (a normal–normal mean with the learned between spread
//    `<key>.tauBetween`), shrunk toward its declared default (the population is a root);
// 3. each profile's value pulled toward its population's through `tShrink` (Student-t, R65); a profile the session
//    names without data of its own is exactly its parent ± its between spread (C86).
import {
  carActivityRaceSpans,
  known,
  type CarId,
  type EntryDeclaration,
  type EntryKey,
  type ProfileId,
  type ProfileValue,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { perSessionPooled, profileTaus, robust, shrink, tauPosterior, tShrink, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { stopClasses } from '../shared/slices/index.ts';
import { PIT_STOP_BEHAVIOUR } from './behaviour.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const STOP_MS = 'pit-stop.stopMs';
const NOISE_MS = 'pit-stop.noiseMs';
const REPAIR_MS = 'pit-stop.repairMs';
const RELEASE_GAP_MS = 'pit-stop.releaseGapMs';

const STOP_TIME = 'pit-stop.stop-time';
const STOP_NOISE = 'pit-stop.stop-noise';
const REPAIR = 'pit-stop.repair';
const RELEASE_GAP = 'pit-stop.release-gap';

const AI_POPULATION = 'driver:ai-population';
const DRIVER_DEFAULTS = 'driver:defaults';

type Role = 'ai' | 'human';

const ACTIVITY = carActivityRaceSpans.machine;
/** The car-activity-race kinds whose spans are box stops (`PIT_STOP_BEHAVIOUR`, C44). */
const isBoxStop = (kind: string): boolean => PIT_STOP_BEHAVIOUR[ACTIVITY]?.[kind]?.boxStop ?? false;
const POPULATION_OF: Readonly<Record<Role, ProfileId>> = { ai: AI_POPULATION, human: DRIVER_DEFAULTS };

// ---------------------------------------------------------------------------------------------------------------------
// The statistic

/** One driver role's raw stops in one session: routine stationary times, repair stops' stationary times, double stacks as the second car (its box exit − the first car's box exit). */
type RoleStops = { profile: ProfileId; role: Role; routine: readonly number[]; repair: readonly number[]; stackedAfter: readonly number[] };

/** One session: its ref, its round (`SessionSlice.round`, C62: never its weekend id), its age weight and every driver role it names (data or none), by profile. */
type SessionStops = { ref: SessionRef; round: string; weight: number; roles: readonly RoleStops[] };

/** The statistic: the sessions in the order combined (raw values: mergeable where a median is not, math §8.2). */
export type PitStopStat = readonly SessionStops[];

/** Whether `frame` lies in one of `ranges` (`[from, to)`, an open range without `to`, C26). */
const inRanges = (frame: number, ranges: DeepReadonly<SessionSlice>['roleFrames'][number]['ai']): boolean => ranges.some((r) => r.from <= frame && (r.to === undefined || frame < r.to));

/**
 * One race's stops by driver role (R41, R52; L1's `stopClasses`): every role the association names with frames in the
 * session (an unassigned human role names no profile and teaches none), with its routine stops, its repair stops and the
 * double stacks it was the second car of. A stop belongs to the role driving its car at the frame it describes (its pit
 * exit). Only races teach these entries (`teaches: ['race']`).
 */
function measureStops(slice: DeepReadonly<SessionSlice>): PitStopStat {
  if (slice.kind !== 'race') return [];
  const a = slice.association;
  // the teams by car profile: a double stack is two cars of one team
  const teams = new Map<ProfileId, number>();
  const teamOf = (car: CarId): number | null => {
    const p = a.car[car];
    if (p === null || p === undefined) return null;
    if (!teams.has(p)) teams.set(p, teams.size);
    return teams.get(p) as number;
  };
  // `stopClasses` reads of the laps only each stop's in-lap and out-lap (their damage), of the spans only the
  // car-activity-race `boxStop` spans: it gets those alone (every version of each lap, so its `currentLaps` resolves
  // them as over the whole list), the same classes at a fraction of the work (a long race holds thousands of both)
  const stopLaps = new Set<number>();
  for (const s of slice.projection.pitStops) {
    stopLaps.add(s.carId * 100_000 + s.lap);
    stopLaps.add(s.carId * 100_000 + s.lap + 1);
  }
  const laps = slice.projection.laps.filter((l) => stopLaps.has(l.carId * 100_000 + l.lapNumber));
  const boxes = (slice.projection.spans[ACTIVITY] ?? []).filter((s) => isBoxStop(s.kind));
  const classes = stopClasses({ history: { ...slice.projection, laps, spans: { [ACTIVITY]: boxes } } }, teamOf);
  const byRole = new Map<string, { profile: ProfileId; role: Role; routine: number[]; repair: number[]; stackedAfter: number[] }>();
  const roleAt = (car: CarId, frame: number): { profile: ProfileId; role: Role } | null => {
    const frames = slice.roleFrames.find((r) => r.car === car);
    if (frames === undefined) return null;
    const role: Role | null = inRanges(frame, frames.ai) ? 'ai' : inRanges(frame, frames.human) ? 'human' : null;
    if (role === null) return null;
    const profile = (role === 'ai' ? a.aiDriver : a.humanDriver)[car] ?? null;
    return profile === null ? null : { profile, role };
  };
  for (const f of slice.roleFrames) {
    for (const role of ['ai', 'human'] as const) {
      const profile = (role === 'ai' ? a.aiDriver : a.humanDriver)[f.car] ?? null;
      if (profile === null || f[role].length === 0) continue;
      const k = `${role}|${profile}`;
      if (!byRole.has(k)) byRole.set(k, { profile, role, routine: [], repair: [], stackedAfter: [] });
    }
  }
  const add = (car: CarId, frame: number, put: (r: { routine: number[]; repair: number[]; stackedAfter: number[] }) => void): void => {
    const at = roleAt(car, frame);
    if (at === null) return;
    const k = `${at.role}|${at.profile}`;
    let r = byRole.get(k);
    if (r === undefined) {
      r = { ...at, routine: [], repair: [], stackedAfter: [] };
      byRole.set(k, r);
    }
    put(r);
  };
  for (const s of classes.routine) add(s.carId, s.frame, (r) => r.routine.push(s.stationaryTimeMs));
  for (const s of classes.repair) add(s.carId, s.frame, (r) => r.repair.push(s.stationaryTimeMs));
  for (const d of classes.doubleStacks) add(d.second.carId, d.second.frame, (r) => r.stackedAfter.push(d.secondBoxExit - d.firstBoxExit));
  const roles = [...byRole.values()].sort((x, y) => (x.role === y.role ? (x.profile < y.profile ? -1 : x.profile > y.profile ? 1 : 0) : x.role === 'ai' ? -1 : 1));
  return [{ ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId }, round: slice.round, weight: 1, roles }];
}

/** The statistic's algebra (math §8.1): concatenation; `subtract` removes the last sessions; `discount` scales each session's age weight. */
const combine = (a: PitStopStat, b: PitStopStat): PitStopStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const sameSession = (a: SessionStops, b: SessionStops): boolean => JSON.stringify(a) === JSON.stringify(b);
const subtract = (a: PitStopStat, b: PitStopStat): PitStopStat => {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('pit-stop: subtracting more sessions than the statistic holds');
  const head = a.slice(0, a.length - b.length);
  a.slice(a.length - b.length).forEach((s, i) => {
    if (!sameSession(s, b[i] as SessionStops)) throw new Error('pit-stop: subtracting a session that is not the last ones combined');
  });
  return head;
};
const discount = (s: PitStopStat, factor: number): PitStopStat => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor })));

// ---------------------------------------------------------------------------------------------------------------------
// Robust location and scale of one role's stops in one session

/** A flat prior: the data alone. */
const FLAT = { mean: 0, sd: Number.POSITIVE_INFINITY };
/** MAD → σ at the normal. */
const MAD_SD = 1.482602218505602;
/** Huber's tuning constant (95 % efficiency at the normal), as `robust`. */
const HUBER_K = 1.345;
/**
 * Huber's proposal 2 at the normal, χ(z) = min(z², k²) − β: `beta` = E[min(Z², k²)] (its consistency factor) and
 * `variance` = E[χ²] / E[Z χ′(Z)]², the asymptotic variance of σ̂ / σ times n.
 */
const HUBER_SCALE = (() => {
  const k = HUBER_K;
  const phi = Math.exp(-0.5 * k * k) / Math.sqrt(2 * Math.PI);
  const cdf = 0.5 * (1 + erf(k / Math.SQRT2));
  const inside = 2 * cdf - 1; // P(|Z| < k)
  const tail = 2 * (1 - cdf);
  const m2 = inside - 2 * k * phi; // E[Z²; |Z| < k]
  const m4 = 3 * inside - 2 * phi * (k ** 3 + 3 * k); // E[Z⁴; |Z| < k]
  const beta = m2 + k * k * tail;
  const chi2 = m4 + k ** 4 * tail - beta * beta;
  return { beta, variance: chi2 / (2 * m2) ** 2 };
})();
const HUBER_BETA = HUBER_SCALE.beta;

function erf(x: number): number {
  // Abramowitz–Stegun 7.1.26 is too coarse for a constant; a series to convergence
  let sum = x;
  let term = x;
  for (let n = 1; n < 200; n++) {
    term *= (-x * x) / n;
    const add = term / (2 * n + 1);
    sum += add;
    if (Math.abs(add) < 1e-17) break;
  }
  return (2 / Math.sqrt(Math.PI)) * sum;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
};

/** The MAD scale of `xs` (σ_stop's starting scale), 0 with fewer than two values. */
const madScale = (xs: readonly number[]): number => {
  if (xs.length < 2) return 0;
  const m = median(xs);
  return MAD_SD * median(xs.map((x) => Math.abs(x - m)));
};

/**
 * The robust centre of one role's routine stops (ruling change 2026-11-24): the Huber centre with its cutoff k · σ_stop
 * from the learned σ_stop; its variance σ_stop² / n_eff; its sensitivity to σ_stop (math §8.1) from the centre's
 * estimating equation Σ ψ_c(x_i − μ) = 0: dμ/dc = Σ_outside sign(x_i − μ) / n_inside, c = k · σ_stop.
 */
const centreOf = (xs: readonly number[], sigma: number): { value: number; variance: number; dSigma: number } => {
  const r = robust.estimate(robust.of(xs), FLAT, sigma, HUBER_K);
  const c = HUBER_K * sigma;
  let inside = 0;
  let outside = 0;
  for (const x of xs) {
    const d = x - r.centre;
    if (Math.abs(d) <= c) inside += 1;
    else outside += Math.sign(d);
  }
  return { value: r.centre, variance: (sigma * sigma) / r.nEff, dSigma: inside > 0 ? (HUBER_K * outside) / inside : 0 };
};

/**
 * The spread of one role's routine stops around their own robust centre (σ_stop): Huber's proposal 2 (location and scale
 * together, ψ clipped at k, so an outlier's influence is bounded), started from the median and the MAD; 0 when the stops
 * show no spread (fewer than two, or all equal).
 */
const spreadOf = (xs: readonly number[]): number => {
  const n = xs.length;
  if (n < 2) return 0;
  let centre = median(xs);
  let scale = madScale(xs);
  if (!(scale > 0)) return 0;
  for (let it = 0; it < 200; it++) {
    const c = HUBER_K * scale;
    let sw = 0;
    let swx = 0;
    let ss = 0;
    for (const x of xs) {
      const r = x - centre;
      const a = Math.abs(r);
      const w = a <= c ? 1 : c / a;
      sw += w;
      swx += w * x;
      ss += Math.min(r * r, c * c);
    }
    const nextCentre = swx / sw;
    const nextScale = Math.sqrt(ss / ((n - 1) * HUBER_BETA));
    const moved = Math.abs(nextCentre - centre) + Math.abs(nextScale - scale);
    centre = nextCentre;
    scale = nextScale;
    if (moved <= 1e-12 * (1 + Math.abs(centre))) break;
  }
  return scale;
};

// ---------------------------------------------------------------------------------------------------------------------
// The estimators' own observations

/** A session's own value of one entry for one role (in the entry's unit, review F2), or none. */
type Own = { value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> };

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** A learned value the estimator reads: it always exists (R33, R63: learning saves one without data as its parent ± spread; a run's snapshot holds every key). */
const readNumber = (r: RoleStops, key: EntryKey, read: ReadValue): { x: number; df: number } => {
  const v = read(r.profile, key);
  const x = numberOf(v);
  if (v === undefined || x === undefined) throw new Error(`pit-stop: no learned ${key} for ${r.profile}`);
  return { x, df: v.df };
};

/** `xs` minus the role's learned stop time, averaged (R44: an observation subtracts the learned value); its spread σ_stop per value (ruling change 2026-11-24). */
const lessStopTime = (r: RoleStops, xs: readonly number[], read: ReadValue): Own | null => {
  if (xs.length === 0) return null;
  const stop = readNumber(r, STOP_MS, read).x;
  const noise = readNumber(r, NOISE_MS, read);
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  return { value: mean - stop, variance: (noise.x * noise.x) / xs.length, df: noise.df, sensitivities: { [refOf(r.profile, STOP_MS)]: -1 } };
};

type Spec = {
  id: string;
  key: EntryKey;
  isolatedBy: string;
  reads: readonly string[];
  /** One role's own observation in one session (`read`: the learned values it subtracts), or none. */
  own(r: RoleStops, read: ReadValue): Own | null;
};

/** The entry of each estimator another one reads (one entry each). */
const keyOfEstimator = (id: string): EntryKey => {
  const spec = SPECS.find((s) => s.id === id);
  if (spec === undefined) throw new Error(`pit-stop: no estimator ${id}`);
  return spec.key;
};

const SPECS: readonly Spec[] = [
  {
    id: STOP_NOISE,
    key: NOISE_MS,
    isolatedBy: "the spread of a session's routine stops around their own robust centre (Huber's proposal 2), per driver role; a session with one stop gives none",
    reads: [],
    own: (r) => {
      const s = spreadOf(r.routine);
      // proposal 2's sampling variance at the normal, n − 1 for the centre it is taken around
      return s > 0 ? { value: s, variance: (HUBER_SCALE.variance * s * s) / (r.routine.length - 1), df: r.routine.length - 1, sensitivities: {} } : null;
    },
  },
  {
    id: STOP_TIME,
    key: STOP_MS,
    isolatedBy: "the game's stationary time of routine stops (no penalty served, no repair, not a double stack's second car; realism-hidden damage routine, R41, R52), its robust centre per session with its cutoff from the learned σ_stop",
    reads: [STOP_NOISE],
    own: (r, read) => {
      if (r.routine.length === 0) return null;
      const noise = readNumber(r, NOISE_MS, read);
      const c = centreOf(r.routine, noise.x);
      // no stop beyond the cutoff: the centre does not move with σ_stop (a zero sensitivity is none)
      return { value: c.value, variance: c.variance, df: noise.df, sensitivities: c.dSigma === 0 ? {} : { [refOf(r.profile, NOISE_MS)]: c.dSigma } };
    },
  },
  {
    id: REPAIR,
    key: REPAIR_MS,
    isolatedBy: "a repair stop's stationary time (front-wing damage before the stop, none after) minus the driver's stop time",
    reads: [STOP_NOISE, STOP_TIME],
    own: (r, read) => lessStopTime(r, r.repair, read),
  },
  {
    id: RELEASE_GAP,
    key: RELEASE_GAP_MS,
    isolatedBy: "a double stack's second car, arrived before the first left: (its box exit − its stop time) − the first car's box exit (math §2.4's wait, solved for the gap)",
    reads: [STOP_NOISE, STOP_TIME],
    own: (r, read) => lessStopTime(r, r.stackedAfter, read),
  },
];

// ---------------------------------------------------------------------------------------------------------------------
// The level's scale (P0's levelUnit; M8's levelScale): ms for the stop time, logs for the others

const isLog = (key: EntryKey): boolean => entryOf(key)?.levelUnit === 'dimensionless';

/** A session's observation on the level's scale, or none (a log level of a value ≤ 0). */
const onScale = (key: EntryKey, o: Own): { y: number; v: number } | null => {
  if (!isLog(key)) return { y: o.value, v: o.variance };
  return o.value > 0 ? { y: Math.log(o.value), v: o.variance / (o.value * o.value) } : null;
};

/** A level-scale mean and sd back in the entry's unit (logs: linearised at the value). */
const offScale = (key: EntryKey, m: number, sd: number): { value: number; se: number } => {
  if (!isLog(key)) return { value: m, se: sd };
  const value = Math.exp(m);
  return { value, se: value * sd };
};

// ---------------------------------------------------------------------------------------------------------------------
// The estimate

/** A positive value ± spread as a log-normal prior on it. */
const logPrior = (v: DeepReadonly<ProfileValue> | undefined, fallback: { value: number; spread: number }): TauPrior => {
  const value = numberOf(v) ?? fallback.value;
  const spread = v === undefined ? fallback.spread : v.total;
  // numerics only: a log-normal needs a positive sd
  return { logMean: Math.log(value), logSd: Math.max(Math.sqrt(Math.log1p((spread / value) ** 2)), 1e-3) };
};

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
const fromPosterior = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: Math.max((Math.log(p.hi) - Math.log(p.lo)) / (2 * 1.959963984540054), 1e-6) });

const declaredOf = (key: EntryKey): { value: number; spread: number } => {
  const d: EntryDeclaration | undefined = entryOf(key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`pit-stop: ${key} has no declared number`);
  return { value: d.declared.value.value, spread: d.declared.spread };
};

/** One session of one profile on the level's scale: `y ± √v`, its age weight and its round. */
type Group = { y: number; v: number; a: number; round: string };

/**
 * The normal nested marginal of one profile's sessions, `y_i = μ + u_round + u_session + e_i`, μ flat and integrated out
 * (as `pooled`'s, at ν = ∞), an age weight `a` multiplying each session's precision: what `profileTaus` grids.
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

const value = (x: number, total: number, own: number, o: { df?: number; spreadKind?: ProfileValue['spreadKind']; sensitivities?: Record<ValueRef, number>; sessions?: readonly SessionRef[]; noData?: boolean; ctx: EstimatorCtx }): ProfileValue => ({
  value: known(x, 0),
  total,
  own,
  df: o.df ?? 0,
  spreadKind: o.spreadKind ?? 'parameter',
  sensitivities: o.sensitivities ?? {},
  source: {
    kind: 'learned',
    sessions: (o.sessions ?? []).map((ref) => ({ ref, stats: '' })),
    used: {},
    hyper: o.ctx.hyper,
    against: '',
    gameVersion: null,
    estimatorVersion: 1,
    learnedAt: '',
    ...(o.noData === true && { noData: true as const }),
  },
  stale: false,
});

/** A τ posterior as a stored value: its median ± half its 95 % interval in sds. */
const tauValue = (p: TauPosterior, ctx: EstimatorCtx): ProfileValue => {
  const sd = (p.hi - p.lo) / (2 * 1.959963984540054);
  return value(p.median, sd, sd, { ctx });
};

/** One profile's sessions on the level's scale with the refs of the sessions it learned from. */
type ProfileData = { groups: Group[]; sessions: SessionRef[]; reads: Set<ValueRef> };

/** Each profile's data in `s` for one stage, and every profile the stage names (data or none). */
function stageData(spec: Spec, s: PitStopStat, role: Role, read: ReadValue): { named: ProfileId[]; data: Map<ProfileId, ProfileData> } {
  const named = new Set<ProfileId>();
  const data = new Map<ProfileId, ProfileData>();
  for (const session of s) {
    for (const r of session.roles) {
      if (r.role !== role) continue;
      named.add(r.profile);
      const own = spec.own(r, read);
      if (own === null) continue;
      const at = onScale(spec.key, own);
      if (at === null || !(session.weight > 0)) continue;
      let d = data.get(r.profile);
      if (d === undefined) {
        d = { groups: [], sessions: [], reads: new Set() };
        data.set(r.profile, d);
      }
      d.groups.push({ y: at.y, v: at.v, a: session.weight, round: session.round });
      d.sessions.push(session.ref);
      // every value it reads, also one its value does not move with: the sessions' weights do (σ_stop² / n)
      for (const id of spec.reads) d.reads.add(refOf(r.profile, keyOfEstimator(id)));
    }
  }
  return { named: [...named].sort(), data };
}

/** One profile's data-only value in the entry's unit from its sessions, its τs given (`perSessionPooled`, design §6). */
const ownValue = (key: EntryKey, groups: readonly Group[], taus: { round: TauPosterior; session: TauPosterior }, nu: number): { value: number; se: number } => {
  const est = perSessionPooled(
    { estimate: (g: Group) => ({ value: g.y, se: Math.sqrt(g.v) }) },
    groups.map((g) => ({ s: g, weight: g.a, round: g.round })),
    FLAT,
    { session: fromPosterior(taus.session), round: fromPosterior(taus.round) },
    nu,
  );
  return offScale(key, est.value, est.spread);
};

/** The estimate of one stage (AI drivers or persons): the stage's population and every profile it names. */
function estimateStage(spec: Spec, s: PitStopStat, role: Role, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx, out: ProfileValues): void {
  const key = spec.key;
  const nu = ctx.hyper.nu;
  const { named, data } = stageData(spec, s, role, read);
  if (named.length === 0) return;
  const pop = POPULATION_OF[role];
  const neutral = (k: EntryKey) => declaredOf(k);

  // 1. each profile's round and session τ, pulled toward the population's (R61)
  const tauR = logPrior(prior(pop, `${key}.tauRound`), neutral(`${key}.tauRound`));
  const tauS = logPrior(prior(pop, `${key}.tauSession`), neutral(`${key}.tauSession`));
  const spread = logPrior(prior(pop, `${key}.tauSession.tauBetween`), neutral(`${key}.tauSession.tauBetween`));
  const withData = [...data.keys()].sort();
  const taus = profileTaus(
    withData.map((id) => ({ id, logLik: nestedLogLik((data.get(id) as ProfileData).groups) })),
    { round: tauR, session: tauS },
    spread,
  );
  const tausOf = (id: ProfileId) => taus.byProfile[id] ?? taus.population;

  // 2. each profile's data-only value; the between spread and the population's value from them (the population a root)
  const own = new Map<ProfileId, { value: number; se: number }>();
  for (const id of withData) own.set(id, ownValue(key, (data.get(id) as ProfileData).groups, tausOf(id), nu));
  const tbPrior = logPrior(prior(pop, `${key}.tauBetween`), neutral(`${key}.tauBetween`));
  const groups = withData.map((id) => ({ y: (own.get(id) as { value: number }).value, v: (own.get(id) as { se: number }).se ** 2 }));
  const tbPost: TauPosterior = groups.length === 0 ? { median: Math.exp(tbPrior.logMean), lo: Math.exp(tbPrior.logMean - 1.959963984540054 * tbPrior.logSd), hi: Math.exp(tbPrior.logMean + 1.959963984540054 * tbPrior.logSd) } : tauPosterior(groups, tbPrior, 401, nu);
  const tb = tbPost.median;
  const root = declaredOf(key);
  const population = (() => {
    if (groups.length === 0) return { value: root.value, sd: root.spread };
    let sw = 0;
    let swy = 0;
    for (const g of groups) {
      const w = 1 / (g.v + tb * tb);
      sw += w;
      swy += w * g.y;
    }
    const r = shrink(swy / sw, 1 / Math.sqrt(sw), root.value, root.spread);
    return { value: r.value, sd: r.spread };
  })();
  const popRef = refOf(pop, key);
  const popSessions = withData.flatMap((id) => (data.get(id) as ProfileData).sessions);
  const popValues: Record<EntryKey, ProfileValue> = {
    [key]: value(population.value, population.sd, population.sd, { ctx, sessions: popSessions, ...(groups.length === 0 && { noData: true }) }),
    [`${key}.tauRound`]: tauValue(taus.population.round, ctx),
    [`${key}.tauSession`]: tauValue(taus.population.session, ctx),
    [`${key}.tauBetween`]: tauValue(tbPost, ctx),
    [`${key}.tauRound.tauBetween`]: tauValue(taus.spread, ctx),
    [`${key}.tauSession.tauBetween`]: tauValue(taus.spread, ctx),
  };
  out[pop] = { ...out[pop], ...popValues };

  // 3. each profile pulled toward the population (R65); without data exactly its parent ± its between spread (C86)
  const pulled = (o: { value: number; se: number }, mean: number) => tShrink(o, { mean, tauBetween: tb }, nu);
  for (const id of named) {
    const t = tausOf(id);
    const levelTaus = { [`${key}.tauRound`]: tauValue(t.round, ctx), [`${key}.tauSession`]: tauValue(t.session, ctx) };
    const o = own.get(id);
    if (o === undefined) {
      out[id] = { ...out[id], [key]: value(population.value, Math.hypot(tb, population.sd), tb, { ctx, sensitivities: { [popRef]: 1 }, noData: true }), ...levelTaus };
      continue;
    }
    const d = data.get(id) as ProfileData;
    const p = pulled(o, population.value);
    // the sensitivities (math §8.1): central secants, step the read's own spread
    const sensitivities: Record<ValueRef, number> = {};
    const h = population.sd > 0 ? population.sd : 1e-6 * Math.max(1, Math.abs(population.value));
    sensitivities[popRef] = (pulled(o, population.value + h).value - pulled(o, population.value - h).value) / (2 * h);
    let readVar = 0;
    for (const ref of [...d.reads].sort()) {
      const [profile, rk] = [ref.slice(0, ref.indexOf('|')), ref.slice(ref.indexOf('|') + 1)];
      const rv = read(profile, rk);
      const x = numberOf(rv);
      if (rv === undefined || x === undefined) continue;
      const step = rv.own > 0 ? rv.own : 1e-6 * Math.max(1, Math.abs(x));
      const at = (by: number): number => {
        const moved: ReadValue = (pp, kk) => (pp === profile && kk === rk ? { ...rv, value: known(x + by, 0) } : read(pp, kk));
        const groupsAt = stageData(spec, s.map((session) => ({ ...session, roles: session.roles.filter((r) => r.profile === id && r.role === role) })), role, moved).data.get(id);
        if (groupsAt === undefined) return p.value;
        return pulled(ownValue(key, groupsAt.groups, t, nu), population.value).value;
      };
      const sens = (at(step) - at(-step)) / (2 * step);
      sensitivities[ref] = sens;
      readVar += (sens * rv.total) ** 2;
    }
    const total = Math.sqrt(p.sd * p.sd + (sensitivities[popRef] * population.sd) ** 2 + readVar);
    out[id] = { ...out[id], [key]: value(p.value, total, p.sd, { ctx, sensitivities, sessions: d.sessions, df: Math.max(0, d.groups.length - 1) }), ...levelTaus };
  }
}

/** The estimator of `spec` (C62a): parents per entry-keys §3, an AI driver's the AI driver population's, a person's driver defaults'; both populations roots. */
function pitStopEstimator(spec: Spec): Estimator<PitStopStat> {
  const key = spec.key;
  return {
    id: spec.id,
    unit: 'pit-stop',
    entries: [key],
    isolatedBy: spec.isolatedBy,
    reads: spec.reads,
    kind: 'quick',
    version: 1,
    parents: { [key]: { aiDriver: { profile: AI_POPULATION, key }, person: { profile: DRIVER_DEFAULTS, key }, aiPopulation: null, driverDefaults: null } },
    measure: (slice) => measureStops(slice),
    empty: [],
    combine,
    subtract,
    discount,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      // the AI stage, then the persons with the AI stage fixed (the cut): the two read nothing of each other
      estimateStage(spec, s, 'ai', prior, read, ctx, out);
      estimateStage(spec, s, 'human', prior, read, ctx, out);
      return out;
    },
    fromValue: () => [],
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      for (const session of s) {
        for (const r of session.roles) {
          const own = spec.own(r, read);
          if (own === null) continue;
          values[refOf(r.profile, key)] = { kind: 'normal', value: own.value, variance: own.variance, df: own.df, sensitivities: own.sensitivities };
        }
      }
      return { values, blocks: [] };
    },
  };
}

/** The unit's estimators, one per entry (C62a), in chain order: σ_stop first, then the stop time. */
export const PIT_STOP_ESTIMATORS: readonly Estimator<unknown>[] = SPECS.map((spec) => pitStopEstimator(spec) as Estimator<unknown>);

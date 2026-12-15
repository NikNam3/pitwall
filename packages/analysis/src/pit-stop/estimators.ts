// `pit-stop`'s estimators (race model Plan 2 E1; R87, run5 revision §2.4, §2.5; design §8, math §2.4, §3.2, §4.3,
// §8.1, §8.2; R41, R41a, R44, R52, R60–R65; C31, C62a): a routine stop's stationary time is a mixture of three levels of
// the track with a jitter, the level drawn by the track's log-odds plus the driver role's (R87):
// - `stop-levels` (a block: the three levels and the jitter, one mixture fit over every routine AI stop of the track,
//   labels by the ordering; it reads nothing);
// - `stop-odds` (the track's log-odds of levels 1 and 2 against level 3, AI stage: each race's routine AI stops, net of
//   the stopping roles' learned odds, R44; the race's shift its session level);
// - `driver-stop-odds` (a driver role's odds against the track's, AI drivers then persons: each role's routine stops,
//   against the track's odds at the race's session value, `levelReads`, R88);
// - `repair` (a repair stop's stationary time minus the role's routine stop as the mixture gives it) and `release-gap`
//   (a double stack's second car: its box exit minus that routine stop minus the first car's box exit, math §2.4).
// The odds estimators observe a race as `categorical` draws (each stop's posterior of each level at the read levels,
// its offsets the log-odds outside the observed pair); refinement updates the pair jointly.
//
// One statistic for all (`measure`, quick: the raw stops per driver role and session with the session's track, no read
// value, C31). Per stage (AI drivers, then persons, R44, R60: the cut; a person's stops never move an AI value or a
// track's) `estimate`:
// 1. per profile and session its own observation on the level's scale (a race's odds: its log-odds' maximum under
//    Jeffreys' prior on the level probabilities, `fitOdds`), pooled across sessions through `perSessionPooled` with each
//    profile's round and session τ from `profileTaus` (R61); the levels: the mixture fit over all the track's sessions;
// 2. the population's value from its profiles' data-only values (a normal–normal mean with the learned between spread
//    `<key>.tauBetween`), shrunk toward its declared default (the population is a root);
// 3. each profile's value pulled toward its parent (its population's, an AI driver's odds their zero point 0) through
//    `tShrink` (Student-t, R65); a profile the session names without data of its own is exactly its parent ± its
//    between spread (C86).
import {
  carActivityRaceSpans,
  known,
  type CarId,
  type EntryDeclaration,
  type EntryKey,
  type ProfileId,
  type ProfileKind,
  type ParentRef,
  type ProfileValue,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import type { CategoricalObservation, DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { noDataTauValue, perSessionPooled, profileTaus, shrink, tauPosterior, tauValue, tShrink, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { declarationOf, scaleOf, secantOf } from '../shared/refine/secant.ts';
import { stopClasses } from '../shared/slices/index.ts';
import { PIT_STOP_BEHAVIOUR } from './behaviour.ts';
import { DRIVER_LEVEL_ODDS, LEVEL_JITTER_MS, LEVEL_MS, LEVEL_ODDS } from './entries.ts';
import { fitLevels, fitOdds, levelPosterior, routineReference, type OddsEvent } from './mixture.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const REPAIR_MS = 'pit-stop.repairMs';
const RELEASE_GAP_MS = 'pit-stop.releaseGapMs';

const STOP_LEVELS = 'pit-stop.stop-levels';
const STOP_ODDS = 'pit-stop.stop-odds';
const DRIVER_STOP_ODDS = 'pit-stop.driver-stop-odds';
const REPAIR = 'pit-stop.repair';
const RELEASE_GAP = 'pit-stop.release-gap';

/** D16: every estimator's version (R87 changed what repair and release-gap subtract). */
const VERSION = 2;

const AI_POPULATION = 'driver:ai-population';
const DRIVER_DEFAULTS = 'driver:defaults';
const TRACK_POPULATION = 'track:population';

/** R87: an AI driver's odds against the track's shrink toward the zero points `ai-stop-odds-<i>-0`. */
const AI_ODDS_ZERO = ['ai-stop-odds-1-0', 'ai-stop-odds-2-0'] as const;

type Role = 'ai' | 'human';
type Stage = Role | 'track';

const ACTIVITY = carActivityRaceSpans.machine;
/** The car-activity-race kinds whose spans are box stops (`PIT_STOP_BEHAVIOUR`, C44). */
const isBoxStop = (kind: string): boolean => PIT_STOP_BEHAVIOUR[ACTIVITY]?.[kind]?.boxStop ?? false;
const POPULATION_OF: Readonly<Record<Stage, ProfileId>> = { ai: AI_POPULATION, human: DRIVER_DEFAULTS, track: TRACK_POPULATION };

// ---------------------------------------------------------------------------------------------------------------------
// The statistic

/** One driver role's raw stops in one session: routine stationary times, repair stops' stationary times, double stacks as the second car (its box exit − the first car's box exit). */
type RoleStops = { profile: ProfileId; role: Role; routine: readonly number[]; repair: readonly number[]; stackedAfter: readonly number[] };

/** One session: its ref, its round (`SessionSlice.round`, C62: never its weekend id), its age weight, its track and every driver role it names (data or none), by profile. */
type SessionStops = { ref: SessionRef; round: string; weight: number; track: ProfileId | null; roles: readonly RoleStops[] };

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
  const classes = stopClasses({ history: { laps, pitStops: slice.projection.pitStops, spans: { [ACTIVITY]: boxes } } }, teamOf);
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
  return [{ ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId }, round: slice.round, weight: 1, track: a.track ?? null, roles }];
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
// Values read

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** A learned value an observation reads, as its number and degrees of freedom, or none. */
type Reader = (profile: ProfileId, key: EntryKey, session?: DeepReadonly<SessionRef>) => { x: number; df: number } | null;

/**
 * Learning's reader: a value it reads always exists there (R33, R63: the chain order learns it first; learning saves one
 * without data as its parent ± spread), so one missing or unknown is a bug.
 */
const strictReader =
  (read: ReadValue): Reader =>
  (profile, key, session) => {
    const v = read(profile, key, session);
    const x = numberOf(v);
    if (v === undefined || x === undefined) throw new Error(`pit-stop: no learned ${key} for ${profile}`);
    return { x, df: v.df };
  };

/**
 * A run's reader (`observe`): a run snapshot holds `unknown('notApplicable')` for a declared default no source holds, and
 * a key missing from it reads its declared default (C3, C62a, C62b); either gives none, so no observation of the entries
 * that need it (never a stand-in).
 */
const runReader =
  (read: ReadValue): Reader =>
  (profile, key, session) => {
    const v = read(profile, key, session);
    const x = numberOf(v);
    return v === undefined || x === undefined ? null : { x, df: v.df };
  };

/** The numbers `read` gives of `keys` of `profile`, or none when it gives none of one. */
const numbersOf = (read: Reader, profile: ProfileId, keys: readonly EntryKey[], session?: DeepReadonly<SessionRef>): number[] | null => {
  const xs: number[] = [];
  for (const k of keys) {
    const v = read(profile, k, session);
    if (v === null) return null;
    xs.push(v.x);
  }
  return xs;
};

/** A track's learned levels and jitter (R87), or none when `read` gives none of one. */
const levelsOf = (read: Reader, track: ProfileId): { levels: number[]; jitter: number; jitterDf: number } | null => {
  const j = read(track, LEVEL_JITTER_MS);
  const levels = numbersOf(read, track, LEVEL_MS);
  return j === null || levels === null ? null : { levels, jitter: j.x, jitterDf: j.df };
};

/** The refs of a track's levels and jitter, in the order of `levelPosterior`'s derivatives. */
const levelRefs = (track: ProfileId): { levels: ValueRef[]; jitter: ValueRef } => ({ levels: LEVEL_MS.map((k) => refOf(track, k)), jitter: refOf(track, LEVEL_JITTER_MS) });

// ---------------------------------------------------------------------------------------------------------------------
// The estimators' own observations (repair, release-gap)

/** A session's own value of one entry for one role (in the entry's unit, review F2) and the values it read. */
type Own = { value: number; variance: number; df: number; reads: readonly ValueRef[] };

/**
 * `xs` minus the role's routine stop as the mixture gives it (R44, R87: `routineReference` at the track's levels and
 * jitter and the track's + the role's odds), averaged; its spread the routine stop's per value (the levels' spread
 * around the expected time plus the jitter); none without values or a track, or when `read` gives none of a value it reads.
 */
const lessRoutine = (s: SessionStops, r: RoleStops, xs: readonly number[], read: Reader): Own | null => {
  if (xs.length === 0 || s.track === null) return null;
  const track = s.track;
  const at = levelsOf(read, track);
  const trackOdds = numbersOf(read, track, LEVEL_ODDS);
  const roleOdds = numbersOf(read, r.profile, DRIVER_LEVEL_ODDS);
  if (at === null || trackOdds === null || roleOdds === null) return null;
  const { levels, jitter, jitterDf } = at;
  const z = trackOdds.map((x, j) => x + (roleOdds[j] as number));
  const ref = routineReference(levels, jitter, z);
  const mean = xs.reduce((a, x) => a + x, 0) / xs.length;
  const reads = [...LEVEL_MS.map((k) => refOf(track, k)), ...LEVEL_ODDS.map((k) => refOf(track, k)), ...DRIVER_LEVEL_ODDS.map((k) => refOf(r.profile, k)), refOf(track, LEVEL_JITTER_MS)];
  return { value: mean - ref.mean, variance: ref.variance / xs.length, df: jitterDf, reads };
};

/** `read` with `profile`'s value of `key` moved by `by` (a read value's secant point). */
const movedRead =
  (read: ReadValue, profile: ProfileId, key: EntryKey, by: number): ReadValue =>
  (p, k, session) => {
    const v = read(p, k, session);
    if (p !== profile || k !== key || v === undefined || !v.value.known) return v;
    return { ...v, value: known(v.value.value + by, v.value.at) };
  };

/**
 * A role's session observation `own` (`lessRoutine`) with its sensitivities (math §8.1, R18): to each value it read the
 * one helper's secant over that value's own spread within its range, the observation again at the read's two points
 * (C43), on the observed value's scale (R96; `observed` its key). A secant one of whose points gives no observation is
 * none; a zero one is left out.
 */
const observedSecants = (observed: EntryKey, s: SessionStops, r: RoleStops, xs: readonly number[], read: ReadValue, own: Own): Record<ValueRef, number> => {
  const out: Record<ValueRef, number> = {};
  const scale = scaleOf(declarationOf(observed), own.value);
  for (const ref of [...own.reads].sort()) {
    const at = ref.indexOf('|');
    const [profile, key] = [ref.slice(0, at), ref.slice(at + 1)];
    const rv = read(profile, key);
    const x = numberOf(rv);
    if (rv === undefined || x === undefined) continue;
    const f = (by: number): number => lessRoutine(s, r, xs, runReader(movedRead(read, profile, key, by)))?.value ?? Number.NaN;
    const d = secantOf(f, x, rv.own, key, own.value, scale);
    if (d !== 0 && Number.isFinite(d)) out[ref] = d;
  }
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------
// Numbers: the level's scale (P0's levelUnit; M8's levelScale): logs for repair and release gap, else the entry's unit

const isLog = (key: EntryKey): boolean => entryOf(key)?.levelUnit === 'dimensionless';

/** A session's observation on the level's scale, or none (a log level of a value ≤ 0). */
const onScale = (key: EntryKey, o: { value: number; variance: number }): { y: number; v: number } | null => {
  if (!isLog(key)) return { y: o.value, v: o.variance };
  return o.value > 0 ? { y: Math.log(o.value), v: o.variance / (o.value * o.value) } : null;
};

/** A level-scale mean and sd back in the entry's unit (logs: linearised at the value). */
const offScale = (key: EntryKey, m: number, sd: number): { value: number; se: number } => {
  if (!isLog(key)) return { value: m, se: sd };
  const value = Math.exp(m);
  return { value, se: value * sd };
};

const Z95 = 1.959963984540054;
/** A flat prior: the data alone. */
const FLAT = { mean: 0, sd: Number.POSITIVE_INFINITY };

/** A positive value ± spread as a log-normal prior on it. */
const logPrior = (v: DeepReadonly<ProfileValue> | undefined, fallback: { value: number; spread: number }): TauPrior => {
  const value = numberOf(v) ?? fallback.value;
  const spread = v === undefined ? fallback.spread : v.total;
  // numerics only: a log-normal needs a positive sd
  return { logMean: Math.log(value), logSd: Math.max(Math.sqrt(Math.log1p((spread / value) ** 2)), 1e-3) };
};

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
const fromPosterior = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: Math.max((Math.log(p.hi) - Math.log(p.lo)) / (2 * Z95), 1e-6) });

/** A log-normal prior as a τ posterior (no data). */
const asPosterior = (p: TauPrior): TauPosterior => ({ median: Math.exp(p.logMean), lo: Math.exp(p.logMean - Z95 * p.logSd), hi: Math.exp(p.logMean + Z95 * p.logSd) });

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

const value = (x: number, total: number, own: number, o: { df?: number; sensitivities?: Record<ValueRef, number>; sessions?: readonly SessionRef[]; noData?: boolean; ctx: EstimatorCtx }): ProfileValue => ({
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

/** One profile's sessions on the level's scale with the refs of the sessions it learned from and of the values its observations read. */
type ProfileData = { groups: Group[]; sessions: SessionRef[]; reads: Set<ValueRef> };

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

type Taus = { population: { round: TauPosterior; session: TauPosterior }; spread: TauPosterior; byProfile: Record<ProfileId, { round: TauPosterior; session: TauPosterior }> };

/** Per profile a data-only value with its sessions and the values it read; `again` recomputes it with one read value moved (the secants). */
type OwnOf = { value: number; se: number; sessions: readonly SessionRef[]; df: number; reads: ReadonlySet<ValueRef>; again?: (moved: ReadValue) => { value: number; se: number } | undefined };

/**
 * Steps 2 and 3 of one key in one stage (see the header): the population's value and between spread from the profiles'
 * data-only values `own` (the population a root on its declared default), its τs from `taus`; each named profile with
 * data pulled toward its parent (the population's value, or the zero point `zero`), its sensitivities to the parent and
 * to every read value by central secants (step the read's own spread); without data exactly its parent ± its between
 * spread (C86), its τs its population's widened by the spread of log τ between profiles (R61).
 */
function pullStage(o: { key: EntryKey; pop: ProfileId; named: readonly ProfileId[]; own: ReadonlyMap<ProfileId, OwnOf>; taus: Taus; prior: ReadValue; read: ReadValue; ctx: EstimatorCtx; out: ProfileValues; zero?: number }): void {
  const { key, pop, ctx, out, taus } = o;
  const nu = ctx.hyper.nu;
  const withData = [...o.own.keys()].sort();
  const tbPrior = logPrior(o.prior(pop, `${key}.tauBetween`), declaredOf(`${key}.tauBetween`));
  const groups = withData.map((id) => ({ y: (o.own.get(id) as OwnOf).value, v: (o.own.get(id) as OwnOf).se ** 2 }));
  const tbPost: TauPosterior = groups.length === 0 ? asPosterior(tbPrior) : tauPosterior(groups, tbPrior, 401, nu);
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
  const popSessions = withData.flatMap((id) => [...(o.own.get(id) as OwnOf).sessions]);
  out[pop] = {
    ...out[pop],
    [key]: value(population.value, population.sd, population.sd, { ctx, sessions: popSessions, ...(groups.length === 0 && { noData: true }) }),
    [`${key}.tauRound`]: tauValue(taus.population.round, ctx),
    [`${key}.tauSession`]: tauValue(taus.population.session, ctx),
    [`${key}.tauBetween`]: tauValue(tbPost, ctx),
    [`${key}.tauRound.tauBetween`]: tauValue(taus.spread, ctx),
    [`${key}.tauSession.tauBetween`]: tauValue(taus.spread, ctx),
  };
  const pulled = (w: { value: number; se: number }, mean: number) => tShrink(w, { mean: o.zero ?? mean, tauBetween: tb }, nu);
  for (const id of o.named) {
    const t = taus.byProfile[id];
    const levelTaus =
      t === undefined
        ? {
            [`${key}.tauRound`]: noDataTauValue(taus.population.round, taus.spread, ctx, refOf(pop, `${key}.tauRound`)),
            [`${key}.tauSession`]: noDataTauValue(taus.population.session, taus.spread, ctx, refOf(pop, `${key}.tauSession`)),
          }
        : { [`${key}.tauRound`]: tauValue(t.round, ctx), [`${key}.tauSession`]: tauValue(t.session, ctx) };
    const w = o.own.get(id);
    if (w === undefined) {
      const none =
        o.zero === undefined
          ? value(population.value, Math.hypot(tb, population.sd), tb, { ctx, sensitivities: { [popRef]: 1 }, noData: true })
          : value(o.zero, tb, tb, { ctx, noData: true });
      out[id] = { ...out[id], [key]: none, ...levelTaus };
      continue;
    }
    const p = pulled(w, population.value);
    const sensitivities: Record<ValueRef, number> = {};
    // the sensitivities (math §8.1, R18): the one helper's secants over the read's own spread within its range
    const scale = scaleOf(declarationOf(key), p.value);
    if (o.zero === undefined) sensitivities[popRef] = secantOf((by) => pulled(w, population.value + by).value, population.value, population.sd, key, p.value, scale);
    let readVar = 0;
    if (w.again !== undefined) {
      for (const ref of [...w.reads].sort()) {
        const [profile, rk] = [ref.slice(0, ref.indexOf('|')), ref.slice(ref.indexOf('|') + 1)];
        const rv = o.read(profile, rk);
        const x = numberOf(rv);
        if (rv === undefined || x === undefined) continue;
        const at = (by: number): number => {
          const moved: ReadValue = (pp, kk, ss) => (pp === profile && kk === rk ? { ...rv, value: known(x + by, 0) } : o.read(pp, kk, ss));
          const again = (w.again as NonNullable<OwnOf['again']>)(moved);
          return again === undefined ? p.value : pulled(again, population.value).value;
        };
        const sens = secantOf(at, x, rv.own, rk, p.value, scale);
        if (sens === 0) continue;
        sensitivities[ref] = sens;
        readVar += (sens * rv.total) ** 2;
      }
    }
    const total = Math.sqrt(p.sd * p.sd + ((sensitivities[popRef] ?? 0) * population.sd) ** 2 + readVar);
    out[id] = { ...out[id], [key]: value(p.value, total, p.sd, { ctx, sensitivities, sessions: w.sessions, df: w.df }), ...levelTaus };
  }
}

/** The τ priors of `key` in population `pop` (the prior's values, else declared). */
const tauPriorsOf = (prior: ReadValue, pop: ProfileId, key: EntryKey): { round: TauPrior; session: TauPrior; spread: TauPrior } => ({
  round: logPrior(prior(pop, `${key}.tauRound`), declaredOf(`${key}.tauRound`)),
  session: logPrior(prior(pop, `${key}.tauSession`), declaredOf(`${key}.tauSession`)),
  spread: logPrior(prior(pop, `${key}.tauSession.tauBetween`), declaredOf(`${key}.tauSession.tauBetween`)),
});

/**
 * Step 1 of one key in one stage (see the header) from each profile's sessions `data` on the level's scale, then
 * `pullStage`; `again(id, moved)` gives a profile's sessions again with a read value moved (the secants).
 */
function poolStage(o: {
  key: EntryKey;
  stage: Stage;
  named: readonly ProfileId[];
  data: ReadonlyMap<ProfileId, ProfileData>;
  again: (id: ProfileId, moved: ReadValue) => Group[] | undefined;
  prior: ReadValue;
  read: ReadValue;
  ctx: EstimatorCtx;
  out: ProfileValues;
  zero?: number;
}): void {
  const { key, ctx } = o;
  const pop = POPULATION_OF[o.stage];
  const nu = ctx.hyper.nu;
  const p = tauPriorsOf(o.prior, pop, key);
  const withData = [...o.data.keys()].sort();
  const taus: Taus =
    withData.length === 0
      ? { population: { round: asPosterior(p.round), session: asPosterior(p.session) }, spread: asPosterior(p.spread), byProfile: {} }
      : profileTaus(
          withData.map((id) => ({ id, logLik: nestedLogLik((o.data.get(id) as ProfileData).groups) })),
          { round: p.round, session: p.session },
          p.spread,
        );
  const tausOf = (id: ProfileId) => taus.byProfile[id] ?? taus.population;
  const own = new Map<ProfileId, OwnOf>();
  for (const id of withData) {
    const d = o.data.get(id) as ProfileData;
    own.set(id, {
      ...ownValue(key, d.groups, tausOf(id), nu),
      sessions: d.sessions,
      df: Math.max(0, d.groups.length - 1),
      reads: d.reads,
      again: (moved) => {
        const gs = o.again(id, moved);
        return gs === undefined || gs.length === 0 ? undefined : ownValue(key, gs, tausOf(id), nu);
      },
    });
  }
  pullStage({ key, pop, named: o.named, own, taus, prior: o.prior, read: o.read, ctx, out: o.out, ...(o.zero !== undefined && { zero: o.zero }) });
}

/** The estimator's declaration shared by all: unit, kind, version, the statistic's algebra. */
const COMMON = {
  unit: 'pit-stop',
  kind: 'quick',
  version: VERSION,
  measure: (slice: DeepReadonly<SessionSlice>) => measureStops(slice),
  empty: [] as PitStopStat,
  combine,
  subtract,
  discount,
  fromValue: () => [] as PitStopStat,
} as const;

const trackParent = (key: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ track: { profile: TRACK_POPULATION, key }, trackPopulation: null });
const driverParent = (key: EntryKey, ai: ParentRef): Partial<Record<ProfileKind, ParentRef>> => ({ aiDriver: ai, person: { profile: DRIVER_DEFAULTS, key }, aiPopulation: null, driverDefaults: null });

// ---------------------------------------------------------------------------------------------------------------------
// repair and release-gap

type Spec = { id: string; key: EntryKey; isolatedBy: string; xs: (r: RoleStops) => readonly number[] };

const RESIDUAL_SPECS: readonly Spec[] = [
  {
    id: REPAIR,
    key: REPAIR_MS,
    isolatedBy: "a repair stop's stationary time (front-wing damage before the stop, none after) minus the driver role's routine stop as the stop mixture gives it (R87)",
    xs: (r) => r.repair,
  },
  {
    id: RELEASE_GAP,
    key: RELEASE_GAP_MS,
    isolatedBy: "a double stack's second car, arrived before the first left: (its box exit − its routine stop as the stop mixture gives it) − the first car's box exit (math §2.4's wait, solved for the gap; R87)",
    xs: (r) => r.stackedAfter,
  },
];

/** Each driver role's sessions of `spec` in one stage (`only`: one profile's), and every profile the stage names. */
function residualData(spec: Spec, s: PitStopStat, role: Role, read: ReadValue, only?: ProfileId): { named: ProfileId[]; data: Map<ProfileId, ProfileData> } {
  const named = new Set<ProfileId>();
  const data = new Map<ProfileId, ProfileData>();
  const reader = strictReader(read);
  for (const session of s) {
    for (const r of session.roles) {
      if (r.role !== role || (only !== undefined && r.profile !== only)) continue;
      named.add(r.profile);
      if (!(session.weight > 0)) continue;
      const own = lessRoutine(session, r, spec.xs(r), reader);
      if (own === null) continue;
      const at = onScale(spec.key, own);
      if (at === null) continue;
      let d = data.get(r.profile);
      if (d === undefined) {
        d = { groups: [], sessions: [], reads: new Set() };
        data.set(r.profile, d);
      }
      d.groups.push({ y: at.y, v: at.v, a: session.weight, round: session.round });
      d.sessions.push(session.ref);
      for (const ref of own.reads) d.reads.add(ref);
    }
  }
  return { named: [...named].sort(), data };
}

function residualEstimator(spec: Spec): Estimator<PitStopStat> {
  const key = spec.key;
  return {
    ...COMMON,
    id: spec.id,
    entries: [key],
    isolatedBy: spec.isolatedBy,
    reads: [STOP_LEVELS, STOP_ODDS, DRIVER_STOP_ODDS],
    parents: { [key]: driverParent(key, { profile: AI_POPULATION, key }) },
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      // the AI stage, then the persons (the cut): the two read nothing of each other
      for (const role of ['ai', 'human'] as const) {
        const { named, data } = residualData(spec, s, role, read);
        if (named.length === 0) continue;
        poolStage({ key, stage: role, named, data, again: (id, moved) => residualData(spec, s, role, moved, id).data.get(id)?.groups, prior, read, ctx, out });
      }
      return out;
    },
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      const reader = runReader(read);
      for (const session of s) {
        for (const r of session.roles) {
          const xs = spec.xs(r);
          const own = lessRoutine(session, r, xs, reader);
          if (own === null) continue;
          values[refOf(r.profile, key)] = { kind: 'normal', value: own.value, variance: own.variance, df: own.df, sensitivities: observedSecants(key, session, r, xs, read, own) };
        }
      }
      return { values, blocks: [] };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// stop-levels: the three levels and the jitter of a track (a block)

/** Every track the statistic names, sorted. */
const namedTracks = (s: PitStopStat): ProfileId[] => [...new Set(s.flatMap((x) => (x.track === null ? [] : [x.track])))].sort();

const LEVEL_KEYS: readonly EntryKey[] = [...LEVEL_MS, LEVEL_JITTER_MS];

/** The values a track's fit starts from: its prior's, else its population's, else declared. */
const startOf = (prior: ReadValue, track: ProfileId): { levels: number[]; jitter: number } => {
  const at = (k: EntryKey): number => numberOf(prior(track, k)) ?? numberOf(prior(TRACK_POPULATION, k)) ?? declaredOf(k).value;
  return { levels: LEVEL_MS.map(at), jitter: at(LEVEL_JITTER_MS) };
};

const stopLevelsEstimator: Estimator<PitStopStat> = {
  ...COMMON,
  id: STOP_LEVELS,
  entries: LEVEL_KEYS,
  blockBecause: "a stop's level is never observed: one mixture fit labels every stop, so the three levels' times and the jitter come out together",
  isolatedBy: "every routine AI stop's stationary time on the track (R87; no penalty, repair or double stack's second car, R41, R52), one mixture of three levels with a jitter fitted by EM over the track's races (labels by the ordering); a person's stops never enter",
  reads: [],
  parents: Object.fromEntries(LEVEL_KEYS.map((k) => [k, trackParent(k)])),
  estimate: (s, prior, read, ctx) => {
    const out: ProfileValues = {};
    const named = namedTracks(s);
    if (named.length === 0) return out;
    const fits = new Map<ProfileId, { fit: NonNullable<ReturnType<typeof fitLevels>>; sessions: SessionRef[] }>();
    for (const track of named) {
      const stops: { x: number; a: number }[] = [];
      const sessions: SessionRef[] = [];
      for (const session of s) {
        if (session.track !== track || !(session.weight > 0)) continue;
        let any = false;
        for (const r of session.roles) {
          if (r.role !== 'ai') continue;
          for (const x of r.routine) stops.push({ x, a: session.weight });
          any ||= r.routine.length > 0;
        }
        if (any) sessions.push(session.ref);
      }
      const fit = fitLevels(stops, startOf(prior, track));
      if (fit !== null) fits.set(track, { fit, sessions });
    }
    LEVEL_KEYS.forEach((key, i) => {
      const own = new Map<ProfileId, OwnOf>();
      for (const [track, { fit, sessions }] of fits) {
        const isJitter = key === LEVEL_JITTER_MS;
        const v = isJitter ? fit.jitter : (fit.levels[i] as number);
        const se = isJitter ? fit.jitterSe : (fit.levelSe[i] as number);
        if (!Number.isFinite(se)) continue;
        own.set(track, { value: v, se, sessions, df: Math.max(0, sessions.length - 1), reads: new Set() });
      }
      // the levels are the track's (no session observation of them): their τs pass through from the population's
      const p = tauPriorsOf(prior, TRACK_POPULATION, key);
      const taus: Taus = { population: { round: asPosterior(p.round), session: asPosterior(p.session) }, spread: asPosterior(p.spread), byProfile: {} };
      pullStage({ key, pop: TRACK_POPULATION, named, own, taus, prior, read, ctx, out });
    });
    return out;
  },
  // a race's own levels are the track's: no session value to observe (the race's variation is the odds' session level)
  observe: () => ({ values: {}, blocks: [] }),
};

// ---------------------------------------------------------------------------------------------------------------------
// stop-odds and driver-stop-odds: the categorical draws

/** One categorical draw's events with their sensitivities to the read levels and jitter. */
type Draw = { events: OddsEvent[]; dLevel: number[][][]; dJitter: number[][] };

/** `xs`' events at the track's read levels and jitter, each with offsets `offsets`. */
const drawOf = (xs: readonly number[], at: { levels: number[]; jitter: number }, offsets: readonly number[]): Draw => {
  const out: Draw = { events: [], dLevel: LEVEL_MS.map(() => []), dJitter: [] };
  for (const x of xs) {
    const p = levelPosterior(x, at.levels, at.jitter);
    out.events.push({ post: p.post, offsets, w: 1 });
    p.dLevel.forEach((row, i) => (out.dLevel[i] as number[][]).push(row));
    out.dJitter.push(p.dJitter);
  }
  return out;
};

/** Draws concatenated. */
const joinDraws = (ds: readonly Draw[]): Draw => ({
  events: ds.flatMap((d) => d.events),
  dLevel: LEVEL_MS.map((_, i) => ds.flatMap((d) => d.dLevel[i] as number[][])),
  dJitter: ds.flatMap((d) => d.dJitter),
});

/** The categorical observation of `draw` for the pair `joint` (R87; CategoricalObservation). */
const categoricalOf = (draw: Draw, joint: readonly ValueRef[], track: ProfileId): CategoricalObservation => {
  const refs = levelRefs(track);
  const sensitivities: Record<ValueRef, number[][]> = { [refs.jitter]: draw.dJitter };
  refs.levels.forEach((ref, i) => (sensitivities[ref] = draw.dLevel[i] as number[][]));
  return { kind: 'categorical', levels: LEVEL_MS.length + 0, joint: [...joint], posteriors: draw.events.map((e) => [...e.post]), offsets: draw.events.map((e) => [...e.offsets]), sensitivities };
};

/**
 * The track's draw in one session (stop-odds): every AI role's routine stops, offsets its read odds (R44); none without
 * one, or when `read` gives none of the track's levels or jitter or of one AI role's odds (the draw is every AI role's).
 */
const trackDraw = (session: SessionStops, read: Reader): Draw | null => {
  if (session.track === null) return null;
  const ai = session.roles.filter((r) => r.role === 'ai' && r.routine.length > 0);
  if (ai.length === 0) return null;
  const at = levelsOf(read, session.track);
  if (at === null) return null;
  const draws: Draw[] = [];
  for (const r of ai) {
    const offsets = numbersOf(read, r.profile, DRIVER_LEVEL_ODDS);
    if (offsets === null) return null;
    draws.push(drawOf(r.routine, at, offsets));
  }
  return joinDraws(draws);
};

/** A role's draw in one session (driver-stop-odds): its routine stops, offsets the track's odds at the session (R88); none without one, or when `read` gives none of a track value it reads. */
const roleDraw = (session: SessionStops, r: RoleStops, read: Reader): Draw | null => {
  if (session.track === null || r.routine.length === 0) return null;
  const track = session.track;
  const at = levelsOf(read, track);
  const offsets = numbersOf(read, track, LEVEL_ODDS, session.ref);
  return at === null || offsets === null ? null : drawOf(r.routine, at, offsets);
};

/** The refs a track's draw reads: its levels and jitter, and each AI role's odds. */
const trackDrawReads = (session: SessionStops): ValueRef[] => {
  const track = session.track as ProfileId;
  const refs = levelRefs(track);
  return [...refs.levels, refs.jitter, ...session.roles.filter((r) => r.role === 'ai' && r.routine.length > 0).flatMap((r) => DRIVER_LEVEL_ODDS.map((k) => refOf(r.profile, k)))];
};

/** The refs a role's draw reads: the track's levels, jitter and odds. */
const roleDrawReads = (session: SessionStops): ValueRef[] => {
  const track = session.track as ProfileId;
  const refs = levelRefs(track);
  return [...refs.levels, refs.jitter, ...LEVEL_ODDS.map((k) => refOf(track, k))];
};

/** One session's own odds (`fitOdds`) as groups per key on the level's scale. */
const oddsGroups = (draw: Draw, session: SessionStops): Group[] | null => {
  const fit = fitOdds(draw.events, LEVEL_ODDS.map(() => 0));
  if (fit === null) return null;
  return fit.theta.map((y, j) => ({ y, v: (fit.cov[j] as number[])[j] as number, a: session.weight, round: session.round }));
};

/** Each profile's sessions per key of the pair (`only`: one profile's), from the draws `drawsOf` gives per session. */
function oddsData(
  s: PitStopStat,
  drawsOf: (session: SessionStops, read: ReadValue) => { profile: ProfileId; draw: Draw; reads: ValueRef[] }[],
  read: ReadValue,
  only?: ProfileId,
): Map<ProfileId, ProfileData>[] {
  const perKey = LEVEL_ODDS.map(() => new Map<ProfileId, ProfileData>());
  for (const session of s) {
    if (!(session.weight > 0)) continue;
    for (const { profile, draw, reads } of drawsOf(session, read)) {
      if (only !== undefined && profile !== only) continue;
      const groups = oddsGroups(draw, session);
      if (groups === null) continue;
      groups.forEach((g, j) => {
        const m = perKey[j] as Map<ProfileId, ProfileData>;
        let d = m.get(profile);
        if (d === undefined) {
          d = { groups: [], sessions: [], reads: new Set() };
          m.set(profile, d);
        }
        d.groups.push(g);
        d.sessions.push(session.ref);
        for (const r of reads) d.reads.add(r);
      });
    }
  }
  return perKey;
}

// learning's draws (`estimate`): every value they read exists (`strictReader`)
const trackDrawsOf = (session: SessionStops, read: ReadValue) => {
  const draw = trackDraw(session, strictReader(read));
  return draw === null ? [] : [{ profile: session.track as ProfileId, draw, reads: trackDrawReads(session) }];
};

const roleDrawsOf = (role: Role) => (session: SessionStops, read: ReadValue) =>
  session.roles.flatMap((r) => {
    if (r.role !== role) return [];
    const draw = roleDraw(session, r, strictReader(read));
    return draw === null ? [] : [{ profile: r.profile, draw, reads: roleDrawReads(session) }];
  });

const stopOddsEstimator: Estimator<PitStopStat> = {
  ...COMMON,
  id: STOP_ODDS,
  entries: [...LEVEL_ODDS],
  blockBecause: "a stop draws one level of three: the two log-odds against level 3 are one categorical draw's, never observed apart",
  isolatedBy:
    "each race's routine AI stops on the track (R87), each its posterior of each level at the track's learned levels and jitter, net of the stopping role's learned odds (R44); the race's log-odds at their maximum under Jeffreys' prior on the level probabilities; a person's stops never enter",
  reads: [STOP_LEVELS],
  subtracts: [...DRIVER_LEVEL_ODDS],
  parents: Object.fromEntries(LEVEL_ODDS.map((k) => [k, trackParent(k)])),
  estimate: (s, prior, read, ctx) => {
    const out: ProfileValues = {};
    const named = namedTracks(s);
    if (named.length === 0) return out;
    const data = oddsData(s, trackDrawsOf, read);
    LEVEL_ODDS.forEach((key, j) =>
      poolStage({ key, stage: 'track', named, data: data[j] as Map<ProfileId, ProfileData>, again: (id, moved) => oddsData(s, trackDrawsOf, moved, id)[j]?.get(id)?.groups, prior, read, ctx, out }),
    );
    return out;
  },
  observe: (s, read) => {
    const values: Record<ValueRef, Observation> = {};
    const reader = runReader(read);
    for (const session of s) {
      const draw = trackDraw(session, reader);
      if (draw === null) continue;
      const track = session.track as ProfileId;
      const joint = LEVEL_ODDS.map((k) => refOf(track, k));
      const o = categoricalOf(draw, joint, track);
      for (const ref of joint) values[ref] = o;
    }
    return { values, blocks: [] };
  },
};

const driverStopOddsEstimator: Estimator<PitStopStat> = {
  ...COMMON,
  id: DRIVER_STOP_ODDS,
  entries: [...DRIVER_LEVEL_ODDS],
  blockBecause: "a stop draws one level of three: a role's two log-odds against level 3 are one categorical draw's, never observed apart",
  isolatedBy:
    "each race's routine stops of a driver role (R87), each its posterior of each level at the track's learned levels and jitter, against the track's odds at the race's session value (R88); the race's log-odds at their maximum under Jeffreys' prior on the level probabilities",
  reads: [STOP_LEVELS, STOP_ODDS],
  levelReads: [STOP_ODDS],
  parents: Object.fromEntries(DRIVER_LEVEL_ODDS.map((k, j) => [k, driverParent(k, { zeroPoint: AI_ODDS_ZERO[j] as string })])),
  estimate: (s, prior, read, ctx) => {
    const out: ProfileValues = {};
    // the AI stage, then the persons (the cut)
    for (const role of ['ai', 'human'] as const) {
      const named = [...new Set(s.flatMap((x) => x.roles.filter((r) => r.role === role).map((r) => r.profile)))].sort();
      if (named.length === 0) continue;
      const drawsOf = roleDrawsOf(role);
      const data = oddsData(s, drawsOf, read);
      DRIVER_LEVEL_ODDS.forEach((key, j) =>
        poolStage({
          key,
          stage: role,
          named,
          data: data[j] as Map<ProfileId, ProfileData>,
          again: (id, moved) => oddsData(s, drawsOf, moved, id)[j]?.get(id)?.groups,
          prior,
          read,
          ctx,
          out,
          ...(role === 'ai' && { zero: 0 }),
        }),
      );
    }
    return out;
  },
  observe: (s, read) => {
    const values: Record<ValueRef, Observation> = {};
    const reader = runReader(read);
    for (const session of s) {
      for (const r of session.roles) {
        const draw = roleDraw(session, r, reader);
        if (draw === null) continue;
        const joint = DRIVER_LEVEL_ODDS.map((k) => refOf(r.profile, k));
        const o = categoricalOf(draw, joint, session.track as ProfileId);
        for (const ref of joint) values[ref] = o;
      }
    }
    return { values, blocks: [] };
  },
};

/** The unit's estimators (C62a), in chain order: the levels, the track's odds, the roles' odds, then repair and release gap. */
export const PIT_STOP_ESTIMATORS: readonly Estimator<unknown>[] = [
  stopLevelsEstimator,
  stopOddsEstimator,
  driverStopOddsEstimator,
  ...RESIDUAL_SPECS.map(residualEstimator),
] as readonly Estimator<unknown>[];

// `driver-pace`'s estimators (race model Plan 2 E11, then E9; math §2.1, §3.2, §4.3, §5.2, §8.1; design §2, §4, §8;
// entry keys §3; R17, R31, R42, R44, R46, R49, R57, R58, R60, R61, R63, R65; rulings Q1 a, Q2 b, Q3 a, Q4 a; C8, C31,
// C62a, C86): `driver-pace.offset` (kind 1, a driver role's push pace p_d), every driver alike (R60).
//
// One statistic (`measureDrivers`, quick: each push session's raw laps, no read value, C31). Practice and qualifying
// only (R44); races never teach the offset. A lap counts when it is clean (`cleanLap`), outside warm-up windows
// (`warmupWindow`), on a named slick with fuel and wear known (realism-hidden: skipped, C8) and dry (`dryLaps`, R31);
// its driver role is the slice's role frames (C26): the association's AI driver on AI frames, its person on human ones.
//
// A lap's own residual is its time minus the one lap formula's prediction (`lapFormulaMs`) without the driver term: T
// (`session-levels.base`), evolution by session progress and fuel effect, the compound's fresh offset and scale on its
// stated loss curve, the car's learned offset (`car-pace.offset`; none in an equal-car session, where it is common to
// every car: design §4, Q3 a), the driver's difficulty term on AI frames (`driver-pace.difficultySlope`), no race mode
// (push sessions; R44). Its field reference is the other car slots' counted laps in the race-clock window
// (`fieldReferences`, R42), each against its full prediction with its driver at its prior (R46, R49); a lap whose driver
// has no value in the view leaves the reference (R49). A driver's session value is the mean of its laps' own residual
// (the formula without its driver term) less their reference, ÷ T (`session-levels.base`, read through `subtracts`,
// R44): the driver term enters the formula as T · p_d (round 2's Q2 b; no median lap); its variance its learned lap
// noise over its laps plus the mean of the references' own variances, ÷ T² (as `car-pace.offset`).
//
// The cut (R44, R60): the AI stage observes AI drivers against AI-driven laps only; the persons' stage after it observes
// persons against every counted lap, the AI drivers at the AI stage's values, fixed. Per stage `estimate`:
// 1. each profile's round and session τ through `profileTaus`, toward its population's (R61);
// 2. each profile's data-only value through `perSessionPooled` at its τs (design §6); the between spread
//    `driver-pace.offset.tauBetween` around the parents; the population's value from its profiles (a root);
// 3. each profile pulled toward its parent through `tShrink` (Student-t, R65): an AI driver's rating default
//    `β · (ratings.pace − r_ref)` at the learned β it reads (`driver-pace.rating-guess`, R89; R70), a person's driver
//    defaults' value; without data exactly its parent ± its between spread (C86, R63). An AI driver missing from the
//    ratings file stands at its population's mean, widened by `ratings.paceSd` × |β| (design §2, math §4; RATSD).
import { aiRatingDefault } from '../shared/rating-default.ts';
import { secantOf } from '../shared/refine/secant.ts';
import {
  ActualCompound,
  actualCompoundFromCode,
  currentLaps,
  isPerRaceLength,
  known,
  type CarId,
  type EntryDeclaration,
  type EntryKey,
  type LapRecord,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { ALL_ENTRIES, entryOf } from '../shared/entries/index.ts';
import { noDataTauValue, perSessionPooled, profileTaus, shrink, storedTau, tauPosterior, tauValue, tShrink, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { predictiveFactor } from '../shared/estimation/pooled.ts';
import { fieldReferences, type LapResidual } from '../shared/field-reference/index.ts';
import { lapFormulaMs, LOSS_CURVE_KNOTS_PCT, lossCurveAtMs, progressLapsIndexOfCurrent, warmupWindow, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { cleanLap } from '../shared/slices/conditions.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { membershipSourceOf } from '../shared/slices/membership.ts';
import { driverLapNoiseMs } from '../tyre-pace/lap-noise.ts';
import { DRIVER_PACE_CONFIG } from './config.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const UNIT = 'driver-pace';
/** D16 (run5 revision §6): bumped with D3 (race mode taught whenever its round has a push session) and R88. */
const VERSION = 2;
const ID = 'driver-pace.offset';
const KEY = 'driver-pace.offset';
const TAU_ROUND = `${KEY}.tauRound`;
const TAU_SESSION = `${KEY}.tauSession`;
const TAU_BETWEEN = `${KEY}.tauBetween`;
const TAU_SPREAD = `${KEY}.tauSession.tauBetween`;
const TAU_ROUND_SPREAD = `${KEY}.tauRound.tauBetween`;
const AI_POPULATION: ProfileId = 'driver:ai-population';
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

/** The values the lap formula holds that the observation subtracts (R44). */
const BASE = 'session-levels.base';
const EVOLUTION = 'track-evolution.evolution';
const FUEL_EFFECT = 'track-evolution.fuelEffect';
const FRESH_OFFSET = 'tyre-pace.freshOffset';
const LOSS_SCALE = 'tyre-pace.lossScale';
const CURVE_KEYS: readonly EntryKey[] = LOSS_CURVE_KNOTS_PCT.map((k) => `tyre-pace.lossCurve.${k}`);
/** R84: a driver role's lap noise = the field's × its factor (`driverLapNoiseMs`). */
const DRIVER_LAP_NOISE = 'tyre-pace.driverLapNoiseFactor';
const CAR_OFFSET = 'car-pace.offset';
const DIFFICULTY_SLOPE = 'driver-pace.difficultySlope';
const RACE_MODE = 'driver-pace.raceMode';
const RATING_GUESS = 'driver-pace.ratingGuess';
const PACE_REF = 'ratings.paceRef';
const PACE_RATING = 'ratings.pace';
const PACE_SD = 'ratings.paceSd';

/** The difficulty the difficulty term is centred on (math §2.1 stored form; L1's formula). */
const DIFFICULTY_CENTRE = 90;

/** The estimator's entries (P0's catalogue: the offset and its generated spreads). */
const ENTRIES: readonly EntryKey[] = ALL_ENTRIES.filter((e) => e.estimator === ID && !e.key.includes('#')).map((e) => e.key);

/** A flat prior: the data alone. */
const FLAT = { mean: 0, sd: Number.POSITIVE_INFINITY };
const Z95 = 1.959963984540054;

// ---------------------------------------------------------------------------------------------------------------------
// The statistic

type Role = 'ai' | 'human';

/** One counted lap, its raw values only (C31: no read value). */
type DriverLap = {
  slot: number;
  lap: number;
  role: Role;
  /** The car's profile; null in an equal-car session (its car term common to every car, design §4). */
  car: ProfileId | null;
  driver: ProfileId;
  startAt: number;
  ms: number;
  /** Mean of the lap's start and end fuel (kg). */
  fuelKg: number;
  /** Mean of the lap's start and end wear (%, the four corners' mean). */
  wearMid: number;
  /** Session progress at the lap's start (R48). */
  progress: number;
  tyre: ProfileId;
};

/** One session: its ref, round, age weight, track, setting, AI difficulty, the drivers its association names, its laps. */
type DriverSession = {
  ref: SessionRef;
  round: string;
  weight: number;
  track: ProfileId | null;
  raceLength: RaceLength | 'unknown';
  difficulty: number | null;
  named: { ai: readonly ProfileId[]; human: readonly ProfileId[] };
  laps: readonly DriverLap[];
};

/** The statistic: the sessions in the order combined (raw values: exact under combine, subtract and the folds). */
export type DriverStat = readonly DriverSession[];

const covers = (ranges: readonly { from: number; to?: number }[], frame: number): boolean => {
  for (const r of ranges) if (r.from <= frame && (r.to === undefined || frame < r.to)) return true;
  return false;
};

const meanCorner = (c: DeepReadonly<LapRecord>['wearAtStartPct']): number | null =>
  c.fl.known && c.fr.known && c.rl.known && c.rr.known ? (c.fl.value + c.fr.value + c.rl.value + c.rr.value) / 4 : null;

/** The game's code of each actual compound (`actualCompoundFromCode` inverted): the association's tyre roles are keyed by it. */
const CODE_OF: ReadonlyMap<ActualCompound, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([c]) => c !== ActualCompound.unknown),
);

/** The slick profile the session's association names for compound `c`; null for none, an inter or a wet (R31). */
const slickOf = (slice: DeepReadonly<SessionSlice>, c: ActualCompound): ProfileId | null => {
  if (c === ActualCompound.inter || c === ActualCompound.wet) return null;
  const code = CODE_OF.get(c);
  if (code === undefined) return null;
  const tyre = slice.association.tyre as Readonly<Record<number, ProfileId | null | undefined>>;
  return Object.hasOwn(tyre, code) ? (tyre[code] ?? null) : null;
};

const refOfSlice = (slice: DeepReadonly<SessionSlice>): SessionRef => ({ sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId }) as SessionRef;

const namedIn = (xs: readonly (ProfileId | null | undefined)[]): ProfileId[] => [...new Set(xs.filter((p): p is ProfileId => typeof p === 'string'))].sort();

/** The entry's teaching kinds: practice and qualifying (R44). */
const TEACHES: readonly string[] = entryOf(KEY)?.teaches ?? [];

/**
 * One session's laps (see the header): every session names its drivers; only a session of a kind in `teaches` (the
 * offset's: practice and qualifying) counts laps; `equalCars` false: an equal-car session counts none (race mode, Q2 a).
 */
function measureDrivers(slice: DeepReadonly<SessionSlice>, teaches: readonly string[] = TEACHES, o: { equalCars?: false } = {}): DriverStat {
  const d = slice.settings.aiDifficulty;
  const session: Omit<DriverSession, 'laps'> = {
    ref: refOfSlice(slice),
    round: slice.round,
    weight: 1,
    track: slice.association.track ?? null,
    raceLength: slice.settings.raceLength,
    difficulty: d.known ? d.value : null,
    named: { ai: namedIn(slice.association.aiDriver), human: namedIn(slice.association.humanDriver) },
  };
  const equal = slice.settings.equalCars;
  if (slice.kind === 'none' || !teaches.includes(slice.kind) || !equal.known || (o.equalCars === false && equal.value)) return [{ ...session, laps: [] }];
  const projection = slice.projection;
  const current = currentLaps(projection.laps as readonly LapRecord[]);
  const progressAt = progressLapsIndexOfCurrent(current);
  const roles = new Map(slice.roleFrames.map((r) => [r.car as number, r]));
  const roleOf = (l: DeepReadonly<LapRecord>): Role | null => {
    const frames = roles.get(l.carId);
    if (frames === undefined) return null;
    return covers(frames.ai, l.frame) ? 'ai' : covers(frames.human, l.frame) ? 'human' : null;
  };
  // a lap starts where its car's previous lap ended (its crossing); a car's first recorded lap: its end less its time
  const crossings = new Map<string, number>(current.map((l) => [`${l.carId}/${l.lapNumber}`, l.completedAt]));
  const startOf = (l: DeepReadonly<LapRecord>): number => crossings.get(`${l.carId}/${l.lapNumber - 1}`) ?? l.completedAt - l.lapTimeMs;
  const candidates: DeepReadonly<LapRecord>[] = [];
  const rows: Omit<DriverLap, 'progress'>[] = [];
  for (const l of current) {
    const role = roleOf(l);
    if (role === null || !cleanLap(l) || !(l.lapTimeMs > 0) || !l.fuelAtStartKg.known || !l.fuelAtEndKg.known) continue;
    const car = slice.association.car[l.carId] ?? null;
    const driver = (role === 'ai' ? slice.association.aiDriver[l.carId] : slice.association.humanDriver[l.carId]) ?? null;
    if (car === null || driver === null) continue;
    const tyre = slickOf(slice, l.actualCompound);
    if (tyre === null) continue;
    const ws = meanCorner(l.wearAtStartPct);
    const we = meanCorner(l.wearAtEndPct);
    if (ws === null || we === null) continue;
    if (warmupWindow(l, projection.stints)) continue;
    candidates.push(l);
    rows.push({
      slot: l.carId,
      lap: l.lapNumber,
      role,
      car: equal.value ? null : car,
      driver,
      startAt: startOf(l),
      ms: l.lapTimeMs,
      fuelKg: (l.fuelAtStartKg.value + l.fuelAtEndKg.value) / 2,
      wearMid: (ws + we) / 2,
      tyre,
    });
  }
  const dry = candidates.length === 0 ? [] : dryLaps(candidates, projection.weather, membershipSourceOf(slice));
  const laps: DriverLap[] = [];
  rows.forEach((r, i) => {
    if (dry[i] === true) laps.push({ ...r, progress: progressAt(r.startAt) });
  });
  return [{ ...session, laps }];
}

const combine = (a: DriverStat, b: DriverStat): DriverStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const subtract = (a: DriverStat, b: DriverStat): DriverStat => {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('driver-pace: subtracting more sessions than the statistic holds');
  a.slice(a.length - b.length).forEach((s, i) => {
    if (JSON.stringify(s) !== JSON.stringify(b[i])) throw new Error('driver-pace: subtracting a session that is not the last ones combined');
  });
  return a.slice(0, a.length - b.length);
};
/** Age weights (R16): each session's precision × the factor. */
const discount = (s: DriverStat, factor: number): DriverStat => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor })));

// ---------------------------------------------------------------------------------------------------------------------
// Values

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;
const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);
const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => [ref.slice(0, ref.indexOf('|')), ref.slice(ref.indexOf('|') + 1)];

/** The key a session with setting `rl` reads of `key` (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const atSetting = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

const declaredOf = (key: EntryKey): { value: number; spread: number } => {
  const d: EntryDeclaration | undefined = entryOf(key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`driver-pace: ${key} has no declared number`);
  return { value: d.declared.value.value, spread: d.declared.spread };
};

/** A positive value ± spread as a log-normal prior on it (a τ's). */
const logPrior = (v: DeepReadonly<ProfileValue> | undefined, fallback: { value: number; spread: number }): TauPrior => {
  const value = numberOf(v) ?? fallback.value;
  const spread = v === undefined || numberOf(v) === undefined ? fallback.spread : v.total;
  // numerics only: a log-normal needs a positive sd
  return { logMean: Math.log(value), logSd: Math.max(Math.sqrt(Math.log1p((spread / value) ** 2)), 1e-3) };
};

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
const fromPosterior = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: Math.max((Math.log(p.hi) - Math.log(p.lo)) / (2 * Z95), 1e-6) });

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
// One session's value of each driver role

/** A read value, how a sensitivity names it, and its total spread. */
type Got = { x: number; ref: ValueRef; t: number };
/** A compound's values the formula holds. */
type TyreValues = { fresh: Got; scale: Got; knots: Got[]; curve: LossCurveMs };
/** A driver's lap noise, difficulty slope and push pace (null: none read). */
type DriverValues = { sigma: Got | null; slope: Got | null; pace: Got | null };

/** The unit curve of each knot: `lossCurveAtMs` of it is that knot's weight at a wear. */
const UNIT_CURVES: readonly LossCurveMs[] = LOSS_CURVE_KNOTS_PCT.map((_, m) => LOSS_CURVE_KNOTS_PCT.map((__, i) => (i === m ? 1 : 0)) as unknown as LossCurveMs);

/**
 * One session's counted laps with their predictions at the read values, once per read (both stages share it), sorted
 * by start: each lap's prediction without the driver term (`predMs`), its driver's lap noise (`sigma`), and the dense
 * matrix `D` (laps × `refs`) of `∂ prediction / ∂ read value`; `refs[0]` is T, whose derivative the driver's prior adds
 * to in a full residual.
 */
type Prepared = { laps: DriverLap[]; predMs: Float64Array; sigma: Float64Array; baseMs: number; refs: ValueRef[]; totals: number[]; D: Float64Array };

/**
 * `s`'s laps the lap formula can predict at the reads (a lap missing a read value is skipped, C3); null without the
 * track's. `withDriver`: the prediction holds the driver's push pace too (`driver-pace.offset` as `read` gives it: race
 * mode's absolute push prediction), else none (the offset's own residual).
 */
function prepare(s: DriverSession, read: ReadValue, withDriver = false): Prepared | null {
  if (s.track === null || s.laps.length === 0) return null;
  const rl = s.raceLength;
  const get = (profile: ProfileId, key: EntryKey): Got | null => {
    const k = atSetting(key, rl);
    const v = read(profile, k);
    const x = numberOf(v);
    return v === undefined || x === undefined ? null : { x, ref: `${profile}|${k}` as ValueRef, t: v.total };
  };
  const base = get(s.track, BASE);
  const evolution = get(s.track, EVOLUTION);
  const gamma = get(s.track, FUEL_EFFECT);
  if (base === null || evolution === null || gamma === null) return null;
  const tyres = new Map<ProfileId, TyreValues | null>();
  const tyreOf = (p: ProfileId): TyreValues | null => {
    if (!tyres.has(p)) {
      const fresh = get(p, FRESH_OFFSET);
      const scale = get(p, LOSS_SCALE);
      const knots = CURVE_KEYS.map((k) => get(p, k));
      tyres.set(p, fresh === null || scale === null || knots.some((k) => k === null) ? null : { fresh, scale, knots: knots as Got[], curve: knots.map((k) => (k as Got).x) as unknown as LossCurveMs });
    }
    return tyres.get(p) as TyreValues | null;
  };
  const drivers = new Map<ProfileId, DriverValues>();
  const driverOf = (p: ProfileId): DriverValues => {
    let d = drivers.get(p);
    if (d === undefined) {
      // R84: the role's lap noise = the track's field noise × its factor (`driverLapNoiseMs`, the one reader)
      const noise = driverLapNoiseMs(read, s.track as ProfileId, p);
      const sigma = noise === undefined ? null : { x: noise.value, ref: `${p}|${DRIVER_LAP_NOISE}` as ValueRef, t: 0 };
      d = { sigma, slope: get(p, DIFFICULTY_SLOPE), pace: withDriver ? get(p, KEY) : null };
      drivers.set(p, d);
    }
    return d;
  };
  const cars = new Map<ProfileId, Got | null>();
  const carOf = (p: ProfileId): Got | null => {
    if (!cars.has(p)) cars.set(p, get(p, CAR_OFFSET));
    return cars.get(p) as Got | null;
  };
  const index = new Map<ValueRef, number>([[base.ref, 0]]);
  const refs: ValueRef[] = [base.ref];
  const totals: number[] = [base.t];
  const at = (g: Got): number => {
    let i = index.get(g.ref);
    if (i === undefined) {
      i = refs.length;
      index.set(g.ref, i);
      refs.push(g.ref);
      totals.push(g.t);
    }
    return i;
  };
  const difficulty = s.difficulty;
  const T = base.x;
  const laps: DriverLap[] = [];
  const pred: number[] = [];
  const sig: number[] = [];
  const rows: { i: number[]; v: number[] }[] = [];
  // sorted by start: the field reference's sort then has nothing to do
  const ordered = [...s.laps].sort((a, b) => a.startAt - b.startAt);
  for (const l of ordered) {
    const tyre = tyreOf(l.tyre);
    const driver = driverOf(l.driver);
    const car = l.car === null ? { x: 0, ref: null, t: 0 } : carOf(l.car);
    // the difficulty term on AI frames only (L1's formula)
    const ai = l.role === 'ai' && difficulty !== null;
    const off = ai ? difficulty - DIFFICULTY_CENTRE : 0;
    const slope = off === 0 ? { x: 0, ref: null, t: 0 } : driver.slope;
    const pace = withDriver ? driver.pace : { x: 0, ref: null, t: 0 };
    if (tyre === null || driver.sigma === null || car === null || slope === null || pace === null) continue;
    laps.push(l);
    sig.push(driver.sigma.x);
    pred.push(
      lapFormulaMs(
        {
          baseMs: T,
          fieldLevel: 0,
          evolution: evolution.x,
          car: car.x,
          driver: pace.x,
          difficulty: slope.x,
          raceMode: 0,
          freshOffset: tyre.fresh.x,
          lossCurveMs: tyre.curve,
          lossScale: tyre.scale.x,
          warmupMs: [0, 0],
          fuelEffectMsPerKg: gamma.x,
        },
        { progressLaps: l.progress, fuelKg: l.fuelKg, setAgeLaps: 2, wearPct: l.wearMid, difficulty: ai ? difficulty : null, race: false },
      ),
    );
    // ∂ prediction / ∂ each learned value it subtracts
    const row = { i: [0, at(evolution), at(gamma), at(tyre.fresh), at(tyre.scale)], v: [1 + evolution.x * l.progress + tyre.fresh.x + car.x + pace.x + slope.x * off, T * l.progress, l.fuelKg, T, lossCurveAtMs(tyre.curve, l.wearMid)] };
    tyre.knots.forEach((k, m) => {
      const w = lossCurveAtMs(UNIT_CURVES[m] as LossCurveMs, l.wearMid);
      if (w !== 0) {
        row.i.push(at(k));
        row.v.push(tyre.scale.x * w);
      }
    });
    if (car.ref !== null) {
      row.i.push(at(car as Got));
      row.v.push(T);
    }
    if (slope.ref !== null) {
      row.i.push(at(slope as Got));
      row.v.push(T * off);
    }
    if (pace.ref !== null) {
      row.i.push(at(pace as Got));
      row.v.push(T);
    }
    rows.push(row);
  }
  if (laps.length === 0) return null;
  const nr = refs.length;
  const D = new Float64Array(laps.length * nr);
  rows.forEach((row, k) => {
    row.i.forEach((j, m) => {
      D[k * nr + j] = (D[k * nr + j] as number) + (row.v[m] as number);
    });
  });
  return { laps, predMs: Float64Array.from(pred), sigma: Float64Array.from(sig), baseMs: T, refs, totals, D };
}

/** One driver role's value in one session (pctLap), its variance, its laps and its sensitivities. */
type DriverObs = { y: number; v: number; n: number; dy: Record<ValueRef, number> };

/**
 * Each driver role's value of `stage` in session `s` (the header): per observed lap its own residual less its field
 * reference (the other slots' counted laps, each against its full prediction with its driver at `priorOf`; the AI stage
 * AI-driven laps only), averaged over the driver's laps with a reference, ÷ T (`session-levels.base`). A lap whose
 * driver has no value (`priorOf` undefined) leaves the reference (R49), its own still observed.
 */
function sessionDrivers(s: DriverSession, prep: Prepared | null, stage: Role, priorOf: (l: DriverLap) => number | undefined, windowMs: number): Map<ProfileId, DriverObs> {
  const out = new Map<ProfileId, DriverObs>();
  if (prep === null) return out;
  const nr = prep.refs.length;
  // T (`session-levels.base`): the driver term enters the formula as T · p_d, so its residual is measured ÷ T (Q2 b)
  const T = prep.baseMs;
  // the stage's laps (positions in `prep`): the AI stage's reference holds AI-driven laps only (R46)
  const idx: number[] = [];
  prep.laps.forEach((l, k) => {
    if (stage === 'human' || l.role === 'ai') idx.push(k);
  });
  const laps = idx.map((k) => prep.laps[k] as DriverLap);
  const priors = laps.map(priorOf);
  const observed: number[] = [];
  laps.forEach((l, i) => {
    if (l.role === stage) observed.push(i);
  });
  if (observed.length === 0) return out;
  // the reference groups: the laps with a prior; for each slot with laps of a driver without one, those laps added
  const withPrior: number[] = [];
  priors.forEach((p, i) => {
    if (p !== undefined) withPrior.push(i);
  });
  const groups: number[][] = [withPrior];
  const groupOf = new Int32Array(laps.length);
  const bySlot = new Map<number, number[]>();
  for (const i of observed) {
    if (priors[i] !== undefined) continue;
    const slot = (laps[i] as DriverLap).slot;
    bySlot.set(slot, [...(bySlot.get(slot) ?? []), i]);
  }
  for (const own of bySlot.values()) {
    for (const i of own) groupOf[i] = groups.length;
    groups.push([...withPrior, ...own].sort((a, b) => a - b));
  }
  const aiOnly = stage === 'ai';
  // each group's laps as the field reference takes them, built once (only their residuals change between calls)
  const residuals: LapResidual[][] = groups.map((g) =>
    g.map((i) => {
      const l = laps[i] as DriverLap;
      return { car: l.slot as CarId, lap: l.lap, startAt: l.startAt as LapResidual['startAt'], residualMs: 0, clean: true, ai: l.role === 'ai', warmup: false };
    }),
  );
  /** Per lap, the window mean over its group of `values` (`n` 0: none). */
  const references = (values: (i: number) => number): { refMs: Float64Array; se: Float64Array; n: Int32Array } => {
    const r = { refMs: new Float64Array(laps.length), se: new Float64Array(laps.length), n: new Int32Array(laps.length) };
    groups.forEach((g, k) => {
      if (g.length === 0) return;
      const res = residuals[k] as LapResidual[];
      g.forEach((i, j) => {
        (res[j] as LapResidual).residualMs = values(i);
      });
      const f = fieldReferences(res, windowMs, { aiOnly });
      g.forEach((i, j) => {
        if (groupOf[i] !== k) return;
        r.refMs[i] = f.refMs[j] as number;
        r.se[i] = f.se[j] as number;
        r.n[i] = f.n[j] as number;
      });
    });
    return r;
  };
  const row = (i: number): number => (idx[i] as number) * nr;
  // the full residual of each lap: its driver at its prior (R46, R49; a lap without one is never in another's reference)
  const full = (i: number): number => (laps[i] as DriverLap).ms - (prep.predMs[idx[i] as number] as number) - T * (priors[i] ?? 0);
  const refs = references(full);
  // the read values the observed laps' predictions hold, and each one's derivative through the reference: the same
  // window mean over the laps' ∂ full prediction (linear; ∂ T multiplies the driver's prior too)
  const used: number[] = [];
  for (let j = 0; j < nr; j++) {
    if (observed.some((i) => prep.D[row(i) + j] !== 0)) used.push(j);
  }
  const dRef = used.map((j) => references((i) => (prep.D[row(i) + j] as number) + (j === 0 ? (priors[i] ?? 0) : 0)).refMs);
  const acc = new Map<ProfileId, { n: number; sum: number; noise: number; field: number; dy: Float64Array }>();
  for (const i of observed) {
    const n = refs.n[i] as number;
    const se = refs.se[i] as number;
    if (n <= 0 || !Number.isFinite(se)) continue;
    const l = laps[i] as DriverLap;
    let a = acc.get(l.driver);
    if (a === undefined) {
      a = { n: 0, sum: 0, noise: 0, field: 0, dy: new Float64Array(used.length) };
      acc.set(l.driver, a);
    }
    const sigma = prep.sigma[idx[i] as number] as number;
    // its own residual (the formula without its driver term) less its reference
    a.sum += l.ms - (prep.predMs[idx[i] as number] as number) - (refs.refMs[i] as number);
    a.n += 1;
    a.noise += sigma * sigma;
    a.field += se * se;
    used.forEach((j, m) => {
      a.dy[m] = (a.dy[m] as number) - (prep.D[row(i) + j] as number) + ((dRef[m] as Float64Array)[i] as number);
    });
  }
  for (const [driver, a] of acc) {
    // y = mean(residual − reference) / T; ∂y/∂r = mean(∂(residual − reference)/∂r) / T, and for T itself less y / T
    const y = a.sum / a.n / T;
    const dy: Record<ValueRef, number> = {};
    used.forEach((j, m) => {
      const x = (a.dy[m] as number) / a.n / T - (j === 0 ? y / T : 0);
      if (x !== 0) dy[prep.refs[j] as ValueRef] = x;
    });
    out.set(driver, { y, v: (a.noise / (a.n * a.n) + a.field / a.n) / (T * T), n: a.n, dy });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The estimate

/** One session of one profile: `y ± √v` (pctLap), its age weight, its round and its derivatives in the values it read. */
type Group = { y: number; v: number; a: number; round: string; dy: Readonly<Record<ValueRef, number>> };
type ProfileData = { groups: Group[]; sessions: SessionRef[] };
type Taus = { round: TauPosterior; session: TauPosterior };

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

/**
 * The normal nested marginal of one profile's sessions, `y_i = μ + u_round + u_session + e_i`, μ flat and integrated out,
 * an age weight `a` multiplying each session's precision: what `profileTaus` grids.
 */
const nestedLogLik = (groups: readonly Group[]): ((lr: number, ls: number) => number) => (lr, ls) => {
  const r = nested(groups, Math.exp(lr), Math.exp(ls));
  return -0.5 * (r.logDet + Math.log(r.prec) + r.quad - (r.num * r.num) / r.prec);
};

/** The GLS mean of `groups` at fixed τs: every secant's. */
const glsValue = (groups: readonly Group[], tau: { round: number; session: number }): { value: number; se: number } => {
  const r = nested(groups, tau.round, tau.session);
  return { value: r.num / r.prec, se: 1 / Math.sqrt(r.prec) };
};

/** One profile's data-only value (flat prior), pooled with its τs (`perSessionPooled`, design §6). */
const ownValue = (groups: readonly Group[], taus: Taus, nu: number): { value: number; se: number } => {
  const est = perSessionPooled(
    { estimate: (g: Group) => ({ value: g.y, se: Math.sqrt(g.v) }) },
    groups.map((g) => ({ s: g, weight: g.a, round: g.round })),
    FLAT,
    { session: fromPosterior(taus.session), round: fromPosterior(taus.round) },
    nu,
  );
  return { value: est.value, se: est.spread };
};

/** `groups` with read value `ref` moved by `by` (their derivatives, linear: the observations are). */
const shifted = (groups: readonly Group[], ref: ValueRef, by: number): Group[] => groups.map((g) => ({ ...g, y: g.y + by * (g.dy[ref] ?? 0) }));

/** The stages (the cut, R44): AI drivers toward their rating default under the AI population, then persons under driver defaults. */
const STAGES: readonly { role: Role; population: ProfileId }[] = [
  { role: 'ai', population: AI_POPULATION },
  { role: 'human', population: DRIVER_DEFAULTS },
];

/**
 * A profile's parent: its value and spread, an extra between spread (an unrated AI driver's ratings), the reference a
 * sensitivity names with its coefficient (the parent's mean moves by `coeff` per unit of the value it rests on), and
 * that value as read (its key, number, own spread for the §8.1 secant's step, total).
 */
type Parent = { value: number; total: number; extraTau: number; ref: ValueRef; coeff: number; read: { key: EntryKey; x: number; own: number; total: number } };

/**
 * The fit of one stage (see the header), written into `out`; `priorOf` gives each lap's driver's value for the field
 * reference (the AI stage: every driver's prior; the persons' stage: the AI stage's values, fixed, and the persons'
 * priors).
 */
function estimateStage(
  role: Role,
  pop: ProfileId,
  s: DriverStat,
  preps: readonly (Prepared | null)[],
  prior: ReadValue,
  read: ReadValue,
  ctx: EstimatorCtx,
  out: ProfileValues,
  priorOf: (l: DriverLap) => number | undefined,
): void {
  const nu = ctx.hyper.nu;
  const windowMs = DRIVER_PACE_CONFIG.read({ config: ctx.config } as never).fieldWindowMs;
  const named = new Set<ProfileId>();
  const data = new Map<ProfileId, ProfileData>();
  for (const [k, session] of s.entries()) {
    for (const p of session.named[role]) named.add(p);
    if (!(session.weight > 0)) continue;
    for (const [id, o] of sessionDrivers(session, preps[k] ?? null, role, priorOf, windowMs)) {
      if (!(o.v > 0) || !Number.isFinite(o.v)) continue;
      named.add(id);
      let d = data.get(id);
      if (d === undefined) {
        d = { groups: [], sessions: [] };
        data.set(id, d);
      }
      d.groups.push({ y: o.y, v: o.v, a: session.weight, round: session.round, dy: o.dy });
      d.sessions.push(session.ref);
    }
  }
  named.delete(pop);
  const withData = [...data.keys()].sort();

  // a root's value with no data: its current value as the prior holds it, else its declared default (C86)
  const rootOf = (k: EntryKey): ProfileValue => {
    const v = prior(pop, k);
    if (v !== undefined && numberOf(v) !== undefined) return v as ProfileValue;
    const d = declaredOf(k);
    return value(d.value, d.spread, d.spread, { ctx, noData: true });
  };
  const storedOf = (v: ProfileValue): TauPosterior => storedTau({ value: numberOf(v) as number, total: v.total });

  // 1. each profile's round and session τ, pulled toward the population's (R61)
  const tauR = logPrior(prior(pop, TAU_ROUND), declaredOf(TAU_ROUND));
  const tauS = logPrior(prior(pop, TAU_SESSION), declaredOf(TAU_SESSION));
  const spread = logPrior(prior(pop, TAU_SPREAD), declaredOf(TAU_SPREAD));
  const taus =
    withData.length === 0
      ? { population: { round: storedOf(rootOf(TAU_ROUND)), session: storedOf(rootOf(TAU_SESSION)) }, spread: storedOf(rootOf(TAU_SPREAD)), byProfile: {} as Record<ProfileId, Taus> }
      : profileTaus(
          withData.map((id) => ({ id, logLik: nestedLogLik((data.get(id) as ProfileData).groups) })),
          { round: tauR, session: tauS },
          spread,
        );

  // the rating parent's inputs (R70, R89): the learned β and r_ref on the AI driver population
  const betaV = read(AI_POPULATION, RATING_GUESS);
  const beta = numberOf(betaV);
  const rRef = numberOf(read(AI_POPULATION, PACE_REF));
  const ratingOf = (id: ProfileId): number | undefined => (role === 'ai' && beta !== undefined && rRef !== undefined ? numberOf(read(id, PACE_RATING)) : undefined);

  // 2. each profile's data-only value; the between spread around the parents; the population's value (a root)
  const own = new Map<ProfileId, { value: number; se: number }>();
  for (const id of withData) own.set(id, ownValue((data.get(id) as ProfileData).groups, taus.byProfile[id] ?? taus.population, nu));
  // a rated AI driver's rating default at the β it reads (R89: the learned β, `driver-pace.rating-guess`, earlier in the
  // chain), through the shared `aiRatingDefault` (one owner, B11FIX, C43)
  const ratingDefault = (id: ProfileId): number | undefined => {
    const r = ratingOf(id);
    if (r === undefined) return undefined;
    const d = aiRatingDefault(known(beta as number, 0), known(r, 0), known(rRef as number, 0));
    return d.known ? d.value : undefined;
  };
  // an AI driver's deviation from its rating default, a person's own value (its parent, driver defaults' value, integrated out)
  const deviations = withData.flatMap((id) => {
    const o = own.get(id) as { value: number; se: number };
    if (role === 'human') return [{ y: o.value, v: o.se * o.se }];
    const d = ratingDefault(id);
    return d === undefined ? [] : [{ y: o.value - d, v: o.se * o.se }];
  });
  const tbPrior = logPrior(prior(pop, TAU_BETWEEN), declaredOf(TAU_BETWEEN));
  const tbValue = deviations.length === 0 ? rootOf(TAU_BETWEEN) : tauValue(tauPosterior(deviations, tbPrior, 401, nu), ctx);
  const tb = numberOf(tbValue) as number;
  const root = (() => {
    const v = prior(pop, KEY);
    const x = numberOf(v);
    return v === undefined || x === undefined ? declaredOf(KEY) : { value: x, spread: v.total };
  })();
  // the population's value: its profiles' mean (an AI driver's as if rated r_ref: its deviation), toward the root
  const population = (() => {
    if (deviations.length === 0) return { value: root.value, sd: root.spread };
    let sw = 0;
    let swy = 0;
    for (const g of deviations) {
      const w = 1 / (g.v + tb * tb);
      sw += w;
      swy += w * g.y;
    }
    const r = shrink(swy / sw, 1 / Math.sqrt(sw), root.value, root.spread);
    return { value: r.value, sd: r.spread };
  })();
  // the ratings' spread (`ratings.paceSd`, game-stated, RATSD) × |β|: how far an unrated AI driver may lie from its
  // population's mean (design §2, math §4; Q4); none computed from data
  const paceSd = numberOf(read(AI_POPULATION, PACE_SD));
  const ratingsSpread = role === 'ai' && beta !== undefined && paceSd !== undefined ? paceSd * Math.abs(beta) : 0;
  const popSessions = withData.flatMap((id) => (data.get(id) as ProfileData).sessions);
  out[pop] = {
    ...out[pop],
    [KEY]: value(population.value, population.sd, population.sd, { ctx, sessions: popSessions, ...(deviations.length === 0 && { noData: true }) }),
    [TAU_BETWEEN]: tbValue,
    // without data the roots as they stand (C86); with data the fit's (R61)
    ...(withData.length === 0
      ? { [TAU_ROUND]: rootOf(TAU_ROUND), [TAU_SESSION]: rootOf(TAU_SESSION), [TAU_ROUND_SPREAD]: rootOf(TAU_ROUND_SPREAD), [TAU_SPREAD]: rootOf(TAU_SPREAD) }
      : {
          [TAU_ROUND]: tauValue(taus.population.round, ctx),
          [TAU_SESSION]: tauValue(taus.population.session, ctx),
          [TAU_ROUND_SPREAD]: tauValue(taus.spread, ctx),
          [TAU_SPREAD]: tauValue(taus.spread, ctx),
        }),
  };

  const parentOf = (id: ProfileId): Parent => {
    const r = ratingOf(id);
    if (r !== undefined) {
      const d = r - (rRef as number);
      const b = betaV as ProfileValue;
      return {
        value: ratingDefault(id) as number,
        total: Math.abs(d) * b.total,
        extraTau: 0,
        ref: refOf(AI_POPULATION, RATING_GUESS),
        coeff: d,
        read: { key: RATING_GUESS, x: beta as number, own: b.own, total: b.total },
      };
    }
    // a person: driver defaults' value; an AI driver the ratings file misses: its population's mean, widened (design §2)
    return { value: population.value, total: population.sd, extraTau: ratingsSpread, ref: refOf(pop, KEY), coeff: 1, read: { key: KEY, x: population.value, own: population.sd, total: population.sd } };
  };

  // 3. each profile pulled toward its parent (R65); without data exactly its parent ± its between spread (C86, R63)
  for (const id of [...named].sort()) {
    const t = taus.byProfile[id];
    const levelTaus =
      t === undefined
        ? {
            [TAU_ROUND]: noDataTauValue(taus.population.round, taus.spread, ctx, refOf(pop, TAU_ROUND)),
            [TAU_SESSION]: noDataTauValue(taus.population.session, taus.spread, ctx, refOf(pop, TAU_SESSION)),
          }
        : { [TAU_ROUND]: tauValue(t.round, ctx), [TAU_SESSION]: tauValue(t.session, ctx) };
    const parent = parentOf(id);
    const between = Math.hypot(tb, parent.extraTau);
    const o = own.get(id);
    if (o === undefined) {
      out[id] = { ...out[id], [KEY]: value(parent.value, Math.hypot(between, parent.total), tb, { ctx, sensitivities: { [parent.ref]: parent.coeff }, noData: true }), ...levelTaus };
      continue;
    }
    const d = data.get(id) as ProfileData;
    const pulled = (x: { value: number; se: number }, mean: number) => tShrink(x, { mean, tauBetween: between }, nu);
    const p = pulled(o, parent.value);
    const sensitivities: Record<ValueRef, number> = {};
    let variance = p.sd * p.sd;
    // the sensitivities (math §8.1, R18): the one helper's secants over the read's own spread within its range; the
    // parent's in the value it rests on (β, its mean moving by the coefficient; or the population's value)
    {
      const pr = parent.read;
      const sens = secantOf((by) => pulled(o, parent.value + parent.coeff * by).value, pr.x, pr.own, pr.key, p.value);
      sensitivities[parent.ref] = sens;
      variance += (sens * pr.total) ** 2;
    }
    // a read value moves each session's observation linearly (dy): the GLS mean at the profile's τs, pulled
    const tt = t ?? taus.population;
    const at = { round: tt.round.median, session: tt.session.median };
    const refs = new Set<ValueRef>();
    for (const g of d.groups) for (const r of Object.keys(g.dy) as ValueRef[]) refs.add(r);
    for (const r of [...refs].sort()) {
      const [rp, rk] = splitRef(r);
      const rv = read(rp, rk);
      const x = numberOf(rv);
      if (rv === undefined || x === undefined) continue;
      const f = (by: number): number => pulled(glsValue(shifted(d.groups, r, by), at), parent.value).value;
      const sens = secantOf(f, x, rv.own, rk);
      if (sens === 0) continue;
      sensitivities[r] = sens;
      variance += (sens * rv.total) ** 2;
    }
    out[id] = { ...out[id], [KEY]: value(p.value, Math.sqrt(variance), p.sd, { ctx, sensitivities, sessions: d.sessions, df: Math.max(0, d.groups.length - 1) }), ...levelTaus };
  }
}

/** Every stage in order (the cut): the persons' reference holds the AI drivers at the AI stage's values, fixed. */
function estimateDrivers(s: DriverStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const out: ProfileValues = {};
  const priorAt = (l: DriverLap): number | undefined => numberOf(prior(l.driver, KEY));
  // each session's predictions once, both stages read them
  const preps = s.map((session) => (session.weight > 0 ? prepare(session, read) : null));
  for (const st of STAGES) {
    const priorOf =
      st.role === 'ai' ? priorAt : (l: DriverLap): number | undefined => (l.role === 'ai' ? (numberOf(out[l.driver]?.[KEY]) ?? priorAt(l)) : priorAt(l));
    estimateStage(st.role, st.population, s, preps, prior, read, ctx, out, priorOf);
  }
  return out;
}

/** One session's value of each driver role it observes (contract change 5), in pctLap (review F2); the other drivers at their read values. */
function observeDrivers(s: DriverStat, read: ReadValue, ctx: EstimatorCtx): Record<ValueRef, Observation> {
  const values: Record<ValueRef, Observation> = {};
  const windowMs = DRIVER_PACE_CONFIG.read({ config: ctx.config } as never).fieldWindowMs;
  const priorOf = (l: DriverLap): number | undefined => numberOf(read(l.driver, KEY));
  for (const session of s) {
    const prep = prepare(session, read);
    for (const st of STAGES) {
      for (const [id, o] of sessionDrivers(session, prep, st.role, priorOf, windowMs)) {
        if (!(o.v > 0) || !Number.isFinite(o.v)) continue;
        values[refOf(id, KEY)] = { kind: 'normal', value: o.y, variance: o.v, df: Math.max(0, o.n - 1), sensitivities: o.dy };
      }
    }
  }
  return values;
}

// ---------------------------------------------------------------------------------------------------------------------
// The declaration

function offsetEstimator(): Estimator<DriverStat> {
  return {
    id: ID,
    unit: UNIT,
    entries: ENTRIES,
    blockBecause:
      "a driver role's push pace with its own level spreads: its round and session τ (each profile's, toward its population's, R61) and the between spread around its parents are learned from the same profiles' sessions they pull (math §3.2, §4.3)",
    isolatedBy:
      "every driver alike (R60): each driver role's dry clean laps of push sessions (practice, qualifying; R44), outside warm-up windows, against the leave-one-out field (fieldReference: the other car slots' laps in a race-clock window, each against its full learned prediction, the other drivers at their prior, R42, R46, R49), net of its car's learned offset (none in an equal-car session) and of every learned value the lap formula holds (R44), ÷ T (session-levels.base, through subtracts); AI drivers against AI-driven laps only, persons after the whole AI stage with its values fixed (the cut)",
    // β through its estimator (R89: the AI parent's slope, learned before the offset)
    reads: [CAR_OFFSET, 'tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.field-lap-noise', 'tyre-pace.driver-lap-noise', 'tyre-pace.loss-scale', 'track-evolution.fuel-evolution', RATING_GUESS_ID],
    subtracts: [BASE, RACE_MODE, DIFFICULTY_SLOPE, PACE_REF, PACE_RATING, PACE_SD], // the rating parent's game-stated inputs (C62a; B11FIX)
    kind: 'quick',
    version: VERSION,
    parents: {
      [KEY]: { aiDriver: { rating: true }, person: { profile: DRIVER_DEFAULTS, key: KEY }, aiPopulation: null, driverDefaults: null },
      [TAU_ROUND]: { aiDriver: { profile: AI_POPULATION, key: TAU_ROUND }, person: { profile: DRIVER_DEFAULTS, key: TAU_ROUND }, aiPopulation: null, driverDefaults: null },
      [TAU_SESSION]: { aiDriver: { profile: AI_POPULATION, key: TAU_SESSION }, person: { profile: DRIVER_DEFAULTS, key: TAU_SESSION }, aiPopulation: null, driverDefaults: null },
      [TAU_ROUND_SPREAD]: { aiPopulation: null, driverDefaults: null },
      [TAU_SPREAD]: { aiPopulation: null, driverDefaults: null },
      [TAU_BETWEEN]: { aiPopulation: null, driverDefaults: null },
    },
    measure: (slice) => measureDrivers(slice),
    empty: [],
    combine,
    subtract,
    discount,
    estimate: (s, prior, read, ctx) => estimateDrivers(s, prior, read, ctx),
    fromValue: () => [],
    observe: (s, read, ctx) => ({ values: observeDrivers(s, read, ctx), blocks: [] }),
  };
}

// =====================================================================================================================
// E9: `driver-pace.difficulty-slope` and `driver-pace.race-mode` (race model Plan 2 E9; math §2.1, §3.1, §3.2, §4.3,
// §5.4; design §2, §8; entry keys §3; R8, R44, R55, R60, R61, R63, R65, R68; review C9, F1, I5; rulings Q1 a, Q2 a;
// C31, C62a, C86): two kind-2 values inside the driver role's pace term, every driver alike (R60). Neither learns a
// level τ (kind 2); both are pulled toward their parent through `tShrink` (R65), the between spread learned from the
// profiles' own values (`tauPosterior`, μ integrated out), without data exactly the parent ± that spread (C86, R63).

const SLOPE_ID = 'driver-pace.difficulty-slope';
const MODE_ID = 'driver-pace.race-mode';
const LEVELS_ID = 'session-levels.levels';
const SLOPE_TAU_BETWEEN = `${DIFFICULTY_SLOPE}.tauBetween`;
const MODE_TAU_BETWEEN = `${RACE_MODE}.tauBetween`;
const MODE_RL_BETWEEN = `${RACE_MODE}.raceLengthBetween`;
/** δ_diff, the global AI difficulty slope (on the AI driver population): every driver's difficulty slope's parent. */
const GLOBAL_SLOPE = 'session-levels.difficultySlope';
const PUSH_KINDS: readonly string[] = ['practice', 'qualifying'];

const entriesOfEstimator = (id: string): readonly EntryKey[] => ALL_ENTRIES.filter((e) => e.estimator === id && !e.key.includes('#')).map((e) => e.key);

/** A root's value: `prior`'s where it holds one, else its declared default (flagged no data). */
const rootValue = (prior: ReadValue, profile: ProfileId, key: EntryKey, ctx: EstimatorCtx): ProfileValue => {
  const v = prior(profile, key);
  if (v !== undefined && numberOf(v) !== undefined) return v as ProfileValue;
  const d = declaredOf(key);
  return value(d.value, d.spread, d.spread, { ctx, noData: true });
};

/** A read value as a number, total and own spread; `fallback` (a declared key) where `read` holds none. */
const readNumber = (read: ReadValue, profile: ProfileId, key: EntryKey, fallback: EntryKey = key): { value: number; total: number; own: number } => {
  const v = read(profile, key);
  const x = numberOf(v);
  if (v !== undefined && x !== undefined) return { value: x, total: v.total, own: v.own };
  const d = declaredOf(fallback);
  return { value: d.value, total: d.spread, own: d.spread };
};

/**
 * A driver role's offset τ (round or session): its own where learned; a profile never learned has its population's
 * (R61: with no data of its own a profile's τ is its population's, as `noDataTaus` checks); else the declared one.
 */
const offsetTau = (read: ReadValue, profile: ProfileId, population: ProfileId, key: EntryKey): number => {
  const own = read(profile, key);
  if (own !== undefined && own.source.kind === 'learned' && numberOf(own) !== undefined) return numberOf(own) as number;
  return numberOf(read(population, key)) ?? numberOf(own) ?? declaredOf(key).value;
};

/** The between spread of `key` over `deviations` (μ integrated out), else its root as it stands. */
const betweenSpread = (deviations: readonly { y: number; v: number }[], prior: ReadValue, holder: ProfileId, key: EntryKey, ctx: EstimatorCtx): ProfileValue =>
  deviations.length === 0 ? rootValue(prior, holder, key, ctx) : tauValue(tauPosterior(deviations, logPrior(prior(holder, key), declaredOf(key)), 401, ctx.hyper.nu), ctx);

/** A population's value from its profiles' own values (weights `1 / (se² + τ_b²)`), toward its root. */
const populationValue = (own: readonly { value: number; se: number }[], tb: number, root: ProfileValue): { value: number; sd: number } => {
  const r = { value: numberOf(root) as number, spread: root.total };
  if (own.length === 0) return { value: r.value, sd: r.spread };
  let sw = 0;
  let swy = 0;
  for (const o of own) {
    const w = 1 / (o.se * o.se + tb * tb);
    sw += w;
    swy += w * o.value;
  }
  const s = shrink(swy / sw, 1 / Math.sqrt(sw), r.value, r.spread);
  return { value: s.value, sd: s.spread };
};

/**
 * A profile's own value `o` pulled toward `parent` (R65) with between spread `tb`, its total spread with the parent's
 * and `extra` (the read values' part, given each read's factor from the own value to the pulled one); its
 * sensitivities (math §8.1, R18) the one helper's secants over each read's own spread within its range: the parent's
 * through the pull, and each read value of `dOwn` (its derivative of the own value, linear: the observations are)
 * through the own value and the pull, the read as `read` gives it (its learned value; ruling IM Q1 a, for a race's own
 * session value too). A read `read` lacks: the pull's factor at the own value's spread × its derivative.
 */
const pulledValue = (
  o: { value: number; se: number },
  parent: { value: number; total: number; own: number; ref: ValueRef },
  tb: number,
  dOwn: Readonly<Record<ValueRef, number>>,
  read: ReadValue,
  extra: (k: (r: ValueRef) => number) => number,
  ctx: EstimatorCtx,
  sessions: readonly SessionRef[],
  df: number,
): ProfileValue => {
  const nu = ctx.hyper.nu;
  const pulled = (x: { value: number; se: number }, mean: number) => tShrink(x, { mean, tauBetween: tb }, nu);
  const p = pulled(o, parent.value);
  const dMean = secantOf((by) => pulled(o, parent.value + by).value, parent.value, parent.own, splitRef(parent.ref)[1], p.value);
  const k = secantOf((by) => pulled({ ...o, value: o.value + by }, parent.value).value, o.value, o.se, undefined, p.value);
  const sensitivities: Record<ValueRef, number> = { [parent.ref]: dMean };
  const factor = new Map<ValueRef, number>();
  for (const [r, d] of Object.entries(dOwn) as [ValueRef, number][]) {
    if (d === 0 || r === parent.ref) continue;
    const [rp, rk] = splitRef(r);
    const rv = read(rp, rk);
    const x = numberOf(rv);
    const sens = rv === undefined || x === undefined ? k * d : secantOf((by) => pulled({ ...o, value: o.value + d * by }, parent.value).value, x, rv.own, rk, p.value);
    sensitivities[r] = sens;
    factor.set(r, sens / d);
  }
  const variance = p.sd * p.sd + (dMean * parent.total) ** 2 + extra((r) => factor.get(r) ?? k);
  return value(p.value, Math.sqrt(variance), p.sd, { ctx, sensitivities, sessions, df });
};

/** A profile without data of its own: exactly its parent ± √(τ_b² + the parent's total), own τ_b (C86, R63). */
const parentValue = (parent: { value: number; total: number; ref: ValueRef }, tb: number, ctx: EstimatorCtx): ProfileValue =>
  value(parent.value, Math.hypot(tb, parent.total), tb, { ctx, sensitivities: { [parent.ref]: 1 }, noData: true });

// ---------------------------------------------------------------------------------------------------------------------
// The difficulty slope (math §5.4, R8; review C9; ruling Q1 a)
//
// One session's statistic (quick, raw values only, C31): its ref, round, age weight, lobby difficulty and the AI drivers
// that drove counted AI laps in it (the offset's own lap rule, `measureDrivers`: push sessions only), with the drivers
// its association names. `estimate` reads each such driver's session value of `driver-pace.offset` (its `levelReads`,
// R38, R40): θ_s = p_d + u_d,w + u_d,s + (δ_d − δ_read) · (D − 90), the offset having subtracted the slope `read` gives
// (δ_read, `read(d, difficultySlope)`). The trend of θ_s against D − 90 across rounds (GLS, the intercept flat and
// integrated out; each round's sessions sharing its round level τ_d,W, each its session level τ_d,S, the offset's τs of
// the profile, else its population's; age weights multiplying each session's precision) is δ_d − δ_read, so the
// driver's own slope is δ_read + the trend ± its spread. One difficulty across every round: no trend, no data. Each AI
// driver pulled toward the global slope δ_diff (`session-levels.difficultySlope`, the AI driver population's). A person
// has no difficulty input (its frames carry no difficulty term; design §1 goal 2, ruling E9 Q1 c1): the estimate holds
// no value for a person or driver defaults, which keep the run snapshot's (declared) value: never learned, never read.
// The AI population's own value is a root, from its drivers' slopes toward its declared default. A session's own slope
// does not exist (one difficulty per session): `observe` gives none.

type SlopeSession = {
  ref: SessionRef;
  round: string;
  weight: number;
  difficulty: number | null;
  /** The AI drivers with counted AI laps (the offset's rule): whose session value of the offset exists. */
  drove: readonly ProfileId[];
  /** The AI drivers its association names (a person's slope is never learned). */
  named: readonly ProfileId[];
};
type SlopeStat = readonly SlopeSession[];

function measureSlope(slice: DeepReadonly<SessionSlice>): SlopeStat {
  const s = measureDrivers(slice)[0] as DriverSession;
  const drove = [...new Set(s.laps.filter((l) => l.role === 'ai').map((l) => l.driver))].sort();
  return [{ ref: s.ref, round: s.round, weight: 1, difficulty: s.difficulty, drove, named: s.named.ai }];
}

/** One session's value of the trend: `y ± √v` at `x` = D − 90, its round, age weight and the session value's sensitivities. */
type TrendPoint = { y: number; v: number; x: number; a: number; round: string; dy: Readonly<Record<ValueRef, number>>; ref: SessionRef };

/**
 * The GLS slope of `y` on `x` with a flat intercept: each round's points sharing a round level (τ_R², ÷ the round's mean
 * age weight), each point its own (τ_S²) and its spread (÷ its age weight). Its value, spread and each point's
 * coefficient (b = Σ c_i y_i); null where the points hold no trend (one difficulty).
 */
function trend(points: readonly TrendPoint[], tauR: number, tauS: number): { b: number; se: number; c: number[] } | null {
  const rounds = new Map<string, number[]>();
  points.forEach((p, i) => rounds.set(p.round, [...(rounds.get(p.round) ?? []), i]));
  const q1 = new Float64Array(points.length);
  const qx = new Float64Array(points.length);
  for (const idx of rounds.values()) {
    const meanA = idx.reduce((s, i) => s + (points[i] as TrendPoint).a, 0) / idx.length;
    const w = (tauR * tauR) / meanA;
    let su = 0;
    let sux = 0;
    const u = idx.map((i) => {
      const p = points[i] as TrendPoint;
      const ui = p.a / (p.v + tauS * tauS);
      su += ui;
      sux += ui * p.x;
      return ui;
    });
    const k = 1 + w * su;
    idx.forEach((i, j) => {
      const ui = u[j] as number;
      q1[i] = ui - (w * ui * su) / k;
      qx[i] = ui * (points[i] as TrendPoint).x - (w * ui * sux) / k;
    });
  }
  let a00 = 0;
  let a01 = 0;
  let a11 = 0;
  points.forEach((p, i) => {
    a00 += q1[i] as number;
    a01 += (q1[i] as number) * p.x;
    a11 += (qx[i] as number) * p.x;
  });
  const det = a00 * a11 - a01 * a01;
  if (!(a00 > 0) || !(det > 1e-9 * a00 * a11)) return null;
  const c = points.map((_, i) => (a00 * (qx[i] as number) - a01 * (q1[i] as number)) / det);
  const b = points.reduce((s, p, i) => s + (c[i] as number) * p.y, 0);
  return { b, se: Math.sqrt(a00 / det), c };
}

function estimateSlopes(s: SlopeStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const out: ProfileValues = {};
  const named = new Set<ProfileId>();
  const points = new Map<ProfileId, TrendPoint[]>();
  for (const session of s) {
    for (const p of session.named) named.add(p);
    if (!(session.weight > 0) || session.difficulty === null) continue;
    for (const d of session.drove) {
      const v = read(d, KEY, session.ref);
      const y = numberOf(v);
      if (v === undefined || y === undefined) continue;
      points.set(d, [...(points.get(d) ?? []), { y, v: v.total * v.total, x: session.difficulty - DIFFICULTY_CENTRE, a: session.weight, round: session.round, dy: v.sensitivities, ref: session.ref }]);
    }
  }
  named.delete(AI_POPULATION);

  // each AI driver's data-only slope: the slope the offset subtracted plus the trend of its session values
  const own = new Map<ProfileId, { value: number; se: number; dOwn: Record<ValueRef, number>; sessions: SessionRef[]; n: number }>();
  for (const [d, ps] of [...points].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const subtracted = numberOf(read(d, DIFFICULTY_SLOPE));
    if (subtracted === undefined) continue;
    const t = trend(ps, offsetTau(read, d, AI_POPULATION, TAU_ROUND), offsetTau(read, d, AI_POPULATION, TAU_SESSION));
    if (t === null) continue;
    const dOwn: Record<ValueRef, number> = {};
    ps.forEach((p, i) => {
      for (const [r, x] of Object.entries(p.dy) as [ValueRef, number][]) {
        // the slope the session values subtracted cancels against the one added back (Σ c_i x_i = 1)
        if (splitRef(r)[1] === DIFFICULTY_SLOPE) continue;
        dOwn[r] = (dOwn[r] ?? 0) + (t.c[i] as number) * x;
      }
    });
    own.set(d, { value: subtracted + t.b, se: t.se, dOwn, sessions: [...new Set(ps.map((p) => p.ref))], n: ps.length });
  }

  const parent = { ...readNumber(read, AI_POPULATION, GLOBAL_SLOPE), ref: refOf(AI_POPULATION, GLOBAL_SLOPE) };
  const deviations = [...own.values()].map((o) => ({ y: o.value - parent.value, v: o.se * o.se }));
  const tbValue = betweenSpread(deviations, prior, AI_POPULATION, SLOPE_TAU_BETWEEN, ctx);
  const tb = numberOf(tbValue) as number;
  const aiRoot = rootValue(prior, AI_POPULATION, DIFFICULTY_SLOPE, ctx);
  const pop = populationValue([...own.values()], tb, aiRoot);
  out[AI_POPULATION] = {
    [DIFFICULTY_SLOPE]: own.size === 0 ? aiRoot : value(pop.value, pop.sd, pop.sd, { ctx, sessions: [...new Set([...own.values()].flatMap((o) => o.sessions))] }),
    [SLOPE_TAU_BETWEEN]: tbValue,
  };
  for (const d of [...new Set([...named, ...own.keys()])].sort()) {
    const o = own.get(d);
    out[d] = { [DIFFICULTY_SLOPE]: o === undefined ? parentValue(parent, tb, ctx) : pulledValue(o, parent, tb, o.dOwn, read, () => 0, ctx, o.sessions, Math.max(0, o.n - 2)) };
  }
  return out;
}

function slopeEstimator(): Estimator<SlopeStat> {
  return {
    id: SLOPE_ID,
    unit: UNIT,
    entries: entriesOfEstimator(SLOPE_ID),
    blockBecause: "a driver's own difficulty slope and the AI population's between spread around the global slope rest on the same drivers' trends (math §4.3): the spread is learned from the slopes it pulls",
    isolatedBy:
      "the trend of an AI driver's round levels against lobby difficulty across rounds (math §5.4, R8): its push sessions' own values of driver-pace.offset (levelReads, review C9), each net of the slope the offset subtracted, regressed on D − 90 with the round level τ_d,W as the scatter around the trend; one difficulty gives no trend",
    reads: [LEVELS_ID, ID],
    levelReads: [ID],
    kind: 'quick',
    version: VERSION,
    parents: {
      [DIFFICULTY_SLOPE]: { aiDriver: { profile: AI_POPULATION, key: GLOBAL_SLOPE }, person: null, aiPopulation: null, driverDefaults: null },
      [SLOPE_TAU_BETWEEN]: { aiPopulation: null },
    },
    measure: (slice) => measureSlope(slice),
    empty: [],
    combine: (a, b) => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
    subtract: (a, b) => subtractSessions(a, b),
    discount: (s, factor) => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor }))),
    estimate: (s, prior, read, ctx) => estimateSlopes(s, prior, read, ctx),
    fromValue: () => [],
    observe: () => ({ values: {}, blocks: [] }),
  };
}

/** `a` less its last sessions `b` (a list statistic's subtract). */
function subtractSessions<T>(a: readonly T[], b: readonly T[]): readonly T[] {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('driver-pace: subtracting more sessions than the statistic holds');
  a.slice(a.length - b.length).forEach((s, i) => {
    if (JSON.stringify(s) !== JSON.stringify(b[i])) throw new Error('driver-pace: subtracting a session that is not the last ones combined');
  });
  return a.slice(0, a.length - b.length);
}

// ---------------------------------------------------------------------------------------------------------------------
// Race mode (math §2.1, §5.3; review F1, I5; R44, R55, R60, R68; ruling Q2 a)
//
// One session's statistic (quick, raw values only, C31): every session its ref, round, kind and named drivers; a race
// (not equal-car: the equalised car's pace is unknown, Q2 a) its counted laps by the offset's lap rule (clean, outside
// warm-up windows, a named dry slick, fuel and wear known). A race lap's own value is its time less its absolute push
// prediction by the one lap formula (`lapFormulaMs`, race mode at 0): T and the driver's push pace as `read` gives them
// for that race (in learning their session values there: the round levels given the round's push sessions, review I5;
// in a run the snapshot's), and every other learned value the formula holds (R44), ÷ T. Never against the field
// reference (review F1), and the race's shared E ignored: each driver's race observation independent (R55). A driver
// role's race value is the mean over its laps, its variance its lap noise over them ÷ T² (`observe`); `estimate` pools
// a driver's races by precision, each race's variance widened by the role's race-session level (ν / (ν − 2) · τ_d,S²) (age weights multiplying it), each race taught only when its round has a push session
// (D3: one in the statistic, or the race's own push reference in the read), the read values' spreads carried by their sensitivities (a race's own reads, its session values,
// independent between races; the learned ones shared). The cut (R60): the AI stage on AI-driven laps, persons after
// on human-driven ones; no value of one stage reads the other's. Each driver pulled toward its population's race mode;
// the populations' values from their drivers' toward their roots.

type ModeSession = DriverSession & { kind: SessionSlice['kind'] };
type ModeStat = readonly ModeSession[];

function measureMode(slice: DeepReadonly<SessionSlice>): ModeStat {
  const s = measureDrivers(slice, ['race'], { equalCars: false })[0] as DriverSession;
  return [{ ...s, kind: slice.kind }];
}

/** One race's value of one driver role: `y ± √v` (pctLap), its laps, each read value's derivative and the totals read. */
type RaceObs = { y: number; v: number; n: number; dy: Record<ValueRef, number>; totals: Record<ValueRef, number> };

/** Each driver role of `role` in race `s`: the mean of its laps' own values, from `prep` (the absolute push prediction). */
function raceDrivers(prep: Prepared | null, role: Role): Map<ProfileId, RaceObs> {
  const out = new Map<ProfileId, RaceObs>();
  if (prep === null) return out;
  const nr = prep.refs.length;
  const T = prep.baseMs;
  const acc = new Map<ProfileId, { n: number; sum: number; noise: number; dy: Float64Array }>();
  prep.laps.forEach((l, k) => {
    if (l.role !== role) return;
    let a = acc.get(l.driver);
    if (a === undefined) {
      a = { n: 0, sum: 0, noise: 0, dy: new Float64Array(nr) };
      acc.set(l.driver, a);
    }
    const sigma = prep.sigma[k] as number;
    a.sum += l.ms - (prep.predMs[k] as number);
    a.n += 1;
    a.noise += sigma * sigma;
    for (let j = 0; j < nr; j++) a.dy[j] = (a.dy[j] as number) - (prep.D[k * nr + j] as number);
  });
  for (const [driver, a] of acc) {
    const y = a.sum / a.n / T;
    const dy: Record<ValueRef, number> = {};
    const totals: Record<ValueRef, number> = {};
    for (let j = 0; j < nr; j++) {
      const x = (a.dy[j] as number) / a.n / T - (j === 0 ? y / T : 0);
      if (x === 0) continue;
      dy[prep.refs[j] as ValueRef] = x;
      totals[prep.refs[j] as ValueRef] = prep.totals[j] as number;
    }
    out.set(driver, { y, v: a.noise / (a.n * a.n) / (T * T), n: a.n, dy, totals });
  }
  return out;
}

/** The race's laps with their absolute push predictions at `read` for that race. */
const prepareRace = (s: ModeSession, read: ReadValue): Prepared | null => (s.laps.length === 0 ? null : prepare(s, (p, k) => read(p, k, s.ref), true));

/** One profile's race: its value, variance (with its race session level), age weight, derivatives and the totals read, and which reads are the race's own. */
type ModeGroup = { y: number; v: number; a: number; dy: Readonly<Record<ValueRef, number>>; totals: Readonly<Record<ValueRef, number>>; local: ReadonlySet<ValueRef>; ref: SessionRef };

/**
 * Per stage (driver role and its population), per driver role, its races that teach (their round has a push session;
 * weight > 0); each race prepared once for both roles. Each race's variance holds the role's race-session level besides
 * its lap noise (E9 round 2 Q2 b; R55: each race independent, so the spread counts races, not laps): the offset's τ_d,S
 * of the role (its own where learned, else its population's, R61), a Student-t level entering the normal approximation
 * as ν / (ν − 2) · τ² (the chain's one rule).
 */
function modeData(s: ModeStat, read: ReadValue, nu: number): Map<Role, Map<ProfileId, ModeGroup[]>> {
  const levelFactor = predictiveFactor(nu);
  const pushRounds = new Set(s.filter((x) => x.weight > 0 && PUSH_KINDS.includes(x.kind)).map((x) => x.round));
  const out = new Map<Role, Map<ProfileId, ModeGroup[]>>(STAGES.map(({ role }) => [role, new Map()]));
  for (const session of s) {
    if (!(session.weight > 0) || session.kind !== 'race') continue;
    const prep = prepareRace(session, read);
    // the reads that are this race's own (a session value of a levelReads entry), not the learned value every race shares
    const isLocal = new Map<ValueRef, boolean>();
    const localOf = (r: ValueRef): boolean => {
      let x = isLocal.get(r);
      if (x === undefined) {
        const [p, k] = splitRef(r);
        const here = read(p, k, session.ref);
        const learned = read(p, k);
        x = here !== learned && (numberOf(here) !== numberOf(learned) || here?.total !== learned?.total);
        isLocal.set(r, x);
      }
      return x;
    };
    for (const { role, population } of STAGES) {
      const data = out.get(role) as Map<ProfileId, ModeGroup[]>;
      for (const [d, o] of raceDrivers(prep, role)) {
        if (!(o.v > 0) || !Number.isFinite(o.v)) continue;
        const tauS = offsetTau(read, d, population, TAU_SESSION);
        const v = o.v + levelFactor * tauS * tauS;
        const local = new Set((Object.keys(o.dy) as ValueRef[]).filter(localOf));
        // D3 (run5 revision D3): a race teaches when its round has a push session, decided apart from what the chain
        // combines: a push session of its round in the statistic, or its own push reference in the read (R88's
        // `roundPush` session values, which a round without a push session has none of)
        if (!pushRounds.has(session.round) && local.size === 0) continue;
        data.set(d, [...(data.get(d) ?? []), { y: o.y, v, a: session.weight, dy: o.dy, totals: o.totals, local, ref: session.ref }]);
      }
    }
  }
  return out;
}

/** One profile's data-only race mode (flat prior): the precision-weighted mean of its races, each read value's derivative, the races' coefficients. */
function modeOwn(groups: readonly ModeGroup[]): { value: number; se: number; dOwn: Record<ValueRef, number>; c: number[] } {
  let prec = 0;
  let sum = 0;
  for (const g of groups) {
    prec += g.a / g.v;
    sum += (g.a / g.v) * g.y;
  }
  const c = groups.map((g) => g.a / g.v / prec);
  const dOwn: Record<ValueRef, number> = {};
  groups.forEach((g, i) => {
    for (const [r, x] of Object.entries(g.dy) as [ValueRef, number][]) dOwn[r] = (dOwn[r] ?? 0) + (c[i] as number) * x;
  });
  return { value: sum / prec, se: 1 / Math.sqrt(prec), dOwn, c };
}

/** The read values' part of a pulled race mode's variance at each read's factor `k` (own value → pulled value): a race's own reads independent, the shared ones together. */
const modeReadVariance = (groups: readonly ModeGroup[], c: readonly number[], kOf: (r: ValueRef) => number): number => {
  let variance = 0;
  const shared = new Map<ValueRef, { d: number; t: number }>();
  groups.forEach((g, i) => {
    for (const [r, x] of Object.entries(g.dy) as [ValueRef, number][]) {
      const t = g.totals[r] ?? 0;
      if (g.local.has(r)) variance += (kOf(r) * (c[i] as number) * x * t) ** 2;
      else {
        const e = shared.get(r) ?? { d: 0, t };
        e.d += (c[i] as number) * x;
        shared.set(r, e);
      }
    }
  });
  for (const [r, { d, t }] of shared) variance += (kOf(r) * d * t) ** 2;
  return variance;
};

function estimateModes(s: ModeStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const out: ProfileValues = {};
  const byRole = modeData(s, read, ctx.hyper.nu);
  for (const { role, population } of STAGES) {
    const named = new Set<ProfileId>();
    for (const session of s) for (const p of session.named[role]) named.add(p);
    const data = byRole.get(role) as Map<ProfileId, ModeGroup[]>;
    for (const d of data.keys()) named.add(d);
    named.delete(AI_POPULATION);
    named.delete(DRIVER_DEFAULTS);
    const own = new Map([...data].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([d, gs]) => [d, modeOwn(gs)] as const));
    const tbValue = betweenSpread([...own.values()].map((o) => ({ y: o.value, v: o.se * o.se })), prior, population, MODE_TAU_BETWEEN, ctx);
    const tb = numberOf(tbValue) as number;
    const root = rootValue(prior, population, RACE_MODE, ctx);
    const pop = populationValue([...own.values()], tb, root);
    const sessions = [...new Set([...data.values()].flatMap((gs) => gs.map((g) => g.ref)))];
    out[population] = {
      [RACE_MODE]: own.size === 0 ? root : value(pop.value, pop.sd, pop.sd, { ctx, sessions }),
      [MODE_TAU_BETWEEN]: tbValue,
      // the settings' spread about the pooled race mode: a root, learned by M7a's setting pool (R68), never here
      [MODE_RL_BETWEEN]: rootValue(prior, population, MODE_RL_BETWEEN, ctx),
    };
    const parent = { value: pop.value, total: pop.sd, own: pop.sd, ref: refOf(population, RACE_MODE) };
    for (const d of [...named].sort()) {
      const o = own.get(d);
      const gs = data.get(d) ?? [];
      out[d] = {
        [RACE_MODE]:
          o === undefined
            ? parentValue(parent, tb, ctx)
            : pulledValue(o, parent, tb, o.dOwn, read, (k) => modeReadVariance(gs, o.c, k), ctx, [...new Set(gs.map((g) => g.ref))], Math.max(0, gs.length - 1)),
      };
    }
  }
  return out;
}

function modeEstimator(): Estimator<ModeStat> {
  return {
    id: MODE_ID,
    unit: UNIT,
    entries: entriesOfEstimator(MODE_ID),
    blockBecause: "a driver's race mode, its population's between spread and the race-length spread rest on the same drivers' races (math §4.3; R68): the spreads are learned from the values they pull",
    isolatedBy:
      "a round's race laps outside warm-up windows against the round's absolute push prediction: every learned value the lap formula holds plus the round levels given the round's push sessions (T and the driver's push pace through levelReads, review I5), never against the field reference (review F1); each driver's race observation independent, the race's shared E ignored (R55); only rounds with a push session and a race; equal-car races none (Q2 a); AI-driven laps for AI drivers, persons after on human-driven laps (the cut)",
    reads: [CAR_OFFSET, 'tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.field-lap-noise', 'tyre-pace.driver-lap-noise', 'tyre-pace.loss-scale', 'track-evolution.fuel-evolution', LEVELS_ID, ID, SLOPE_ID],
    levelReads: [ID, LEVELS_ID],
    // R88 (run5 revision §1): race mode is the gap between race pace and push pace, so it alone reads its upstream levels
    // at its round's push sessions (review 3 N2: the race's own observation never enters that reference)
    levelsAt: 'roundPush',
    kind: 'quick',
    version: VERSION,
    parents: {
      [RACE_MODE]: { aiDriver: { profile: AI_POPULATION, key: RACE_MODE }, person: { profile: DRIVER_DEFAULTS, key: RACE_MODE }, aiPopulation: null, driverDefaults: null },
      [MODE_TAU_BETWEEN]: { aiPopulation: null, driverDefaults: null },
      [MODE_RL_BETWEEN]: { aiPopulation: null, driverDefaults: null },
    },
    measure: (slice) => measureMode(slice),
    empty: [],
    combine: (a, b) => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
    subtract: (a, b) => subtractSessions(a, b),
    discount: (s, factor) => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor }))),
    estimate: (s, prior, read, ctx) => estimateModes(s, prior, read, ctx),
    fromValue: () => [],
    // one race's own value of each driver role it observes (pctLap), the reads as `read` gives them
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      for (const session of s) {
        if (session.kind !== 'race') continue;
        const prep = prepareRace(session, read);
        for (const { role } of STAGES) {
          for (const [d, o] of raceDrivers(prep, role)) {
            if (!(o.v > 0) || !Number.isFinite(o.v)) continue;
            values[refOf(d, RACE_MODE)] = { kind: 'normal', value: o.y, variance: o.v, df: Math.max(0, o.n - 1), sensitivities: o.dy };
          }
        }
      }
      return { values, blocks: [] };
    },
    // R68: one setting group's data-only race mode per driver role (flat prior, no parent, no pull; kind 2: no τs)
    estimateGroup: (s, read, _taus, ctx) => {
      const values: Record<ValueRef, { value: number; se: number }> = {};
      for (const data of modeData(s, read, ctx.hyper.nu).values()) {
        for (const [d, gs] of data) {
          const o = modeOwn(gs);
          values[refOf(d, RACE_MODE)] = { value: o.value, se: o.se };
        }
      }
      return { values, blocks: [], rates: {} };
    },
  };
}

// =====================================================================================================================
// β, `driver-pace.rating-guess` (simulator switch Task R; R89; math §5.2; entry keys §1–§3; design §2, §8; R44, R58,
// R61, R70; C31, C62a, C86): an AI driver's push pace per pace-rating point (`driver-pace.ratingGuess`), a population
// value of the AI driver population (kind 3: no level, `observe` gives nothing), learned within teams, so car pace never
// enters it (R89).
//
// One statistic (quick, raw values only, C31): each push session's AI-driven counted laps by the offset's lap rule
// (`measureDrivers` at the entry's teaching kinds, practice and qualifying, R44, R58), each with its team (the
// association's car; a team runs two cars). Per session and team with two AI drivers a < b, both rated: the difference
// of their laps' mean own residual (the lap formula's prediction without car or driver term, `prepare`) ÷ T,
// `d = β (r_a − r_b) + (o_a − o_b) + (u_a,w − u_b,w) + (u_a,s − u_b,s) + e`: the car, the session's field and r_ref
// cancel. Each driver's own deviation from its rating term `o` (τ_b, `driver-pace.offset.tauBetween`) is shared by every
// observation of that driver, its round level (τ_W) by its pair's observations of one round, its session level (τ_S)
// and the lap noise each observation's own; the level τs the stage before's (`subtracts`; a driver's own where learned,
// else its population's, R61), each a Student-t level in the normal approximation (ν / (ν − 2) · τ², the chain's one
// rule). τ_b on a grid in log τ_b, its prior τ_b's parent (its declared default; the stage before's τ_b was learned from
// these same laps); at each τ_b β normal–normal from its root parent (the prior's value, else the declared β_guess ± its
// spread, C86); the estimate the mixture over the grid. Without a pair: exactly the root (C86).

const RATING_GUESS_ID = 'driver-pace.rating-guess';
/** The entry's teaching kinds: practice and qualifying (R44, R58). */
const RATING_GUESS_TEACHES: readonly string[] = entryOf(RATING_GUESS)?.teaches ?? [];
/** The τ_b grid's points (even in log τ_b over its prior ± 8 sds, as `gridPosterior`'s). */
const BETA_GRID = 201;
const BETA_GRID_SDS = 8;

/** One counted AI lap with its team (the car is left out: it cancels within the team, and `prepare` reads none). */
type BetaLap = DriverLap & { team: ProfileId };
type BetaSession = Omit<DriverSession, 'laps'> & { laps: readonly BetaLap[] };
type BetaStat = readonly BetaSession[];

function measureBeta(slice: DeepReadonly<SessionSlice>): BetaStat {
  const s = measureDrivers(slice, RATING_GUESS_TEACHES)[0] as DriverSession;
  const laps: BetaLap[] = [];
  for (const l of s.laps) {
    const team = l.role === 'ai' ? (slice.association.car[l.slot] ?? null) : null;
    if (team !== null) laps.push({ ...l, car: null, team });
  }
  return [{ ...s, named: { ai: [], human: [] }, laps }];
}

/** One session's within-team difference of one pair: `d ± √v` (lap noise) at `x` = r_a − r_b, its round and age weight, `d`'s derivatives in the values read. */
type PairObs = { a: ProfileId; b: ProfileId; x: number; d: number; v: number; w: number; round: string; dy: Record<ValueRef, number>; ref: SessionRef };

/** Each session's pairs (the header): per team two AI drivers with counted laps and a known rating each. */
function pairObservations(s: BetaStat, read: ReadValue): PairObs[] {
  const out: PairObs[] = [];
  for (const session of s) {
    if (!(session.weight > 0)) continue;
    const prep = prepare(session as DriverSession, read);
    if (prep === null) continue;
    const nr = prep.refs.length;
    const T = prep.baseMs;
    type Acc = { n: number; sum: number; noise: number; dsum: Float64Array };
    const byTeam = new Map<ProfileId, Map<ProfileId, Acc>>();
    prep.laps.forEach((l, k) => {
      const { team, driver } = l as BetaLap;
      let drivers = byTeam.get(team);
      if (drivers === undefined) {
        drivers = new Map();
        byTeam.set(team, drivers);
      }
      let a = drivers.get(driver);
      if (a === undefined) {
        a = { n: 0, sum: 0, noise: 0, dsum: new Float64Array(nr) };
        drivers.set(driver, a);
      }
      const sigma = prep.sigma[k] as number;
      a.n += 1;
      a.sum += l.ms - (prep.predMs[k] as number);
      a.noise += sigma * sigma;
      for (let j = 0; j < nr; j++) a.dsum[j] = (a.dsum[j] as number) + (prep.D[k * nr + j] as number);
    });
    for (const drivers of [...byTeam.values()]) {
      if (drivers.size !== 2) continue;
      const [[a, A], [b, B]] = [...drivers].sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0)) as [[ProfileId, Acc], [ProfileId, Acc]];
      const ra = numberOf(read(a, PACE_RATING));
      const rb = numberOf(read(b, PACE_RATING));
      if (ra === undefined || rb === undefined) continue;
      const d = (A.sum / A.n - B.sum / B.n) / T;
      // ∂d/∂r: each driver's mean ∂(−prediction) ÷ T, and for T itself less d / T
      const dy: Record<ValueRef, number> = {};
      for (let j = 0; j < nr; j++) {
        const x = (-(A.dsum[j] as number) / A.n + (B.dsum[j] as number) / B.n) / T - (j === 0 ? d / T : 0);
        if (x !== 0) dy[prep.refs[j] as ValueRef] = x;
      }
      out.push({ a, b, x: ra - rb, d, v: (A.noise / (A.n * A.n) + B.noise / (B.n * B.n)) / (T * T), w: session.weight, round: session.round, dy, ref: session.ref });
    }
  }
  return out;
}

/** `M = L Lᵀ` in place (lower triangle); its log determinant. M symmetric positive definite (I/τ_b² + a graph Laplacian). */
function cholesky(m: Float64Array, n: number): number {
  let logDet = 0;
  for (let j = 0; j < n; j++) {
    let s = m[j * n + j] as number;
    for (let k = 0; k < j; k++) s -= (m[j * n + k] as number) ** 2;
    const l = Math.sqrt(s);
    m[j * n + j] = l;
    logDet += 2 * Math.log(l);
    for (let i = j + 1; i < n; i++) {
      let t = m[i * n + j] as number;
      for (let k = 0; k < j; k++) t -= (m[i * n + k] as number) * (m[j * n + k] as number);
      m[i * n + j] = t / l;
    }
  }
  return logDet;
}

/** `M⁻¹ u` from `cholesky`'s factor. */
function cholSolve(l: Float64Array, n: number, u: Float64Array): Float64Array {
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = u[i] as number;
    for (let k = 0; k < i; k++) s -= (l[i * n + k] as number) * (y[k] as number);
    y[i] = s / (l[i * n + i] as number);
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i] as number;
    for (let k = i + 1; k < n; k++) s -= (l[k * n + i] as number) * (y[k] as number);
    y[i] = s / (l[i * n + i] as number);
  }
  return y;
}

/**
 * β's posterior over the pairs (the header): `V = B + τ_b'² Z Zᵀ` (B block-diagonal per pair and round: each
 * observation's lap noise and session levels, ÷ its age weight, plus the round levels, ÷ the block's mean age weight; Z
 * each observation's +1 for a, −1 for b; τ_b'² = ν / (ν − 2) · τ_b²), by Woodbury over the drivers. At each τ_b of the
 * grid the marginal of the differences with β ~ N(m0, s0²) and β's normal posterior; their mixture's mean and variance,
 * and `c`, the mean's derivative in each observation's d (the grid's weights held).
 */
function betaPosterior(obs: readonly PairObs[], read: ReadValue, prior: { mean: number; sd: number }, tbPrior: TauPrior, nu: number): { mean: number; variance: number; c: Float64Array } {
  const f = predictiveFactor(nu);
  const n = obs.length;
  const drivers = [...new Set(obs.flatMap((o) => [o.a, o.b]))].sort();
  const index = new Map(drivers.map((d, i) => [d, i]));
  const m = drivers.length;
  // each observation's own variance (lap noise and both session levels) ÷ its age weight; each block's round levels
  const tauOf = (d: ProfileId, key: EntryKey): number => offsetTau(read, d, AI_POPULATION, key);
  const c0 = Float64Array.from(obs, (o) => (o.v + f * (tauOf(o.a, TAU_SESSION) ** 2 + tauOf(o.b, TAU_SESSION) ** 2)) / o.w);
  const blockKey = (o: PairObs): string => `${o.a}|${o.b}|${o.round}`;
  const blocks = new Map<string, number[]>();
  obs.forEach((o, k) => blocks.set(blockKey(o), [...(blocks.get(blockKey(o)) ?? []), k]));
  const groups = [...blocks.values()].map((ks) => {
    const o = obs[ks[0] as number] as PairObs;
    const meanA = ks.reduce((s, k) => s + (obs[k] as PairObs).w, 0) / ks.length;
    const w = (f * (tauOf(o.a, TAU_ROUND) ** 2 + tauOf(o.b, TAU_ROUND) ** 2)) / meanA;
    let s1 = 0;
    let logC = 0;
    for (const k of ks) {
      s1 += 1 / (c0[k] as number);
      logC += Math.log(c0[k] as number);
    }
    return { ks, w, s1, kg: 1 + w * s1, logC, ia: index.get(o.a) as number, ib: index.get(o.b) as number };
  });
  const x = Float64Array.from(obs, (o) => o.x);
  const r = Float64Array.from(obs, (o) => o.d - prior.mean * o.x);
  // per block: S(p) = Σ p/c, and pᵀB⁻¹q, Zᵀ B⁻¹ p (B's part, independent of τ_b)
  const sOf = (p: Float64Array) => groups.map((g) => g.ks.reduce((s, k) => s + (p[k] as number) / (c0[k] as number), 0));
  const sx = sOf(x);
  const sr = sOf(r);
  const bForm = (p: Float64Array, q: Float64Array, sp: number[], sq: number[]): number => {
    let s = 0;
    groups.forEach((g, i) => {
      for (const k of g.ks) s += ((p[k] as number) * (q[k] as number)) / (c0[k] as number);
      s -= (g.w * (sp[i] as number) * (sq[i] as number)) / g.kg;
    });
    return s;
  };
  const zt = (sp: number[]): Float64Array => {
    const u = new Float64Array(m);
    groups.forEach((g, i) => {
      const t = (sp[i] as number) / g.kg;
      u[g.ia] = (u[g.ia] as number) + t;
      u[g.ib] = (u[g.ib] as number) - t;
    });
    return u;
  };
  const bxx = bForm(x, x, sx, sx);
  const bxr = bForm(x, r, sx, sr);
  const brr = bForm(r, r, sr, sr);
  const ux = zt(sx);
  const ur = zt(sr);
  const logDetB = groups.reduce((s, g) => s + g.logC + Math.log(g.kg), 0);
  // the Laplacian Zᵀ B⁻¹ Z: each block adds S(1)/k_g · (e_a − e_b)(e_a − e_b)ᵀ
  const lap = new Float64Array(m * m);
  for (const g of groups) {
    const t = g.s1 / g.kg;
    lap[g.ia * m + g.ia] = (lap[g.ia * m + g.ia] as number) + t;
    lap[g.ib * m + g.ib] = (lap[g.ib * m + g.ib] as number) + t;
    lap[g.ia * m + g.ib] = (lap[g.ia * m + g.ib] as number) - t;
    lap[g.ib * m + g.ia] = (lap[g.ib * m + g.ia] as number) - t;
  }
  const s02 = prior.sd * prior.sd;
  const dot = (p: Float64Array, q: Float64Array): number => p.reduce((s, v, i) => s + v * (q[i] as number), 0);
  const from = tbPrior.logMean - BETA_GRID_SDS * tbPrior.logSd;
  const step = (2 * BETA_GRID_SDS * tbPrior.logSd) / (BETA_GRID - 1);
  const points: { logW: number; mean: number; variance: number; zx: Float64Array; prec: number }[] = [];
  for (let i = 0; i < BETA_GRID; i++) {
    const lt = from + i * step;
    const t2 = f * Math.exp(2 * lt);
    const M = lap.slice();
    for (let j = 0; j < m; j++) M[j * m + j] = (M[j * m + j] as number) + 1 / t2;
    const logDetM = cholesky(M, m);
    const zx = cholSolve(M, m, ux);
    const zr = cholSolve(M, m, ur);
    const qxx = bxx - dot(ux, zx);
    const qxr = bxr - dot(ux, zr);
    const qrr = brr - dot(ur, zr);
    const logDetV = logDetB + logDetM + m * Math.log(t2);
    const z = (lt - tbPrior.logMean) / tbPrior.logSd;
    const logLik = -0.5 * (logDetV + Math.log1p(s02 * qxx) + qrr - (s02 * qxr * qxr) / (1 + s02 * qxx));
    const prec = qxx + 1 / s02;
    points.push({ logW: logLik - 0.5 * z * z, mean: prior.mean + qxr / prec, variance: 1 / prec, zx, prec });
  }
  const max = Math.max(...points.map((p) => p.logW));
  const weights = points.map((p) => Math.exp(p.logW - max));
  const total = weights.reduce((a, b) => a + b, 0);
  let mean = 0;
  let second = 0;
  // the mean's derivative in each d: Σ_i W_i (V_i⁻¹ x)_k / prec_i, (V⁻¹x)_k = (x_k − w_g S_g(x)/k_g − (z_a − z_b)/k_g) / c_k
  const c = new Float64Array(n);
  points.forEach((p, i) => {
    const wi = (weights[i] as number) / total;
    if (wi === 0) return;
    mean += wi * p.mean;
    second += wi * (p.variance + p.mean * p.mean);
    groups.forEach((g, gi) => {
      const shift = (g.w * (sx[gi] as number)) / g.kg + ((p.zx[g.ia] as number) - (p.zx[g.ib] as number)) / g.kg;
      for (const k of g.ks) c[k] = (c[k] as number) + (wi * ((x[k] as number) - shift)) / (c0[k] as number) / p.prec;
    });
  });
  return { mean, variance: Math.max(0, second - mean * mean), c };
}

function estimateBeta(s: BetaStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const root = rootValue(prior, AI_POPULATION, RATING_GUESS, ctx);
  const obs = pairObservations(s, read).filter((o) => o.v > 0 && Number.isFinite(o.v));
  const rootSd = root.total;
  // without a pair (or with a root of no spread, which no data moves): exactly the root (C86)
  if (obs.length === 0 || !(rootSd > 0)) return { [AI_POPULATION]: { [RATING_GUESS]: root } };
  // τ_b's parent (a root: its declared default), never the stage before's τ_b, learned from these same laps (counted twice)
  const tbPrior = logPrior(undefined, declaredOf(TAU_BETWEEN));
  const p = betaPosterior(obs, read, { mean: numberOf(root) as number, sd: rootSd }, tbPrior, ctx.hyper.nu);
  // the read values' part (math §8.1): the mean's derivative in each through the differences
  const summed = new Map<ValueRef, number>();
  obs.forEach((o, k) => {
    for (const [ref, x] of Object.entries(o.dy) as [ValueRef, number][]) summed.set(ref, (summed.get(ref) ?? 0) + (p.c[k] as number) * x);
  });
  const sensitivities: Record<ValueRef, number> = {};
  let variance = p.variance;
  for (const [ref, sens] of [...summed].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (sens === 0) continue;
    sensitivities[ref] = sens;
    const rv = read(...splitRef(ref));
    if (rv !== undefined) variance += (sens * rv.total) ** 2;
  }
  const sessions = [...new Map(obs.map((o) => [`${o.ref.sessionUid}|${o.ref.weekendId}`, o.ref])).values()];
  return { [AI_POPULATION]: { [RATING_GUESS]: value(p.mean, Math.sqrt(variance), Math.sqrt(p.variance), { ctx, sensitivities, sessions, df: sessions.length }) } };
}

function ratingGuessEstimator(): Estimator<BetaStat> {
  return {
    id: RATING_GUESS_ID,
    unit: UNIT,
    entries: entriesOfEstimator(RATING_GUESS_ID),
    isolatedBy:
      "within teams (R89): per push session (practice, qualifying; R44, R58) and team, its two AI drivers' dry clean laps outside warm-up windows, each net of every learned value the lap formula holds but the car and driver terms (R44), their mean difference ÷ T against their pace-rating difference: the car, the session's field and r_ref cancel; the drivers' own deviations (driver-pace.offset.tauBetween), round and session levels as the stage before holds them",
    reads: ['tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.field-lap-noise', 'tyre-pace.driver-lap-noise', 'tyre-pace.loss-scale', 'track-evolution.fuel-evolution'],
    // the pace ratings (game-stated), T, the difficulty term, and the offset's level spreads the differences scatter by
    subtracts: [BASE, DIFFICULTY_SLOPE, PACE_RATING, TAU_ROUND, TAU_SESSION],
    kind: 'quick',
    version: VERSION,
    parents: { [RATING_GUESS]: { aiPopulation: null } },
    measure: (slice) => measureBeta(slice),
    empty: [],
    combine: (a, b) => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
    subtract: (a, b) => subtractSessions(a, b),
    discount: (s, factor) => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor }))),
    estimate: (s, prior, read, ctx) => estimateBeta(s, prior, read, ctx),
    fromValue: () => [],
    // kind 3: no level, so no session value (math §3.2)
    observe: () => ({ values: {}, blocks: [] }),
  };
}

/** Every estimator of `driver-pace`, in chain order: β (R89), the offset, then the difficulty slope and race mode, each after its reads. */
export const DRIVER_PACE_ESTIMATORS: readonly Estimator<unknown>[] = [
  ratingGuessEstimator() as Estimator<unknown>,
  offsetEstimator() as Estimator<unknown>,
  slopeEstimator() as Estimator<unknown>,
  modeEstimator() as Estimator<unknown>,
];

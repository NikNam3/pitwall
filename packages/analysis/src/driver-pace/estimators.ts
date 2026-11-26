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
// has no value in the view leaves the reference (R49). A driver's session value is its prior plus the mean of its laps'
// full residual (its driver term at that prior) less their reference, over the stage's lap scale (Q2 b: the AI stage's
// `medianCleanLapMs` over its AI-driven laps, the persons' `sessionLapScaleMs` over every clean lap), so the scale turns
// only the residual about the prior into a fraction; its variance its learned lap noise over its laps plus the mean of
// the references' own variances (as `car-pace.offset`).
//
// The cut (R44, R60): the AI stage observes AI drivers against AI-driven laps only; the persons' stage after it observes
// persons against every counted lap, the AI drivers at the AI stage's values, fixed. Per stage `estimate`:
// 1. each profile's round and session τ through `profileTaus`, toward its population's (R61);
// 2. each profile's data-only value through `perSessionPooled` at its τs (design §6); the between spread
//    `driver-pace.offset.tauBetween` around the parents; the population's value from its profiles (a root);
// 3. each profile pulled toward its parent through `tShrink` (Student-t, R65): an AI driver's rating default
//    `β_guess · (ratings.pace − r_ref)` (R60, R70), a person's driver defaults' value; without data exactly its parent ±
//    its between spread (C86, R63). An AI driver missing from the ratings file stands at its population's mean, widened by
//    the spread of the ratings times β_guess (design §2, math §5; Q1 a).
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
import { fieldReferences, type LapResidual } from '../shared/field-reference/index.ts';
import { lapFormulaMs, LOSS_CURVE_KNOTS_PCT, lossCurveAtMs, progressLapsIndexOfCurrent, warmupWindow, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { cleanLap } from '../shared/slices/conditions.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { medianCleanLapMs, sessionLapScaleMs } from '../shared/slices/lap-scale.ts';
import { membershipSourceOf } from '../shared/slices/membership.ts';
import { DRIVER_PACE_CONFIG } from './config.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const UNIT = 'driver-pace';
const VERSION = 1;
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
const LAP_NOISE = 'tyre-pace.lapNoiseMs';
const CAR_OFFSET = 'car-pace.offset';
const DIFFICULTY_SLOPE = 'driver-pace.difficultySlope';
const RACE_MODE = 'driver-pace.raceMode';
const RATING_GUESS = 'driver-pace.ratingGuess';
const PACE_REF = 'ratings.paceRef';
const PACE_RATING = 'ratings.pace';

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

/** One session: its ref, round, age weight, track, setting, AI difficulty, each stage's lap scale (Q2 b), the drivers its association names, its laps. */
type DriverSession = {
  ref: SessionRef;
  round: string;
  weight: number;
  track: ProfileId | null;
  raceLength: RaceLength | 'unknown';
  difficulty: number | null;
  /** The AI stage's lap scale: the median clean AI-driven lap; the persons' stage's: the median clean lap. */
  scale: { ai: number | null; human: number | null };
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

/** One session's laps (see the header): every session names its drivers; only a push session counts laps. */
function measureDrivers(slice: DeepReadonly<SessionSlice>): DriverStat {
  const d = slice.settings.aiDifficulty;
  const session: Omit<DriverSession, 'laps' | 'scale'> = {
    ref: refOfSlice(slice),
    round: slice.round,
    weight: 1,
    track: slice.association.track ?? null,
    raceLength: slice.settings.raceLength,
    difficulty: d.known ? d.value : null,
    named: { ai: namedIn(slice.association.aiDriver), human: namedIn(slice.association.humanDriver) },
  };
  const equal = slice.settings.equalCars;
  const none = { ai: null, human: null };
  if (slice.kind === 'none' || !TEACHES.includes(slice.kind) || !equal.known) return [{ ...session, scale: none, laps: [] }];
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
  const aiDriven: DeepReadonly<LapRecord>[] = [];
  for (const l of current) {
    const role = roleOf(l);
    if (role === 'ai') aiDriven.push(l);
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
  return [{ ...session, scale: { ai: medianCleanLapMs(aiDriven), human: sessionLapScaleMs(slice) }, laps }];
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

/** A read value and how a sensitivity names it. */
type Got = { x: number; ref: ValueRef };
/** A compound's values the formula holds. */
type TyreValues = { fresh: Got; scale: Got; knots: Got[]; curve: LossCurveMs };
/** A driver's lap noise and difficulty slope (null: none read). */
type DriverValues = { sigma: Got | null; slope: Got | null };

/** The unit curve of each knot: `lossCurveAtMs` of it is that knot's weight at a wear. */
const UNIT_CURVES: readonly LossCurveMs[] = LOSS_CURVE_KNOTS_PCT.map((_, m) => LOSS_CURVE_KNOTS_PCT.map((__, i) => (i === m ? 1 : 0)) as unknown as LossCurveMs);

/**
 * One session's counted laps with their predictions at the read values, once per read (both stages share it), sorted
 * by start: each lap's prediction without the driver term (`predMs`), its driver's lap noise (`sigma`), and the dense
 * matrix `D` (laps × `refs`) of `∂ prediction / ∂ read value`; `refs[0]` is T, whose derivative the driver's prior adds
 * to in a full residual.
 */
type Prepared = { laps: DriverLap[]; predMs: Float64Array; sigma: Float64Array; baseMs: number; refs: ValueRef[]; D: Float64Array };

/** `s`'s laps the lap formula can predict at the reads (a lap missing a read value is skipped, C3); null without the track's. */
function prepare(s: DriverSession, read: ReadValue): Prepared | null {
  if (s.track === null || s.laps.length === 0) return null;
  const rl = s.raceLength;
  const get = (profile: ProfileId, key: EntryKey): Got | null => {
    const k = atSetting(key, rl);
    const x = numberOf(read(profile, k));
    return x === undefined ? null : { x, ref: `${profile}|${k}` as ValueRef };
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
      d = { sigma: get(p, LAP_NOISE), slope: get(p, DIFFICULTY_SLOPE) };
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
  const at = (ref: ValueRef): number => {
    let i = index.get(ref);
    if (i === undefined) {
      i = refs.length;
      index.set(ref, i);
      refs.push(ref);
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
    const car = l.car === null ? { x: 0, ref: null } : carOf(l.car);
    // the difficulty term on AI frames only (L1's formula)
    const ai = l.role === 'ai' && difficulty !== null;
    const off = ai ? difficulty - DIFFICULTY_CENTRE : 0;
    const slope = off === 0 ? { x: 0, ref: null } : driver.slope;
    if (tyre === null || driver.sigma === null || car === null || slope === null) continue;
    laps.push(l);
    sig.push(driver.sigma.x);
    pred.push(
      lapFormulaMs(
        {
          baseMs: T,
          fieldLevel: 0,
          evolution: evolution.x,
          car: car.x,
          driver: 0,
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
    const row = { i: [0, at(evolution.ref), at(gamma.ref), at(tyre.fresh.ref), at(tyre.scale.ref)], v: [1 + evolution.x * l.progress + tyre.fresh.x + car.x + slope.x * off, T * l.progress, l.fuelKg, T, lossCurveAtMs(tyre.curve, l.wearMid)] };
    tyre.knots.forEach((k, m) => {
      const w = lossCurveAtMs(UNIT_CURVES[m] as LossCurveMs, l.wearMid);
      if (w !== 0) {
        row.i.push(at(k.ref));
        row.v.push(tyre.scale.x * w);
      }
    });
    if (car.ref !== null) {
      row.i.push(at(car.ref));
      row.v.push(T);
    }
    if (slope.ref !== null) {
      row.i.push(at(slope.ref));
      row.v.push(T * off);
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
  return { laps, predMs: Float64Array.from(pred), sigma: Float64Array.from(sig), baseMs: T, refs, D };
}

/** One driver role's value in one session (pctLap), its variance, its laps and its sensitivities. */
type DriverObs = { y: number; v: number; n: number; dy: Record<ValueRef, number> };

/**
 * Each driver role's value of `stage` in session `s` (the header): per observed lap its own residual less its field
 * reference (the other slots' counted laps, each against its full prediction with its driver at `priorOf`; the AI stage
 * AI-driven laps only), averaged over the driver's laps with a reference, over the stage's lap scale. A lap whose
 * driver has no value (`priorOf` undefined) leaves the reference (R49), its own still observed.
 */
function sessionDrivers(s: DriverSession, prep: Prepared | null, stage: Role, priorOf: (l: DriverLap) => number | undefined, windowMs: number): Map<ProfileId, DriverObs> {
  const out = new Map<ProfileId, DriverObs>();
  const t = s.scale[stage];
  if (t === null || prep === null) return out;
  const nr = prep.refs.length;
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
  const acc = new Map<ProfileId, { n: number; sum: number; p0: number; noise: number; field: number; dy: Float64Array }>();
  for (const i of observed) {
    const n = refs.n[i] as number;
    const se = refs.se[i] as number;
    if (n <= 0 || !Number.isFinite(se)) continue;
    const l = laps[i] as DriverLap;
    let a = acc.get(l.driver);
    if (a === undefined) {
      // the driver's own prior (0 without one): the lap scale turns only the residual about it into a fraction
      a = { n: 0, sum: 0, p0: priors[i] ?? 0, noise: 0, field: 0, dy: new Float64Array(used.length) };
      acc.set(l.driver, a);
    }
    const sigma = prep.sigma[idx[i] as number] as number;
    // its full residual (its driver at its prior) less its reference
    a.sum += l.ms - (prep.predMs[idx[i] as number] as number) - T * a.p0 - (refs.refMs[i] as number);
    a.n += 1;
    a.noise += sigma * sigma;
    a.field += se * se;
    used.forEach((j, m) => {
      const own = (prep.D[row(i) + j] as number) + (j === 0 ? a.p0 : 0);
      a.dy[m] = (a.dy[m] as number) - own + ((dRef[m] as Float64Array)[i] as number);
    });
  }
  for (const [driver, a] of acc) {
    const dy: Record<ValueRef, number> = {};
    used.forEach((j, m) => {
      const x = a.dy[m] as number;
      if (x !== 0) dy[prep.refs[j] as ValueRef] = x / a.n / t;
    });
    out.set(driver, { y: a.p0 + a.sum / a.n / t, v: (a.noise / (a.n * a.n) + a.field / a.n) / (t * t), n: a.n, dy });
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

/** A profile's parent: its value and spread, an extra between spread (an unrated AI driver's ratings), and the reference a sensitivity names with its coefficient. */
type Parent = { value: number; total: number; extraTau: number; ref: ValueRef; coeff: number };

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

  // the rating parent's inputs (R60, R70): β_guess and r_ref on the AI driver population
  const betaV = read(AI_POPULATION, RATING_GUESS);
  const beta = numberOf(betaV);
  const rRef = numberOf(read(AI_POPULATION, PACE_REF));
  const ratingOf = (id: ProfileId): number | undefined => (role === 'ai' && beta !== undefined && rRef !== undefined ? numberOf(read(id, PACE_RATING)) : undefined);

  // 2. each profile's data-only value; the between spread around the parents; the population's value (a root)
  const own = new Map<ProfileId, { value: number; se: number }>();
  for (const id of withData) own.set(id, ownValue((data.get(id) as ProfileData).groups, taus.byProfile[id] ?? taus.population, nu));
  // a rated AI driver's rating default: its prior, the declared default bridge's `declaredValue` resolved (R70; learning's
  // priors are the declared parents), else, for a profile the prior lacks, β_guess · (ratings.pace − r_ref) from the reads
  const ratingDefault = (id: ProfileId): number | undefined => {
    const r = ratingOf(id);
    return r === undefined ? undefined : (numberOf(prior(id, KEY)) ?? (beta as number) * (r - (rRef as number)));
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
  // the spread of the ratings × β_guess: how far an unrated AI driver may lie from its population's mean (design §2)
  const ratingsSpread = (() => {
    if (role !== 'ai' || beta === undefined) return 0;
    const rs = withData.map(ratingOf).filter((r): r is number => r !== undefined);
    if (rs.length < 2) return 0;
    const m = rs.reduce((a, b) => a + b, 0) / rs.length;
    return Math.abs(beta) * Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / (rs.length - 1));
  })();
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
      return { value: ratingDefault(id) as number, total: Math.abs(d) * (betaV as ProfileValue).total, extraTau: 0, ref: refOf(AI_POPULATION, RATING_GUESS), coeff: d };
    }
    // a person: driver defaults' value; an AI driver the ratings file misses: its population's mean, widened (design §2)
    return { value: population.value, total: population.sd, extraTau: ratingsSpread, ref: refOf(pop, KEY), coeff: 1 };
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
    // the sensitivities (math §8.1): central secants; the parent's through its mean (× its coefficient)
    {
      const h = parent.total > 0 ? parent.total : 1e-6 * Math.max(1, Math.abs(parent.value));
      const dMean = (pulled(o, parent.value + h).value - pulled(o, parent.value - h).value) / (2 * h);
      sensitivities[parent.ref] = dMean * parent.coeff;
      variance += (dMean * parent.total) ** 2;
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
      const h = rv.own > 0 ? rv.own : 1e-6 * Math.max(1, Math.abs(x));
      const f = (by: number): number => pulled(glsValue(shifted(d.groups, r, by), at), parent.value).value;
      const sens = (f(h) - f(-h)) / (2 * h);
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
      "every driver alike (R60): each driver role's dry clean laps of push sessions (practice, qualifying; R44), outside warm-up windows, against the leave-one-out field (fieldReference: the other car slots' laps in a race-clock window, each against its full learned prediction, the other drivers at their prior, R42, R46, R49), net of its car's learned offset (none in an equal-car session) and of every learned value the lap formula holds (R44), as a fraction of the stage's median clean lap; AI drivers against AI-driven laps only, persons after the whole AI stage with its values fixed (the cut)",
    reads: [CAR_OFFSET, 'tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.lap-noise', 'tyre-pace.loss-scale', 'track-evolution.fuel-evolution'],
    subtracts: [BASE, RACE_MODE, DIFFICULTY_SLOPE],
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

/** Every estimator of `driver-pace`, in chain order (E9 adds `difficulty-slope` and `race-mode` to this one list). */
export const DRIVER_PACE_ESTIMATORS: readonly Estimator<unknown>[] = [offsetEstimator() as Estimator<unknown>];

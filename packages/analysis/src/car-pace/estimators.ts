// `car-pace`'s estimator (race model Plan 2 E7; math §5.2, §6.1, §6.2; design §4, §8; entry keys §3; R42, R44, R46,
// R49, R58, R60, R61, R63, R65; rulings Q1 a, Q2 a, Q3 a, Q4 a; C8, C31, C62a): `car-pace.offset` (kind 2), the car
// block over every car profile, and the car population's between spread `car-pace.offset.tauBetween` (kind 3).
//
// Each team's AI-driven laps of push sessions only (practice, qualifying, R58; equal-car sessions never, design §4):
// dry (`dryLaps`, R31), clean (`cleanLap`), outside warm-up windows (`warmupWindow`, Q4 a), fuel and wear known (C8).
// A lap's own residual is its time minus the one lap formula's prediction (`lapFormulaMs`) without the car term: the
// track's T, evolution by session progress and fuel effect, the compound's fresh offset and the scale on its stated
// loss curve, the AI driver's rating term `β · (ratings.pace − r_ref)` at the learned β it reads (R89, with its
// sensitivity), the difficulty term (every learned value the formula holds, R44). Its field reference is the other
// car slots' laps in the race-clock window (`fieldReferences`, R42), each against its full prediction with its car at
// its prior (R46, R49: the leave-one-out bias accepted). A team's session value is the mean of its laps' own residual
// less their reference, ÷ T (the read `session-levels.base` of the session's track, through `subtracts`, R44): the car
// term enters the formula as T · C_c (ruling E11 Q2 b, as `driver-pace.offset`; no median lap); a session whose track
// has no T teaches nothing (C3); its variance its drivers' learned lap noise over its laps plus the mean of the
// references' own variances, ÷ T² (as `fuel.burn-factor`).
//
// The sessions' values of each car are pooled (precision × age weight, `discount`); the between spread from the cars'
// pooled values (`tauPosterior`, toward the population's, else declared, Q3 a); the block solved at once
// (`penalisedSolve`: each car's Student-t penalty toward its zero-point parent 0 at the between spread, R65, with the
// tie Σ C_c = 0 over the ten teams in the solve, review K6), then the ten teams' mean removed exactly (`car-sum-0`);
// My Team's car (and any car outside the reference set) learns in the solve without entering the tie. A car the
// sessions name without data of its own is exactly 0 ± the between spread (R63). No level: `observe` gives nothing
// (math §3.2: kind 2 never moves in a run).
import {
  ActualCompound,
  actualCompoundFromCode,
  currentLaps,
  isPerRaceLength,
  known,
  unknown,
  type CarId,
  type EntryKey,
  type Known,
  type LapRecord,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { entryOf, ALL_ENTRIES } from '../shared/entries/index.ts';
import { F1_25_TEAMS } from '../shared/entries/zero-points.ts';
import { tauPosterior, tauValue, type TauPrior } from '../shared/estimation/index.ts';
import { penalisedSolve } from '../shared/estimation/linear.ts';
import { fieldReferences, type LapResidual } from '../shared/field-reference/index.ts';
import { lapFormulaMs, LOSS_CURVE_KNOTS_PCT, lossCurveAtMs, progressLapsIndexOfCurrent, warmupWindow, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { cleanLap } from '../shared/slices/conditions.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { membershipSourceOf } from '../shared/slices/membership.ts';
import { aiRatingDefault } from '../shared/rating-default.ts';
import { rangeOf, secantPoints } from '../shared/refine/secant.ts';
import { driverLapNoiseMs } from '../tyre-pace/lap-noise.ts';
import { CAR_PACE_CONFIG } from './config.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const UNIT = 'car-pace';
const VERSION = 1;
const ID = 'car-pace.offset';
const OFFSET = 'car-pace.offset';
const TAU_BETWEEN = 'car-pace.offset.tauBetween';
const CAR_POPULATION: ProfileId = 'car:population';
const AI_POPULATION: ProfileId = 'driver:ai-population';
const ZERO_POINT = 'car-sum-0';

/** The values the lap formula holds that this estimator subtracts (R44). */
const BASE = 'session-levels.base';
const EVOLUTION = 'track-evolution.evolution';
const FUEL_EFFECT = 'track-evolution.fuelEffect';
const FRESH_OFFSET = 'tyre-pace.freshOffset';
const LOSS_SCALE = 'tyre-pace.lossScale';
const CURVE_KEYS: readonly EntryKey[] = LOSS_CURVE_KNOTS_PCT.map((k) => `tyre-pace.lossCurve.${k}`);
const DRIVER_PACE = 'driver-pace.offset';
const RATING_GUESS = 'driver-pace.ratingGuess';
const PACE_REF = 'ratings.paceRef';
const PACE_RATING = 'ratings.pace';
const DIFFICULTY_SLOPE = 'driver-pace.difficultySlope';

/** The difficulty the difficulty term is centred on (math §2.1 stored form; L1's formula). */
const DIFFICULTY_CENTRE = 90;

/** The ten teams of the reference set (`car-sum-0`). */
const TEAMS: ReadonlySet<ProfileId> = new Set(F1_25_TEAMS.members);

/** The estimator's entries (P0's catalogue, the generated between spread included). */
const ENTRIES: readonly EntryKey[] = ALL_ENTRIES.filter((e) => e.estimator === ID && !e.key.includes('#')).map((e) => e.key);

/** The tie's weight relative to the largest data precision: strong enough that the solve holds Σ C_c = 0 before the exact recentring. */
const TIE_WEIGHT = 1e6;


// ---------------------------------------------------------------------------------------------------------------------
// The statistic

/** One AI-driven lap the estimator counts, its raw values only (C31: no read value). */
type CarLap = {
  slot: number;
  lap: number;
  car: ProfileId;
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

/** One session: its ref, round, age weight, track, setting, AI difficulty, the cars its association names, its laps. */
type CarSession = {
  ref: SessionRef;
  round: string;
  weight: number;
  track: ProfileId | null;
  raceLength: RaceLength | 'unknown';
  difficulty: number | null;
  named: readonly ProfileId[];
  laps: readonly CarLap[];
};

/** The statistic: the sessions in the order combined (raw values: exact under combine, subtract and the folds). */
export type CarStat = readonly CarSession[];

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

/** The slick profile the session's association names for compound `c`; null for none, an inter or a wet (R31: their laps teach no slick value). */
const slickOf = (slice: DeepReadonly<SessionSlice>, c: ActualCompound): ProfileId | null => {
  if (c === ActualCompound.inter || c === ActualCompound.wet) return null;
  const code = CODE_OF.get(c);
  if (code === undefined) return null;
  const tyre = slice.association.tyre as Readonly<Record<number, ProfileId | null | undefined>>;
  return Object.hasOwn(tyre, code) ? (tyre[code] ?? null) : null;
};

const refOfSlice = (slice: DeepReadonly<SessionSlice>): SessionRef => ({ sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId }) as SessionRef;

/** The entry's teaching kinds: practice and qualifying (R58). */
const TEACHES: readonly string[] = entryOf(OFFSET)?.teaches ?? [];

/**
 * One session's laps (see the header): every session names its cars; only a push session without equal cars counts
 * laps (R58, design §4). Each lap AI-driven by a named AI driver (the slice's role frames, C26), clean, outside warm-up
 * windows, on a named slick, fuel and wear known (realism-hidden: skipped, C8), dry (one `dryLaps` pass).
 */
function measureCars(slice: DeepReadonly<SessionSlice>): CarStat {
  const named = [...new Set(slice.association.car.filter((p): p is ProfileId => typeof p === 'string'))].sort();
  const d = slice.settings.aiDifficulty;
  const session: Omit<CarSession, 'laps'> = {
    ref: refOfSlice(slice),
    round: slice.round,
    weight: 1,
    track: slice.association.track ?? null,
    raceLength: slice.settings.raceLength,
    difficulty: d.known ? d.value : null,
    named,
  };
  const equal = slice.settings.equalCars;
  if (slice.kind === 'none' || !TEACHES.includes(slice.kind) || !equal.known || equal.value) return [{ ...session, laps: [] }];
  const projection = slice.projection;
  const current = currentLaps(projection.laps as readonly LapRecord[]);
  const progressAt = progressLapsIndexOfCurrent(current);
  const roles = new Map(slice.roleFrames.map((r) => [r.car as number, r]));
  // a lap starts where its car's previous lap ended (its crossing); a car's first recorded lap: its end less its time
  const crossings = new Map<string, number>(current.map((l) => [`${l.carId}/${l.lapNumber}`, l.completedAt]));
  const startOf = (l: DeepReadonly<LapRecord>): number => crossings.get(`${l.carId}/${l.lapNumber - 1}`) ?? l.completedAt - l.lapTimeMs;
  const candidates: DeepReadonly<LapRecord>[] = [];
  const rows: Omit<CarLap, 'progress'>[] = [];
  for (const l of current) {
    if (!cleanLap(l) || !(l.lapTimeMs > 0) || !l.fuelAtStartKg.known || !l.fuelAtEndKg.known) continue;
    const car = slice.association.car[l.carId] ?? null;
    const driver = slice.association.aiDriver[l.carId] ?? null;
    if (car === null || driver === null) continue;
    const frames = roles.get(l.carId);
    if (frames === undefined || !covers(frames.ai, l.frame)) continue;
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
      car,
      driver,
      startAt: startOf(l),
      ms: l.lapTimeMs,
      fuelKg: (l.fuelAtStartKg.value + l.fuelAtEndKg.value) / 2,
      wearMid: (ws + we) / 2,
      tyre,
    });
  }
  const dry = candidates.length === 0 ? [] : dryLaps(candidates, projection.weather, membershipSourceOf(slice));
  const laps: CarLap[] = [];
  rows.forEach((r, i) => {
    if (dry[i] === true) laps.push({ ...r, progress: progressAt(r.startAt) });
  });
  return [{ ...session, laps }];
}

const combine = (a: CarStat, b: CarStat): CarStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const subtract = (a: CarStat, b: CarStat): CarStat => {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('car-pace: subtracting more sessions than the statistic holds');
  a.slice(a.length - b.length).forEach((s, i) => {
    if (JSON.stringify(s) !== JSON.stringify(b[i])) throw new Error('car-pace: subtracting a session that is not the last ones combined');
  });
  return a.slice(0, a.length - b.length);
};
/** Age weights (R16): each session's precision × the factor. */
const discount = (s: CarStat, factor: number): CarStat => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor })));

// ---------------------------------------------------------------------------------------------------------------------
// Values

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;
const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** The key a session with setting `rl` reads of `key` (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const atSetting = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

const declaredOf = (key: EntryKey): { value: number; spread: number; note: string } => {
  const d = entryOf(key)?.declared;
  if (d === undefined || !('value' in d) || !d.value.known) throw new Error(`car-pace: ${key} has no declared number`);
  return { value: d.value.value, spread: d.spread, note: d.from.note };
};

/** An entry's declared default as a value (a root parent with no data, C86). */
const declaredValue = (key: EntryKey): ProfileValue => {
  const d = declaredOf(key);
  return { value: known(d.value, 0), total: d.spread, own: d.spread, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'declared', from: d.note }, stale: false };
};

const learnedValue = (
  value: number,
  total: number,
  own: number,
  o: { ctx: EstimatorCtx; sessions: readonly SessionRef[]; sensitivities?: Record<ValueRef, number>; block?: ProfileValue['block']; noData?: boolean; df?: number },
): ProfileValue => ({
  value: known(value, 0),
  total,
  own,
  df: o.df ?? o.sessions.length,
  spreadKind: 'parameter',
  sensitivities: o.sensitivities ?? {},
  ...(o.block !== undefined && { block: o.block }),
  source: {
    kind: 'learned',
    sessions: o.sessions.map((ref) => ({ ref, stats: '' })),
    used: {},
    hyper: o.ctx.hyper,
    against: `${ZERO_POINT}@${F1_25_TEAMS.version}`,
    gameVersion: null,
    estimatorVersion: VERSION,
    learnedAt: '',
    ...(o.noData === true && { noData: true as const }),
  },
  stale: false,
});

/** A positive value ± spread as a log-normal prior on it (math §4.3). */
const logPrior = (v: DeepReadonly<ProfileValue> | undefined, fallback: { value: number; spread: number }): TauPrior => {
  const value = numberOf(v) ?? fallback.value;
  const spread = v === undefined || numberOf(v) === undefined ? fallback.spread : v.total;
  return { logMean: Math.log(value), logSd: Math.max(Math.sqrt(Math.log1p((spread / value) ** 2)), 1e-3) };
};


// ---------------------------------------------------------------------------------------------------------------------
// One session's value of each team

/** A lap's prediction parts at the read values: its prediction without the car term, the multiplier of the car term, its lap noise and `∂ prediction / ∂ read value`. */
type Predicted = { predMs: number; baseMs: number; baseRef: ValueRef; sigma: number; d: [ValueRef, number][] };

/** The values one session's laps read, looked up once per profile and key. */
function predictor(s: CarSession, read: ReadValue): ((l: CarLap) => Predicted | null) | null {
  if (s.track === null) return null;
  const rl = s.raceLength;
  const cache = new Map<string, { x: number; ref: ValueRef } | null>();
  const get = (profile: ProfileId, key: EntryKey): { x: number; ref: ValueRef } | null => {
    const k = atSetting(key, rl);
    const ck = `${profile}|${k}`;
    if (cache.has(ck)) return cache.get(ck) as { x: number; ref: ValueRef } | null;
    const x = numberOf(read(profile, k));
    const out = x === undefined ? null : { x, ref: ck as ValueRef };
    cache.set(ck, out);
    return out;
  };
  const track = s.track;
  const base = get(track, BASE);
  const evolution = get(track, EVOLUTION);
  const gamma = get(track, FUEL_EFFECT);
  const beta = get(AI_POPULATION, RATING_GUESS);
  const rRef = get(AI_POPULATION, PACE_REF);
  if (base === null || evolution === null || gamma === null) return null;
  const difficulty = s.difficulty;
  const off = difficulty === null ? 0 : difficulty - DIFFICULTY_CENTRE;
  // an AI driver's rating term at the learned β it reads (R89; R70) through its one owner (C43), with its derivative in β
  // (r − r_ref); unrated: the entry's declared value, no β in it
  const asKnown = (v: { x: number } | null): Known<number> => (v === null ? unknown('notApplicable') : known(v.x, 0));
  const defaults = new Map<ProfileId, { x: number; dBeta: number } | null>();
  const defaultOf = (driver: ProfileId): { x: number; dBeta: number } | null => {
    if (!defaults.has(driver)) {
      const r = get(driver, PACE_RATING);
      const rated = r === null ? null : aiRatingDefault(asKnown(beta), asKnown(r), asKnown(rRef));
      defaults.set(
        driver,
        rated === null ? { x: declaredOf(DRIVER_PACE).value, dBeta: 0 } : rated.known ? { x: rated.value, dBeta: (r as { x: number }).x - (rRef as { x: number }).x } : null,
      );
    }
    return defaults.get(driver) as { x: number; dBeta: number } | null;
  };
  // R84: a driver role's lap noise = the track's field noise × its factor (`driverLapNoiseMs`, the one reader)
  const noises = new Map<ProfileId, { x: number } | null>();
  const lapNoiseOf = (driver: ProfileId): { x: number } | null => {
    if (!noises.has(driver)) {
      const n = driverLapNoiseMs(read, track, driver);
      noises.set(driver, n === undefined ? null : { x: n.value });
    }
    return noises.get(driver) as { x: number } | null;
  };
  const unit = (m: number): LossCurveMs => LOSS_CURVE_KNOTS_PCT.map((_, i) => (i === m ? 1 : 0)) as unknown as LossCurveMs;
  return (l) => {
    const fresh = get(l.tyre, FRESH_OFFSET);
    const scale = get(l.tyre, LOSS_SCALE);
    const knots = CURVE_KEYS.map((k) => get(l.tyre, k));
    const sigma = lapNoiseOf(l.driver);
    const term = defaultOf(l.driver);
    const slope = off === 0 ? { x: 0, ref: null } : get(l.driver, DIFFICULTY_SLOPE);
    if (fresh === null || scale === null || sigma === null || term === null || slope === null || knots.some((k) => k === null)) return null;
    const dd = term.x;
    const curve = knots.map((k) => (k as { x: number }).x) as unknown as LossCurveMs;
    const T = base.x;
    const predMs = lapFormulaMs(
      {
        baseMs: T,
        fieldLevel: 0,
        evolution: evolution.x,
        car: 0,
        driver: dd,
        difficulty: slope.x,
        raceMode: 0,
        freshOffset: fresh.x,
        lossCurveMs: curve,
        lossScale: scale.x,
        warmupMs: [0, 0],
        fuelEffectMsPerKg: gamma.x,
      },
      { progressLaps: l.progress, fuelKg: l.fuelKg, setAgeLaps: 2, wearPct: l.wearMid, difficulty, race: false },
    );
    const curveAt = lossCurveAtMs(curve, l.wearMid);
    // ∂ prediction / ∂ each learned value it subtracts, the learned β included (T · (r − r_ref), R89)
    const d: [ValueRef, number][] = [
      [base.ref, 1 + evolution.x * l.progress + fresh.x + dd + slope.x * off],
      [evolution.ref, T * l.progress],
      [gamma.ref, l.fuelKg],
      [fresh.ref, T],
      [scale.ref, curveAt],
    ];
    knots.forEach((k, m) => {
      const w = lossCurveAtMs(unit(m), l.wearMid);
      if (w !== 0) d.push([(k as { ref: ValueRef }).ref, scale.x * w]);
    });
    if (slope.ref !== null && off !== 0) d.push([slope.ref, T * off]);
    if (beta !== null && term.dBeta !== 0) d.push([beta.ref, T * term.dBeta]);
    return { predMs, baseMs: T, baseRef: base.ref, sigma: sigma.x, d };
  };
}

/** One team's value in one session (pctLap), its variance and its sensitivities. */
type TeamObs = { y: number; v: number; dy: Record<ValueRef, number> };

/**
 * Each team's value in session `s` (the header): per counted lap its own residual less its field reference (the other
 * slots' full residuals, their cars at `prior`, R49), averaged over the team's laps with a reference, ÷ T (the read
 * `session-levels.base`, ruling E11 Q2 b); a session whose track has no T teaches nothing (C3).
 */
function sessionTeams(s: CarSession, prior: ReadValue, read: ReadValue, windowMs: number): Map<ProfileId, TeamObs> {
  const out = new Map<ProfileId, TeamObs>();
  if (s.laps.length === 0) return out;
  const predict = predictor(s, read);
  if (predict === null) return out;
  const laps: CarLap[] = [];
  const preds: Predicted[] = [];
  const carPrior = new Map<ProfileId, number>();
  const priorOf = (car: ProfileId): number => {
    let c = carPrior.get(car);
    if (c === undefined) {
      // a car's prior: its value as `prior` holds it, else its zero-point parent 0
      c = numberOf(prior(car, OFFSET)) ?? 0;
      carPrior.set(car, c);
    }
    return c;
  };
  for (const l of s.laps) {
    const p = predict(l);
    if (p === null) continue;
    laps.push(l);
    preds.push(p);
  }
  if (laps.length === 0) return out;
  const residual = (values: (i: number) => number): LapResidual[] =>
    laps.map((l, i) => ({ car: l.slot as CarId, lap: l.lap, startAt: l.startAt as LapResidual['startAt'], residualMs: values(i), clean: true, ai: true, warmup: false }));
  // the full residual of each lap: its car at its prior (R46, R49)
  const full = (i: number): number => {
    const l = laps[i] as CarLap;
    const p = preds[i] as Predicted;
    return l.ms - p.predMs - p.baseMs * priorOf(l.car);
  };
  const refs = fieldReferences(residual(full), windowMs, { aiOnly: true });
  // each read value's derivative through the reference: the same window mean over the laps' ∂ full prediction (linear in the residuals)
  const allRefs = [...new Set(preds.flatMap((p) => p.d.map(([r]) => r)))].sort();
  const dRef = new Map<ValueRef, Float64Array>();
  for (const ref of allRefs) {
    const dFull = (i: number): number => {
      const p = preds[i] as Predicted;
      let x = 0;
      for (const [r, v] of p.d) if (r === ref) x += v;
      // ∂ T multiplies the car's prior too
      if (ref === p.d[0]?.[0]) x += priorOf((laps[i] as CarLap).car);
      return x;
    };
    dRef.set(ref, fieldReferences(residual(dFull), windowMs, { aiOnly: true }).refMs);
  }
  const acc = new Map<ProfileId, { n: number; sum: number; noise: number; field: number; dy: Map<ValueRef, number> }>();
  laps.forEach((l, i) => {
    const n = refs.n[i] as number;
    const se = refs.se[i] as number;
    if (n <= 0 || !Number.isFinite(se)) return;
    const p = preds[i] as Predicted;
    let a = acc.get(l.car);
    if (a === undefined) {
      a = { n: 0, sum: 0, noise: 0, field: 0, dy: new Map() };
      acc.set(l.car, a);
    }
    // own residual (no car term) less its reference
    a.sum += l.ms - p.predMs - (refs.refMs[i] as number);
    a.n += 1;
    a.noise += p.sigma * p.sigma;
    a.field += se * se;
    const own = new Map<ValueRef, number>();
    for (const [r, v] of p.d) own.set(r, (own.get(r) ?? 0) + v);
    for (const ref of allRefs) {
      const x = -(own.get(ref) ?? 0) + ((dRef.get(ref) as Float64Array)[i] as number);
      if (x !== 0) a.dy.set(ref, (a.dy.get(ref) ?? 0) + x);
    }
  });
  // T (`session-levels.base`): the car term enters the formula as T · C_c, so the residual is measured ÷ T (E11 Q2 b);
  // the division adds −y / T to the sensitivity to T
  const { baseMs: t, baseRef } = preds[0] as Predicted;
  for (const [car, a] of acc) {
    const y = a.sum / a.n / t;
    const dy: Record<ValueRef, number> = {};
    for (const [ref, x] of a.dy) dy[ref] = x / a.n / t;
    dy[baseRef] = (dy[baseRef] ?? 0) - y / t;
    out.set(car, { y, v: (a.noise / (a.n * a.n) + a.field / a.n) / (t * t), dy });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The block

/** Each car's pooled value over the sessions (precision × age weight). */
type Pooled = { y: number; v: number; dy: Record<ValueRef, number>; sessions: SessionRef[] };

function pooledCars(stat: CarStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): Map<ProfileId, Pooled> {
  const windowMs = CAR_PACE_CONFIG.read({ config: ctx.config } as never).fieldWindowMs;
  const acc = new Map<ProfileId, { w: number; wy: number; dy: Map<ValueRef, number>; sessions: SessionRef[] }>();
  for (const s of stat) {
    if (!(s.weight > 0)) continue;
    for (const [car, o] of sessionTeams(s, prior, read, windowMs)) {
      if (!(o.v > 0) || !Number.isFinite(o.v)) continue;
      const w = s.weight / o.v;
      let a = acc.get(car);
      if (a === undefined) {
        a = { w: 0, wy: 0, dy: new Map(), sessions: [] };
        acc.set(car, a);
      }
      a.w += w;
      a.wy += w * o.y;
      for (const [ref, x] of Object.entries(o.dy) as [ValueRef, number][]) a.dy.set(ref, (a.dy.get(ref) ?? 0) + w * x);
      a.sessions.push(s.ref);
    }
  }
  const out = new Map<ProfileId, Pooled>();
  for (const [car, a] of acc) {
    const dy: Record<ValueRef, number> = {};
    for (const [ref, x] of a.dy) dy[ref] = x / a.w;
    out.set(car, { y: a.wy / a.w, v: 1 / a.w, dy, sessions: a.sessions });
  }
  return out;
}

/**
 * The car block (`estimateAt`) with each car's sensitivity to the learned β (R89) as the secant of the whole estimate
 * over β's own spread, one-sided at its declared range (math §8.1, R18; ruling R Q1 a; the one helper's points,
 * simulator switch IM): β moves every lap's rating term, the field references, the
 * between spread and the penalised solve together, which the linear gain of the other reads does not follow. Its part
 * of each car's total is the secant × β's total.
 */
function estimateCars(stat: CarStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const out = estimateAt(stat, prior, read, ctx);
  const betaV = read(AI_POPULATION, RATING_GUESS);
  const b = numberOf(betaV);
  const ref = refOf(AI_POPULATION, RATING_GUESS);
  const named = Object.values(out).some((byKey) => (byKey[OFFSET]?.sensitivities[ref] ?? 0) !== 0);
  if (betaV === undefined || b === undefined || !named) return out;
  const at = (x: number): ProfileValues => {
    const moved = { ...betaV, value: known(x, 0) } as ProfileValue;
    return estimateAt(stat, prior, (p, k, s) => (p === AI_POPULATION && k === RATING_GUESS ? moved : read(p, k, s)), ctx);
  };
  // the two estimates at β's §8.1 points (the one helper's rule); a point at β itself is the estimate already made
  const [from, to] = secantPoints(b, betaV.own, rangeOf(RATING_GUESS));
  const offsets = (x: ProfileValues): Map<ProfileId, number | undefined> => new Map(Object.entries(x).map(([car, byKey]) => [car, numberOf(byKey[OFFSET])]));
  const lo = offsets(from === 0 ? out : at(b + from));
  const hi = offsets(to === 0 ? out : at(b + to));
  for (const [car, byKey] of Object.entries(out)) {
    const v = byKey[OFFSET];
    const u = hi.get(car);
    const d = lo.get(car);
    if (v === undefined || v.source.kind !== 'learned' || v.source.noData === true || u === undefined || d === undefined) continue;
    const linear = v.sensitivities[ref] ?? 0;
    const secant = (u - d) / (to - from);
    const { [ref]: _, ...rest } = v.sensitivities;
    const variance = Math.max(0, v.total * v.total - (linear * betaV.total) ** 2) + (secant * betaV.total) ** 2;
    out[car] = { ...byKey, [OFFSET]: { ...v, total: Math.sqrt(variance), sensitivities: secant === 0 ? rest : { ...rest, [ref]: secant } } };
  }
  return out;
}

function estimateAt(stat: CarStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const nu = ctx.hyper.nu;
  const out: ProfileValues = {};
  const named = [...new Set(stat.flatMap((s) => s.named))].filter((p) => p !== CAR_POPULATION).sort();
  const pooled = pooledCars(stat, prior, read, ctx);
  const cars = [...pooled.keys()].sort();
  const allSessions = cars.flatMap((c) => (pooled.get(c) as Pooled).sessions);

  // the between spread from the cars' own values, toward the population's (else declared; Q3 a)
  let tbValue: ProfileValue;
  if (cars.length === 0) tbValue = declaredValue(TAU_BETWEEN);
  else {
    const groups = cars.map((c) => ({ y: (pooled.get(c) as Pooled).y, v: (pooled.get(c) as Pooled).v }));
    const decl = declaredOf(TAU_BETWEEN);
    tbValue = tauValue(tauPosterior(groups, logPrior(prior(CAR_POPULATION, TAU_BETWEEN), decl), 401, nu), ctx, { sessions: allSessions });
  }
  const tb = numberOf(tbValue) as number;
  // the car population holds the root's declared offset (its mean is fixed by Σ C_c = 0) and the between spread
  out[CAR_POPULATION] = { [OFFSET]: declaredValue(OFFSET), [TAU_BETWEEN]: tbValue };

  if (cars.length > 0) {
    const p = cars.map((c) => 1 / (pooled.get(c) as Pooled).v);
    const team = cars.map((c) => TEAMS.has(c));
    const tie = TIE_WEIGHT * Math.max(...p);
    const a = cars.map((_, i) => cars.map((_, j) => (i === j ? (p[i] as number) : 0) + (team[i] && team[j] ? tie : 0)));
    const b = cars.map((c, i) => (p[i] as number) * (pooled.get(c) as Pooled).y);
    const fit = penalisedSolve(
      a,
      b,
      cars.map(() => ({ mean: 0, sd: tb })),
      nu,
    );
    // car-sum-0 exactly: the projection P removing the teams' mean (identity outside the reference set)
    const m = team.filter(Boolean).length;
    const P = cars.map((_, i) => cars.map((_, j) => (i === j ? 1 : 0) - (team[i] && team[j] ? 1 / m : 0)));
    const mul = (x: readonly (readonly number[])[], y: readonly (readonly number[])[]): number[][] =>
      x.map((row) => (y[0] as readonly number[]).map((_, j) => row.reduce((s, v, k) => s + v * ((y[k] as readonly number[])[j] as number), 0)));
    const beta = P.map((row) => row.reduce((s, v, k) => s + v * (fit.beta[k] as number), 0));
    const Pt = P.map((_, i) => P.map((row) => row[i] as number));
    const cov = mul(mul(P, fit.cov), Pt);
    // ∂ value / ∂ pooled value: P · cov · diag(p) (the penalty weights at their fixed point)
    const gain = mul(P, fit.cov).map((row) => row.map((v, k) => v * (p[k] as number)));
    const refs = cars.map((c) => refOf(c, OFFSET));
    cars.forEach((c, i) => {
      const sensitivities: Record<ValueRef, number> = {};
      cars.forEach((c2, k) => {
        const g = (gain[i] as number[])[k] as number;
        if (g === 0) return;
        for (const [ref, x] of Object.entries((pooled.get(c2) as Pooled).dy) as [ValueRef, number][]) sensitivities[ref] = (sensitivities[ref] ?? 0) + g * x;
      });
      let readVar = 0;
      for (const [ref, s] of Object.entries(sensitivities) as [ValueRef, number][]) {
        const at = ref.indexOf('|');
        const rv = read(ref.slice(0, at), ref.slice(at + 1));
        if (rv !== undefined) readVar += (s * rv.total) ** 2;
      }
      const own = Math.sqrt(Math.max(0, (cov[i] as number[])[i] as number));
      const covariance: Record<ValueRef, number> = Object.fromEntries(refs.map((r, j) => [r, (cov[i] as number[])[j] as number]));
      const sessions = (pooled.get(c) as Pooled).sessions;
      out[c] = { [OFFSET]: learnedValue(beta[i] as number, Math.sqrt(own * own + readVar), own, { ctx, sessions, sensitivities, block: { id: UNIT, covariance } }) };
    });
  }
  // a car named without data of its own: exactly its zero-point parent 0 ± the between spread (R63)
  for (const c of named) {
    if (out[c] !== undefined) continue;
    out[c] = { [OFFSET]: learnedValue(0, tb, tb, { ctx, sessions: [], noData: true, df: 0 }) };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The declaration

function carOffsetEstimator(): Estimator<CarStat> {
  return {
    id: ID,
    unit: UNIT,
    entries: ENTRIES,
    blockBecause:
      'the cars: Σ C_c = 0 over the ten teams (car-sum-0) ties every car profile, so no car value exists without the others (design §8, math §6.2); the car population’s between spread is learned from the same cars’ values it pulls (Q3 a)',
    isolatedBy:
      "each team's dry clean AI-driven laps of push sessions (practice, qualifying; R58), outside warm-up windows, against the leave-one-out field (fieldReference: the other car slots' laps in a race-clock window, each against its full learned prediction, the other cars at their prior, R42, R46, R49), net of every learned value the lap formula holds (R44) and of each AI driver's rating term β · (rating.pace − r_ref) at the learned β (R89), ÷ T (the read session-levels.base of the session's track: the car term enters the formula as T · C_c)",
    // β through its estimator (R89: learned within teams, before car-pace; its sensitivity carried, C62a)
    reads: ['tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.field-lap-noise', 'tyre-pace.driver-lap-noise', 'tyre-pace.loss-scale', 'track-evolution.fuel-evolution', 'driver-pace.rating-guess'],
    // the rating term's game-stated inputs (spread 0) and the lap formula's later values: subtracted, no ordering edge (R44)
    subtracts: [BASE, DIFFICULTY_SLOPE, PACE_REF, PACE_RATING],
    kind: 'quick',
    version: VERSION,
    parents: {
      [OFFSET]: { car: { zeroPoint: ZERO_POINT }, carPopulation: null },
      [TAU_BETWEEN]: { carPopulation: null },
    },
    measure: (slice) => measureCars(slice),
    empty: [],
    combine,
    subtract,
    discount,
    estimate: (s, prior, read, ctx) => estimateCars(s, prior, read, ctx),
    fromValue: () => [],
    // kind 2: no level of its own, so no session value (math §3.2; R24a, R30)
    observe: () => ({ values: {}, blocks: [] }),
  };
}

/** Every estimator of `car-pace`, in chain order. */
export const CAR_PACE_ESTIMATORS: readonly Estimator<unknown>[] = [carOffsetEstimator() as Estimator<unknown>];

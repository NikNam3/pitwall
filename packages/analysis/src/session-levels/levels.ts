// `session-levels.levels` (race model Plan 2 E8; design §4, §8 (the levels block); math §3, §3.2, §4.3, §5.4, §8.1,
// §9.6; entry keys §1–§3; R40, R44, R51, R53, R54, R61, R63, R65; review F6, I6, J7, K8; rulings Q1 a, Q2 a; C3, C8,
// C31, C62a): the block of each track's base lap T (`session-levels.base`, kind 1, the field's term), each track's
// round level spread τ_W (`.base.tauRound`, kind 3, toward the global one on `track:population`, with the spread of log
// τ_W between tracks, R61), the spread of T between tracks (`.base.tauBetween`) and the global AI difficulty slope δ_diff
// (`session-levels.difficultySlope`, kind 2, on `driver:ai-population`). τ_S is E5's, read and fixed (review F6).
//
// The measurement (quick, C31: raw laps, no read value): per session its round, kind, track, lobby difficulty, setting,
// the profiles its roles name and its laps that count: dry (`dryLaps`), clean (`cleanLap`), outside warm-up windows
// (`warmupWindow`), driven in a role the association names (AI or human by the role frames), with their state at the
// lap's start (session progress R48, fuel, set age, mean wear; realism-hidden parts skip the lap, C8). Equal-car sessions
// keep no lap (design §4). Each session carries its age weight (`weight`, 1 as measured; `discount` multiplies it): step
// 1's sums are age-weighted, step 2's are not (R16, R51; review J7).
//
// A session's own T (θ_s = T · (1 + W + E), ms): its laps against every car's full learned prediction (L1's lap formula:
// every learned value it holds, R40, R44), `Σ (lap − ms part) / Σ (1 + %-part)`, with its car-clustered variance (the
// drivers' own levels count into it; the small-sample factor k / (k − 1) over its k cars). `observe` gives it for any
// session (in a race with race mode, every role's laps; R44: in a run E subtracts race mode and the difficulty terms).
//
// `estimate`, push sessions and AI laps only (R44, R54: the cut), sessions of known difficulty:
// 1. δ_diff and each track's τ_W together (R51, R53, R61): each session's θ_s with each AI driver's deviation of
//    `driver-pace.difficultySlope` from δ_diff subtracted (ruling Q1 a: δ_diff learns the whole trend), as a fraction of
//    the track's mean θ (T cancels); per round its sessions' precision-weighted level (each session's precision 1 over
//    its variance + τ_S's predictive variance); W integrated out per track by `weightedTauLogLik` (Student-t, its
//    intercept integrated out), each round weighted by its own age weight (its sessions' mean): the track's likelihood
//    to the power of its rounds' mean weight ā, each round a_i/ā copies inside (ruling AGEW Q1 c; old rounds count as
//    fewer). δ_diff: the posterior on a grid around its normal-theory start, its declared default as a
//    normal prior (a root); each track's τ_W through the one-axis `profileTau` toward the global one, with the between
//    spread; three alternations. A track with one round adds nothing; one whose rounds share a difficulty adds only to its
//    τ_W (review K8). No contrast anywhere: δ_diff its declared default ± its spread, flagged no data (R63).
// 2. T per track, unweighted, δ_diff and τ_W fixed: each session's θ_s with every AI driver's slope moved by δ_diff's
//    change, per round their level, `tUpdate` over the rounds (W Student-t of scale T̄ · τ_W), pulled toward the
//    population's T through `tShrink` (R65); the population's T (a root, shrunk toward its declared default) and the
//    spread of T between tracks (`tauPosterior`) from the tracks' own T. A track named without data: its parent ± its
//    between spread (R63).
// Sensitivities (math §8.1): δ_diff's to every read value the session values rest on, τ_S and each τ_W; T's to δ_diff,
// its τ_W, the population's T and between spread, τ_S and every read value; each a central secant with the other
// values of the block fixed, so the block holds no T–δ_diff covariance and `chainCovariance` counts the link once
// (review I6): every learned T's and δ_diff's total is its chain covariance's diagonal.
import { currentLaps, known, type ChainedValue, type EntryKey, type LapRecord, type ProfileId, type ProfileValue, type RaceLength, type SessionKind, type SessionRef, type StintRecord, type ValueRef } from '@pitwall/domain';
import { type DeepReadonly, type Estimator, type EstimatorCtx, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { ALL_ENTRIES } from '../shared/entries/index.ts';
import { declarationOf, scaleOf, secantOf } from '../shared/refine/secant.ts';
import {
  chainCovariance,
  noDataTauValue,
  profileTau,
  shrink,
  storedTau,
  tauPosterior,
  tauValue,
  tShrink,
  tUpdate,
  type TauPosterior,
} from '../shared/estimation/index.ts';
import { dropTail } from '../shared/estimation/matrix.ts';
import { weightedTauLogLik } from '../shared/estimation/tau.ts';
import { lapFormulaMs, lossCurveAtMs, progressLapsIndexOfCurrent, warmupWindow, type LapState, type LapValues, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { cleanLap } from '../shared/slices/conditions.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { membershipSourceOf } from '../shared/slices/membership.ts';
import {
  AI_POPULATION,
  BASE,
  BASE_BETWEEN,
  CAR_OFFSET,
  covers,
  CURVE_KEYS,
  declaredOf,
  declaredValue,
  DELTA,
  DIFFICULTY_SLOPE,
  DRIVER_OFFSET,
  EVOLUTION,
  FRESH_OFFSET,
  FUEL_EFFECT,
  FUEL_EVOLUTION_ID,
  keyAt,
  LEVELS_ID,
  LOSS_SCALE,
  numberOf,
  POPULATION,
  priorOf,
  RACE_MODE,
  refOf,
  splitRef,
  TAU_S,
  TAU_SESSION_ID,
  TAU_W,
  TAU_W_BETWEEN,
  tyreOf,
  UNIT,
  VERSION,
  WARMUP_KEYS,
  wearOf,
} from './common.ts';

/** The push kinds: E (with T, τ_W, δ_diff) learns from them only (R44). */
const PUSH: readonly SessionKind[] = ['practice', 'qualifying'];
/** The difficulty the difficulty term is centred on (math §2.1 stored form). */
const D_REF = 90;

/** The estimators it reads (the plan's row; `tyre-pace.*` = its four estimators). */
const READS = [TAU_SESSION_ID, 'car-pace.offset', 'driver-pace.offset', 'tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.field-lap-noise', 'tyre-pace.driver-lap-noise', 'tyre-pace.loss-scale', FUEL_EVOLUTION_ID] as const;

// ---------------------------------------------------------------------------------------------------------------------
// The statistic

/** A session's laps that count, column by column: time, car slot, whether human-driven, tyre profile and the state at the lap's start. */
type Laps = { lapMs: number[]; slot: number[]; human: boolean[]; tyre: ProfileId[]; progress: number[]; fuel: number[]; age: number[]; wear: number[] };

/** One session: names, settings, the profiles each slot's roles name, its age weight (step 1) and its laps. */
type LevelSession = {
  ref: SessionRef;
  round: string;
  kind: SessionKind | 'none';
  track: ProfileId;
  difficulty: number | null;
  raceLength: RaceLength | 'unknown';
  car: (ProfileId | null)[];
  ai: (ProfileId | null)[];
  human: (ProfileId | null)[];
  weight: number;
  laps: Laps;
};

/** The sessions in the order combined (raw laps: exact under combine, subtract and the folds, math §8.2). */
export type LevelsStat = readonly LevelSession[];

const noLaps = (): Laps => ({ lapMs: [], slot: [], human: [], tyre: [], progress: [], fuel: [], age: [], wear: [] });

function measure(slice: DeepReadonly<SessionSlice>): LevelsStat {
  const a = slice.association;
  const head = {
    ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId },
    round: slice.round,
    kind: slice.kind,
    track: a.track,
    difficulty: slice.settings.aiDifficulty.known ? slice.settings.aiDifficulty.value : null,
    raceLength: slice.settings.raceLength,
    car: [...a.car],
    ai: [...a.aiDriver],
    human: [...a.humanDriver],
    weight: 1,
  };
  const equal = slice.settings.equalCars;
  // design §4: equal-car sessions (or sessions whose setting is unknown, C3) teach no level entry
  if (slice.kind === 'none' || !equal.known || equal.value) return [{ ...head, laps: noLaps() }];
  const current = currentLaps(slice.projection.laps as readonly LapRecord[]);
  if (current.length === 0) return [{ ...head, laps: noLaps() }];
  const progressAt = progressLapsIndexOfCurrent(current);
  const roles = new Map(slice.roleFrames.map((r) => [r.car as number, r]));
  const stintsOf = new Map<number, DeepReadonly<StintRecord>[]>();
  for (const s of slice.projection.stints) {
    const own = stintsOf.get(s.carId);
    if (own === undefined) stintsOf.set(s.carId, [s]);
    else own.push(s);
  }
  const candidates: { lap: DeepReadonly<LapRecord>; human: boolean; tyre: ProfileId; wear: number }[] = [];
  for (const l of current) {
    const car = l.carId as number;
    const r = roles.get(car);
    if (r === undefined || !cleanLap(l) || !l.fuelAtStartKg.known) continue;
    // the role the frames give, where the association names a driver for it
    const human = covers(r.ai, l.frame) ? false : covers(r.human, l.frame) ? true : null;
    if (human === null || ((human ? a.humanDriver[car] : a.aiDriver[car]) ?? null) === null) continue;
    const tyre = tyreOf(a, l);
    if (tyre === null || warmupWindow(l, stintsOf.get(car) ?? [])) continue;
    const wear = wearOf(l);
    if (wear === undefined) continue;
    candidates.push({ lap: l, human, tyre, wear });
  }
  const laps = noLaps();
  if (candidates.length === 0) return [{ ...head, laps }];
  const dry = dryLaps(
    candidates.map((c) => c.lap),
    slice.projection.weather,
    membershipSourceOf(slice),
  );
  candidates.forEach((c, i) => {
    if (dry[i] !== true) return;
    laps.lapMs.push(c.lap.lapTimeMs);
    laps.slot.push(c.lap.carId);
    laps.human.push(c.human);
    laps.tyre.push(c.tyre);
    laps.progress.push(progressAt(c.lap.completedAt - c.lap.lapTimeMs));
    laps.fuel.push((c.lap.fuelAtStartKg as { value: number }).value);
    laps.age.push(c.lap.tyreAgeAtStart);
    laps.wear.push(c.wear);
  });
  return [{ ...head, laps }];
}

const combine = (a: LevelsStat, b: LevelsStat): LevelsStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const subtract = (a: LevelsStat, b: LevelsStat): LevelsStat => dropTail(a, b);
/** Step 1's age weight (R26, J7): each session's weight × factor; step 2 never reads it. */
const discount = (s: LevelsStat, factor: number): LevelsStat => s.map((x) => ({ ...x, weight: x.weight * factor }));

// ---------------------------------------------------------------------------------------------------------------------
// A session's own T at the read values

/** Each knot's unit curve: `lossCurveAtMs` of it at a wear % is that knot's share of the curve there (the curve is linear in its knots). */
const UNIT_CURVES: readonly LossCurveMs[] = CURVE_KEYS.map((_, j) => CURVE_KEYS.map((__, i) => (i === j ? 1 : 0)) as unknown as LossCurveMs);

/** How a session's laps are taken: human laps or not, and every AI driver's slope moved by `slopeShift`. */
type Mode = { humans: boolean; slopeShift: number };

/** A session's own T: θ (ms), its variance, its cars and laps; `d` its derivative in each read value; `dShift` in the slope shift. */
/** `parts`: per read value its partials of θ's numerator and denominator (θ = A / B, each linear in every read). */
type Own = { theta: number; v: number; cars: number; laps: number; d: Map<ValueRef, number>; dShift: number; A: number; B: number; parts: Map<ValueRef, [dA: number, dB: number]> };

/** One car slot's laps on one tyre in one role: its read values and its sums. */
type Group = {
  car: ProfileId;
  driver: ProfileId;
  human: boolean;
  tyre: ProfileId;
  values: LapValues;
  slope: number;
  n: number;
  progress: number;
  curve: number;
  basis: number[];
  age0: number;
  age1: number;
};

/** A read that records every known value it gives (what the session values rest on, for the chain). */
type Used = Map<ValueRef, { key: EntryKey; value: number; total: number; own: number }>;
const logging =
  (read: ReadValue, used: Used | null): ReadValue =>
  (profile, key) => {
    const v = read(profile, key);
    if (used !== null && v !== undefined && v.value.known) used.set(refOf(profile, key), { key, value: v.value.value, total: v.total, own: v.own });
    return v;
  };

/** The lap formula's values of a slot in a role on a tyre, T at 1 and no level (the %-parts and the ms parts); undefined where `read` lacks one (C3). */
function groupOf(read: ReadValue, s: LevelSession, slot: number, human: boolean, tyre: ProfileId): Omit<Group, 'n' | 'progress' | 'curve' | 'basis' | 'age0' | 'age1'> | undefined {
  const car = s.car[slot] ?? null;
  const driver = (human ? s.human[slot] : s.ai[slot]) ?? null;
  if (car === null || driver === null) return undefined;
  const rl = s.raceLength;
  const at = (p: ProfileId, k: EntryKey): number | undefined => numberOf(read(p, k));
  const evolution = at(s.track, keyAt(EVOLUTION, rl));
  const fuel = at(s.track, keyAt(FUEL_EFFECT, rl));
  const carOffset = at(car, CAR_OFFSET);
  const driverOffset = at(driver, DRIVER_OFFSET);
  const slope = human ? 0 : at(driver, DIFFICULTY_SLOPE);
  const raceMode = s.kind === 'race' ? at(driver, keyAt(RACE_MODE, rl)) : 0;
  const fresh = at(tyre, FRESH_OFFSET);
  const lossScale = at(tyre, keyAt(LOSS_SCALE, rl));
  const w1 = at(tyre, WARMUP_KEYS[0]);
  const w2 = at(tyre, WARMUP_KEYS[1]);
  const curve = CURVE_KEYS.map((k) => at(tyre, k));
  if (
    evolution === undefined ||
    fuel === undefined ||
    carOffset === undefined ||
    driverOffset === undefined ||
    slope === undefined ||
    raceMode === undefined ||
    fresh === undefined ||
    lossScale === undefined ||
    w1 === undefined ||
    w2 === undefined ||
    curve.includes(undefined)
  ) {
    return undefined;
  }
  const values: LapValues = {
    baseMs: 1,
    fieldLevel: 0,
    evolution,
    car: carOffset,
    driver: driverOffset,
    difficulty: slope,
    raceMode,
    freshOffset: fresh,
    lossCurveMs: curve as unknown as LossCurveMs,
    lossScale,
    warmupMs: [w1, w2],
    fuelEffectMsPerKg: fuel,
  };
  return { car, driver, human, tyre, values, slope };
}

/**
 * Session `s`'s own T at the read values (see the file's head), its derivative in each read value and in the slope
 * shift; undefined where it has no lap with every value it reads, fewer than two cars (its variance needs two), or an
 * unknown difficulty (C3).
 */
function ownT(s: LevelSession, read: ReadValue, mode: Mode): Own | undefined {
  const d0 = s.difficulty;
  if (d0 === null) return undefined;
  const x = d0 - D_REF;
  const race = s.kind === 'race';
  const groups = new Map<string, Group | null>();
  const L = s.laps;
  // per car slot: Σ (lap − ms part) and Σ (1 + %-part), for θ and the clustered variance
  const carA = new Map<number, number>();
  const carB = new Map<number, number>();
  let A = 0;
  let B = 0;
  let fuelSum = 0;
  let progressSum = 0;
  let laps = 0;
  const basisAt = new Map<number, number[]>();
  for (let i = 0; i < L.lapMs.length; i++) {
    const human = L.human[i] as boolean;
    if (human && !mode.humans) continue;
    const slot = L.slot[i] as number;
    const tyre = L.tyre[i] as ProfileId;
    const gk = `${slot}|${human ? 1 : 0}|${tyre}`;
    let g = groups.get(gk);
    if (g === undefined) {
      const base = groupOf(read, s, slot, human, tyre);
      g = base === undefined ? null : { ...base, values: { ...base.values, difficulty: human ? 0 : base.slope + mode.slopeShift }, n: 0, progress: 0, curve: 0, basis: new Array<number>(CURVE_KEYS.length).fill(0), age0: 0, age1: 0 };
      groups.set(gk, g);
    }
    if (g === null) continue;
    const wear = L.wear[i] as number;
    const age = L.age[i] as number;
    const state: LapState = { progressLaps: L.progress[i] as number, fuelKg: L.fuel[i] as number, setAgeLaps: age, wearPct: wear, difficulty: human ? null : d0, race };
    // the lap formula at T = 1 and T = 0: its %-part (1 + every offset) and its ms part (tyre loss, warm-up, fuel)
    const ms = lapFormulaMs({ ...g.values, baseMs: 0 }, state);
    const k = lapFormulaMs(g.values, state) - ms;
    const y = (L.lapMs[i] as number) - ms;
    A += y;
    B += k;
    carA.set(slot, (carA.get(slot) ?? 0) + y);
    carB.set(slot, (carB.get(slot) ?? 0) + k);
    laps += 1;
    fuelSum += L.fuel[i] as number;
    progressSum += L.progress[i] as number;
    g.n += 1;
    g.progress += L.progress[i] as number;
    let basis = basisAt.get(wear);
    if (basis === undefined) {
      basis = UNIT_CURVES.map((c) => lossCurveAtMs(c, wear));
      basisAt.set(wear, basis);
    }
    for (let j = 0; j < basis.length; j++) (g.basis as number[])[j] = (g.basis[j] as number) + (basis[j] as number);
    g.curve += lossCurveAtMs(g.values.lossCurveMs, wear);
    if (age === 0) g.age0 += 1;
    else if (age === 1) g.age1 += 1;
  }
  const cars = carA.size;
  if (laps === 0 || cars < 2 || !(B > 0)) return undefined;
  const theta = A / B;
  let ss = 0;
  for (const [slot, ya] of carA) {
    const r = ya - theta * (carB.get(slot) as number);
    ss += r * r;
  }
  const v = ((ss / (B * B)) * cars) / (cars - 1);
  // dθ/dq = (∂A/∂q − θ ∂B/∂q) / B
  const d = new Map<ValueRef, number>();
  const parts = new Map<ValueRef, [number, number]>();
  const add = (ref: ValueRef, dA: number, dB: number): void => {
    const x0 = (dA - theta * dB) / B;
    if (x0 === 0 || !Number.isFinite(x0)) return;
    d.set(ref, (d.get(ref) ?? 0) + x0);
    const [a0, b0] = parts.get(ref) ?? [0, 0];
    parts.set(ref, [a0 + dA, b0 + dB]);
  };
  const rl = s.raceLength;
  add(refOf(s.track, keyAt(FUEL_EFFECT, rl)), -fuelSum, 0);
  add(refOf(s.track, keyAt(EVOLUTION, rl)), 0, progressSum);
  let shiftB = 0;
  for (const g of groups.values()) {
    if (g === null || g.n === 0) continue;
    add(refOf(g.car, CAR_OFFSET), 0, g.n);
    add(refOf(g.driver, DRIVER_OFFSET), 0, g.n);
    if (!g.human && x !== 0) {
      add(refOf(g.driver, DIFFICULTY_SLOPE), 0, g.n * x);
      shiftB += g.n * x;
    }
    if (race) add(refOf(g.driver, keyAt(RACE_MODE, rl)), 0, g.n);
    add(refOf(g.tyre, FRESH_OFFSET), 0, g.n);
    add(refOf(g.tyre, keyAt(LOSS_SCALE, rl)), -g.curve, 0);
    CURVE_KEYS.forEach((key, j) => add(refOf(g.tyre, key), -g.values.lossScale * (g.basis[j] as number), 0));
    add(refOf(g.tyre, WARMUP_KEYS[0]), -g.age0, 0);
    add(refOf(g.tyre, WARMUP_KEYS[1]), -g.age1, 0);
  }
  return { theta, v, cars, laps, d, dShift: (-theta * shiftB) / B, A, B, parts };
}

// ---------------------------------------------------------------------------------------------------------------------
// Values

const learned = (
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

/** R63: a value with no data of its own: its parent ± its between spread (C86). */
const noDataValue = (parent: ProfileValue, parentRef: ValueRef, between: number, ctx: EstimatorCtx): ProfileValue =>
  learned(numberOf(parent) as number, Math.hypot(between, parent.total), between, { ctx, sessions: [], sensitivities: { [parentRef]: 1 }, noData: true, df: 0 });

/** A τ value as a posterior (the stored form inverted). */
const storedOf = (v: ProfileValue): TauPosterior => storedTau({ value: numberOf(v) as number, total: v.total });

/** The Student-t predictive variance factor of a level of scale τ (ν > 2), else the scale's square alone. */
const tFactor = (nu: number): number => (Number.isFinite(nu) && nu > 2 ? nu / (nu - 2) : 1);

/** τ_S of a track (E5's, fixed: review F6): its own, else the population's, else declared; with the ref it read. */
const tauSessionOf = (read: ReadValue, track: ProfileId): { value: number; ref: ValueRef | null } => {
  const own = numberOf(read(track, TAU_S));
  if (own !== undefined) return { value: own, ref: refOf(track, TAU_S) };
  const pop = numberOf(read(POPULATION, TAU_S));
  if (pop !== undefined) return { value: pop, ref: refOf(POPULATION, TAU_S) };
  return { value: declaredOf(TAU_S).value, ref: null };
};

// ---------------------------------------------------------------------------------------------------------------------
// Step 1: δ_diff and each track's τ_W (age-weighted, AI laps, T cancels)

/** One session of step 1 or 2: its round, difficulty term, age weight and own T. */
type Taken = { s: LevelSession; x: number; own: Own };

/** One track's sessions of the fit, its τ_S (and the ref it was read from). */
type Track = { id: ProfileId; taken: Taken[]; tauS: number; tauSRef: ValueRef | null };

/** A perturbation of the inputs of a fit: a read value moved (θ by its derivative, or τ_S), the slope shift, a τ_W. */
type Shift = { ref: ValueRef; by: number } | null;

const thetaOf = (t: Taken, shift: Shift): number => (shift === null ? t.own.theta : t.own.theta + shift.by * (t.own.d.get(shift.ref) ?? 0));

const tauSAt = (track: Track, shift: Shift): number => (shift !== null && track.tauSRef !== null && shift.ref === track.tauSRef ? track.tauS + shift.by : track.tauS);

/**
 * A track's rounds in step 1: per round Y (its level, a fraction of the track's mean θ), X (its difficulty term), its
 * variance and `a` its age weight (its sessions' mean weight, `pooled`'s ā; inside a round sessions combine by precision
 * alone, ruling Q2 a); `contrast` whether its rounds differ in difficulty.
 */
type Rounds = { y: number[]; x: number[]; v: number[]; a: number[]; contrast: boolean };

function roundsOf(track: Track, nu: number, shift: Shift): Rounds {
  const thetas = track.taken.map((t) => thetaOf(t, shift));
  let mean = 0;
  for (const th of thetas) mean += th;
  mean /= thetas.length;
  const tauS = tauSAt(track, shift);
  const sessionVar = tauS * tauS * tFactor(nu);
  const byRound = new Map<string, { u: number; uy: number; ux: number; xs: number[]; weight: number }>();
  track.taken.forEach((t, i) => {
    const f = (thetas[i] as number) / mean - 1;
    const u = 1 / (t.own.v / (mean * mean) + sessionVar);
    const r = byRound.get(t.s.round) ?? { u: 0, uy: 0, ux: 0, xs: [], weight: 0 };
    r.u += u;
    r.uy += u * f;
    r.ux += u * t.x;
    r.xs.push(t.x);
    r.weight += t.s.weight;
    byRound.set(t.s.round, r);
  });
  const out: Rounds = { y: [], x: [], v: [], a: [], contrast: false };
  const difficulties = new Set<number>();
  for (const r of byRound.values()) {
    if (!(r.u > 0)) continue;
    // the round's difficulty term: its sessions' one lobby (as a rule), else their precision-weighted mean
    const x = r.xs.every((x0) => x0 === r.xs[0]) ? (r.xs[0] as number) : r.ux / r.u;
    for (const x0 of r.xs) difficulties.add(x0);
    out.y.push(r.uy / r.u);
    out.x.push(x);
    out.v.push(1 / r.u);
    out.a.push(r.weight / r.xs.length);
  }
  out.contrast = out.y.length >= 2 && difficulties.size > 1;
  return out;
}

/**
 * log L(δ, τ_W) of a track's rounds, W Student-t and the track's intercept (T) integrated out, each round weighted by
 * its own age weight (`weightedTauLogLik`, the relative power, ruling AGEW Q1 c: the track's ā over its rounds, each
 * round a_i/ā copies inside; old rounds count as fewer, R16, R26, R51).
 */
const trackLogLik = (r: Rounds, delta: number, tauW: number, nu: number): number =>
  weightedTauLogLik(
    r.y.map((y, i) => ({ y: y - delta * (r.x[i] as number), v: r.v[i] as number, a: r.a[i] as number })),
    tauW,
    nu,
  );

/** δ_diff's grid: its normal-theory start ± this many of its sds, in this many points. */
const DELTA_GRID_SDS = 10;
const DELTA_GRID_N = 201;

type DeltaFit = { value: number; sd: number; curvature: number };

/** δ_diff's normal prior (a root: its declared default). */
const deltaPrior = (): { mean: number; sd: number } => {
  const d = declaredOf(DELTA);
  return { mean: d.value, sd: d.spread };
};

/** The log posterior of δ_diff over the contrast tracks, each at its τ_W. */
const deltaLogPost = (rounds: readonly { r: Rounds; tauW: number }[], delta: number, nu: number): number => {
  const p = deltaPrior();
  let sum = -0.5 * ((delta - p.mean) / p.sd) ** 2;
  for (const { r, tauW } of rounds) sum += trackLogLik(r, delta, tauW, nu);
  return sum;
};

/** δ_diff's posterior (its mean and sd on a grid around the normal-theory solution, and its curvature at the mean); null without a contrast. */
function solveDelta(rounds: readonly { r: Rounds; tauW: number }[], nu: number): DeltaFit | null {
  const used = rounds.filter((x) => x.r.contrast);
  if (used.length === 0) return null;
  const p = deltaPrior();
  // the normal-theory start: within-track weighted least squares at the τ_Ws, the prior added
  let sxx = 1 / (p.sd * p.sd);
  let sxy = p.mean * sxx;
  for (const { r, tauW } of used) {
    const w = r.v.map((v) => 1 / (v + tauW * tauW * tFactor(nu)));
    let sw = 0;
    let swx = 0;
    let swy = 0;
    w.forEach((wi, i) => {
      sw += wi;
      swx += wi * (r.x[i] as number);
      swy += wi * (r.y[i] as number);
    });
    const mx = swx / sw;
    const my = swy / sw;
    w.forEach((wi, i) => {
      const dx = (r.x[i] as number) - mx;
      sxx += wi * dx * dx;
      sxy += wi * dx * ((r.y[i] as number) - my);
    });
  }
  const start = sxy / sxx;
  const se = 1 / Math.sqrt(sxx);
  const from = start - DELTA_GRID_SDS * se;
  const step = (2 * DELTA_GRID_SDS * se) / (DELTA_GRID_N - 1);
  const logs: number[] = [];
  let max = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < DELTA_GRID_N; k++) {
    const lp = deltaLogPost(used, from + k * step, nu);
    const x = Number.isNaN(lp) ? Number.NEGATIVE_INFINITY : lp;
    logs.push(x);
    if (x > max) max = x;
  }
  let w0 = 0;
  let w1 = 0;
  let w2 = 0;
  logs.forEach((lp, k) => {
    const w = Math.exp(lp - max);
    const x = from + k * step;
    w0 += w;
    w1 += w * x;
    w2 += w * x * x;
  });
  const value = w1 / w0;
  const sd = Math.sqrt(Math.max(w2 / w0 - value * value, 0));
  const h = sd > 0 ? sd / 2 : se / 2;
  const curvature = (deltaLogPost(used, value + h, nu) - 2 * deltaLogPost(used, value, nu) + deltaLogPost(used, value - h, nu)) / (h * h);
  return { value, sd, curvature };
}

/**
 * δ_diff's change when the inputs move by `shift` (a secant at fixed τ_W): one Newton step from its value, the change of
 * the log posterior's slope there over its curvature.
 */
function deltaMoved(tracks: readonly Track[], tauW: ReadonlyMap<ProfileId, number>, fit: DeltaFit, nu: number, shift: Shift, tauShift: { track: ProfileId; by: number } | null): number {
  const at = (sh: Shift, ts: typeof tauShift) =>
    tracks.map((t) => ({ r: roundsOf(t, nu, sh), tauW: (tauW.get(t.id) as number) + (ts !== null && ts.track === t.id ? ts.by : 0) })).filter((x) => x.r.contrast);
  const h = fit.sd > 0 ? fit.sd / 2 : 1e-6;
  const slope = (rs: readonly { r: Rounds; tauW: number }[]): number => (deltaLogPost(rs, fit.value + h, nu) - deltaLogPost(rs, fit.value - h, nu)) / (2 * h);
  const base = slope(at(null, null));
  const moved = slope(at(shift, tauShift));
  return fit.curvature < 0 ? fit.value - (moved - base) / fit.curvature : fit.value;
}

// ---------------------------------------------------------------------------------------------------------------------
// Step 2: T per track (unweighted, δ_diff and τ_W fixed)

/** A track's own T (data only) at fixed τ_W, τ_S and a change of δ_diff: `tUpdate` over its rounds. */
function ownTrackT(track: Track, tauW: number, deltaChange: number, nu: number, shift: Shift): { mean: number; sd: number } {
  const thetas = track.taken.map((t) => thetaOf(t, shift) + deltaChange * t.own.dShift);
  let scale = 0;
  for (const th of thetas) scale += th;
  scale /= thetas.length;
  const tauS = tauSAt(track, shift);
  const sessionVar = (scale * tauS) ** 2 * tFactor(nu);
  const byRound = new Map<string, { u: number; uy: number }>();
  track.taken.forEach((t, i) => {
    const u = 1 / (t.own.v + sessionVar);
    const r = byRound.get(t.s.round) ?? { u: 0, uy: 0 };
    r.u += u;
    r.uy += u * (thetas[i] as number);
    byRound.set(t.s.round, r);
  });
  const tau = scale * tauW;
  const obs = [...byRound.values()].map((r) => ({ value: r.uy / r.u, variance: 1 / r.u }));
  let sw = 0;
  let swy = 0;
  for (const o of obs) {
    const w = 1 / (o.variance + tau * tau * tFactor(nu));
    sw += w;
    swy += w * o.value;
  }
  return tUpdate({ mean: swy / sw, sd: Number.POSITIVE_INFINITY }, obs, tau, nu);
}

// ---------------------------------------------------------------------------------------------------------------------
// The estimate

const ROUNDS_FOR_TAU = 2;
/** δ_diff ↔ τ_W alternations (step 1 learns them together, R53). */
const ALTERNATIONS = 3;

function estimate(stat: LevelsStat, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const nu = ctx.hyper.nu;
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  const used: Used = new Map();
  const logged = logging(read, used);
  const named = [...new Set(stat.map((s) => s.track).filter((t) => t !== POPULATION))].sort();
  const deltaRead = numberOf(read(AI_POPULATION, DELTA)) ?? declaredOf(DELTA).value;

  // the sessions that teach: push, AI laps, known difficulty, with an own T
  const fitSessions = (slopeShift: number): Track[] =>
    named.flatMap((id) => {
      const taken: Taken[] = [];
      for (const s of stat) {
        if (s.track !== id || !PUSH.includes(s.kind as SessionKind) || s.difficulty === null) continue;
        const own = ownT(s, logged, { humans: false, slopeShift });
        if (own !== undefined) taken.push({ s, x: s.difficulty - D_REF, own });
      }
      if (taken.length === 0) return [];
      const tauS = tauSessionOf(logged, id);
      return [{ id, taken, tauS: tauS.value, tauSRef: tauS.ref }];
    });
  // step 1: every AI driver's deviation of its own slope from δ_diff subtracted (ruling Q1 a)
  const tracks1 = fitSessions(-deltaRead);
  const roundsOfTrack = new Map(tracks1.map((t) => [t.id, roundsOf(t, nu, null)]));
  const tauTracks = tracks1.filter((t) => (roundsOfTrack.get(t.id) as Rounds).y.length >= ROUNDS_FOR_TAU);
  const declaredTau = storedTau({ value: declaredOf(TAU_W).value, total: declaredOf(TAU_W).spread });
  const declaredBetween = storedTau({ value: declaredOf(TAU_W_BETWEEN).value, total: declaredOf(TAU_W_BETWEEN).spread });

  let tauW = new Map<ProfileId, number>(tracks1.map((t) => [t.id, declaredTau.median]));
  let taus: ReturnType<typeof profileTau> | null = null;
  const withTau = (): { r: Rounds; tauW: number }[] => tracks1.map((t) => ({ r: roundsOfTrack.get(t.id) as Rounds, tauW: tauW.get(t.id) as number }));
  let delta = solveDelta(withTau(), nu);
  if (tauTracks.length > 0) {
    for (let it = 0; it < ALTERNATIONS; it++) {
      const d = delta?.value ?? deltaRead;
      taus = profileTau(
        tauTracks.map((t) => ({ id: t.id, logLik: (lt: number) => trackLogLik(roundsOfTrack.get(t.id) as Rounds, d, Math.exp(lt), nu) })),
        priorOf(declaredTau),
        priorOf(declaredBetween),
      );
      const r = taus;
      tauW = new Map(tracks1.map((t) => [t.id, r.byProfile[t.id]?.median ?? r.population.median]));
      delta = solveDelta(withTau(), nu);
    }
  }
  const sessionsOf = (t: Track): SessionRef[] => t.taken.map((x) => x.s.ref);
  const allSessions = tracks1.flatMap(sessionsOf);

  // the τ_W values: the population's and the between spread (roots without data), each track's
  const pop: Record<EntryKey, ProfileValue> = {};
  if (taus === null) {
    pop[TAU_W] = declaredValue(TAU_W);
    pop[TAU_W_BETWEEN] = declaredValue(TAU_W_BETWEEN);
  } else {
    const tauSessions = tauTracks.flatMap(sessionsOf);
    pop[TAU_W] = tauValue(taus.population, ctx, { sessions: tauSessions, df: tauSessions.length });
    pop[TAU_W_BETWEEN] = tauValue(taus.spread, ctx, { sessions: tauSessions, df: tauSessions.length });
  }
  const tauWOf = (id: ProfileId, ts: readonly Track[]): ProfileValue => {
    const own = taus?.byProfile[id];
    if (own === undefined) return noDataTauValue(storedOf(pop[TAU_W] as ProfileValue), storedOf(pop[TAU_W_BETWEEN] as ProfileValue), ctx, refOf(POPULATION, TAU_W));
    const t = ts.find((x) => x.id === id) as Track;
    return tauValue(own, ctx, { sessions: sessionsOf(t), df: t.taken.length });
  };
  for (const id of named) out[id] = { [TAU_W]: tauWOf(id, tracks1) };
  const tauWValue = new Map<ProfileId, number>(named.map((id) => [id, numberOf((out[id] as Record<EntryKey, ProfileValue>)[TAU_W]) as number]));

  // δ_diff: its posterior, or with no contrast its declared default ± its spread, flagged no data (R63)
  const deltaRef = refOf(AI_POPULATION, DELTA);
  let deltaValue: ProfileValue;
  const deltaSens: Record<ValueRef, number> = {};
  if (delta === null) {
    const d = declaredOf(DELTA);
    deltaValue = learned(d.value, d.spread, d.spread, { ctx, sessions: [], noData: true, df: 0 });
  } else {
    const fit = delta;
    const fixedTau = new Map(tracks1.map((t) => [t.id, tauW.get(t.id) as number]));
    // each a §8.1 secant over the read's own spread, within its declared range
    const scale = scaleOf(declarationOf(DELTA), fit.value);
    const addSens = (ref: ValueRef, key: EntryKey, x: number, own: number, moved: (h: number) => number): void => {
      const s0 = secantOf(moved, x, own, key, fit.value, scale);
      if (s0 !== 0 && Number.isFinite(s0)) deltaSens[ref] = s0;
    };
    for (const [ref, u] of [...used].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (ref === deltaRef) continue;
      addSens(ref, u.key, u.value, u.own, (h) => deltaMoved(tracks1, fixedTau, fit, nu, { ref, by: h }, null));
    }
    for (const t of tracks1) {
      if (!(roundsOfTrack.get(t.id) as Rounds).contrast) continue;
      const v = (out[t.id] as Record<EntryKey, ProfileValue>)[TAU_W] as ProfileValue;
      addSens(refOf(t.id, TAU_W), TAU_W, numberOf(v) as number, v.own, (h) => deltaMoved(tracks1, fixedTau, fit, nu, null, { track: t.id, by: h }));
    }
    deltaValue = learned(fit.value, fit.sd, fit.sd, { ctx, sessions: allSessions, sensitivities: deltaSens, df: allSessions.length });
  }
  const deltaHat = numberOf(deltaValue) as number;

  // step 2: T per track, unweighted, with δ_diff and τ_W fixed: every AI driver's slope its deviation plus δ_diff's value
  const tracks2 = fitSessions(deltaHat - deltaRead);
  const owns = new Map(tracks2.map((t) => [t.id, ownTrackT(t, tauWValue.get(t.id) as number, 0, nu, null)]));
  const declaredBase = declaredOf(BASE);
  const declaredBaseBetween = storedTau({ value: declaredOf(BASE_BETWEEN).value, total: declaredOf(BASE_BETWEEN).spread });
  const groups = tracks2.map((t) => ({ y: (owns.get(t.id) as { mean: number }).mean, v: (owns.get(t.id) as { sd: number }).sd ** 2 }));
  if (tracks2.length === 0) {
    pop[BASE] = declaredValue(BASE);
    pop[BASE_BETWEEN] = declaredValue(BASE_BETWEEN);
  } else {
    const between = tauPosterior(groups, priorOf(declaredBaseBetween), 401, nu);
    const tb = between.median;
    let sw = 0;
    let swy = 0;
    for (const g of groups) {
      const w = 1 / (g.v + tb * tb);
      sw += w;
      swy += w * g.y;
    }
    const r = shrink(swy / sw, 1 / Math.sqrt(sw), declaredBase.value, declaredBase.spread);
    const sessions = tracks2.flatMap(sessionsOf);
    pop[BASE] = learned(r.value, r.spread, r.spread, { ctx, sessions });
    pop[BASE_BETWEEN] = tauValue(between, ctx, { sessions, df: tracks2.length });
  }
  out[POPULATION] = pop;
  out[AI_POPULATION] = { [DELTA]: deltaValue };
  const popT = numberOf(pop[BASE]) as number;
  const tb = numberOf(pop[BASE_BETWEEN]) as number;
  const popRef = refOf(POPULATION, BASE);
  const betweenRef = refOf(POPULATION, BASE_BETWEEN);
  const learnedT = new Set<ProfileId>();
  for (const id of named) {
    const t = tracks2.find((x) => x.id === id);
    const own = owns.get(id);
    if (t === undefined || own === undefined) {
      out[id] = { ...out[id], [BASE]: noDataValue(pop[BASE] as ProfileValue, popRef, tb, ctx) };
      continue;
    }
    const tauWt = tauWValue.get(id) as number;
    const at = (o: { tauW?: number; deltaChange?: number; shift?: Shift; parent?: number; between?: number } = {}): number => {
      const x = o.tauW === undefined && o.deltaChange === undefined && o.shift === undefined ? own : ownTrackT(t, o.tauW ?? tauWt, o.deltaChange ?? 0, nu, o.shift ?? null);
      return tShrink({ value: x.mean, se: x.sd }, { mean: o.parent ?? popT, tauBetween: o.between ?? tb }, nu).value;
    };
    const fit = tShrink({ value: own.mean, se: own.sd }, { mean: popT, tauBetween: tb }, nu);
    const sens: Record<ValueRef, number> = {};
    // each a §8.1 secant over the read's own spread, within its declared range
    const scale = scaleOf(declarationOf(BASE), fit.value);
    const addSens = (ref: ValueRef, key: EntryKey, x: number, own: number, moved: (h: number) => number): void => {
      const s0 = secantOf(moved, x, own, key, fit.value, scale);
      if (s0 !== 0 && Number.isFinite(s0)) sens[ref] = s0;
    };
    addSens(deltaRef, DELTA, deltaHat, deltaValue.own, (h) => at({ deltaChange: h }));
    const tauV = (out[id] as Record<EntryKey, ProfileValue>)[TAU_W] as ProfileValue;
    addSens(refOf(id, TAU_W), TAU_W, tauWt, tauV.own, (h) => at({ tauW: tauWt + h }));
    addSens(popRef, BASE, popT, (pop[BASE] as ProfileValue).own, (h) => at({ parent: popT + h }));
    addSens(betweenRef, BASE_BETWEEN, tb, (pop[BASE_BETWEEN] as ProfileValue).own, (h) => at({ between: tb + h }));
    for (const [ref, u] of [...used].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (ref === t.tauSRef || t.taken.some((x) => x.own.d.has(ref))) addSens(ref, u.key, u.value, u.own, (h) => at({ shift: { ref, by: h } }));
    }
    const sessions = sessionsOf(t);
    out[id] = { ...out[id], [BASE]: learned(fit.value, fit.sd, fit.sd, { ctx, sessions, sensitivities: sens, df: Math.max(0, new Set(t.taken.map((x) => x.s.round)).size - 1) }) };
    learnedT.add(id);
  }

  // every learned T's and δ_diff's total: its chain covariance's diagonal (math §8.1; review I6: the T–δ_diff link once)
  const chained = new Map<ValueRef, ChainedValue>();
  for (const [p, byKey] of Object.entries(out)) {
    for (const [k, v] of Object.entries(byKey)) {
      if (!v.value.known) continue;
      const r = refOf(p, k);
      chained.set(r, { ref: r, value: v.value.value, own: v.own, df: v.df, sensitivities: { ...v.sensitivities } });
    }
  }
  for (const v of [...chained.values()]) {
    for (const r of Object.keys(v.sensitivities) as ValueRef[]) {
      if (chained.has(r)) continue;
      const u = used.get(r);
      if (u !== undefined) chained.set(r, { ref: r, value: u.value, own: u.total, df: 0, sensitivities: {} });
    }
  }
  const targets: ValueRef[] = [...learnedT].map((id) => refOf(id, BASE));
  if (delta !== null) targets.push(deltaRef);
  if (targets.length > 0) {
    const refs = [...chained.keys()];
    const cov = chainCovariance([...chained.values()], [], refs);
    for (const r of targets) {
      const i = refs.indexOf(r);
      const total = Math.sqrt(Math.max((cov[i] as number[])[i] as number, 0));
      const [p, k] = splitRef(r);
      const v = (out[p] as Record<EntryKey, ProfileValue>)[k] as ProfileValue;
      (out[p] as Record<EntryKey, ProfileValue>)[k] = { ...v, total };
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// observe: each session's own T (contract change 5, math §8.1)

/**
 * A session's own T's sensitivities (math §8.1, R96): per read value the secant over its own spread within its declared
 * range of θ(h) = (A + ∂A h) / (B + ∂B h), exact as θ's numerator and denominator are linear in each read; on T's scale.
 */
function observedSecants(own: Own, read: ReadValue): Record<ValueRef, number> {
  const out: Record<ValueRef, number> = {};
  const scale = scaleOf(declarationOf(BASE), own.theta);
  for (const [ref, [dA, dB]] of own.parts) {
    const at = ref.indexOf('|');
    const value = read(ref.slice(0, at), ref.slice(at + 1));
    const x = numberOf(value);
    if (value === undefined || x === undefined) continue;
    const s0 = secantOf((h) => (own.A + dA * h) / (own.B + dB * h), x, value.own, ref.slice(at + 1), own.theta, scale);
    if (s0 !== 0 && Number.isFinite(s0)) out[ref] = s0;
  }
  return out;
}

function observe(stat: LevelsStat, read: ReadValue): { values: Record<ValueRef, Observation>; blocks: [] } {
  const values: Record<ValueRef, Observation> = {};
  for (const s of stat) {
    if (s.track === POPULATION) continue;
    const own = ownT(s, read, { humans: true, slopeShift: 0 });
    if (own === undefined || !(own.v > 0)) continue;
    values[refOf(s.track, BASE)] = { kind: 'normal', value: own.theta, variance: own.v, df: own.cars - 1, sensitivities: observedSecants(own, read) };
  }
  return { values, blocks: [] };
}

// ---------------------------------------------------------------------------------------------------------------------
// The declaration

const ENTRIES: readonly EntryKey[] = ALL_ENTRIES.filter((e) => e.estimator === LEVELS_ID && !e.key.includes('#')).map((e) => e.key);

export const levelsEstimator: Estimator<LevelsStat> = {
  id: LEVELS_ID,
  unit: UNIT,
  entries: ENTRIES,
  blockBecause:
    "the rounds' field levels differ by track base, round level and lobby difficulty at once, and difficulty changes only between rounds, so no difference isolates one of them; fitted in two steps (R51, R53): δ_diff with each track's τ_W where T cancels, then T per track with both fixed; the between spreads are learned only with the values they pull (R61)",
  isolatedBy:
    "the rounds' field levels from push sessions only (R44): each session's own T from its dry clean AI-driven laps outside warm-up windows against every car's full learned prediction (R40, R44); step 1 one track's rounds at different lobby difficulties, as fractions of the track's mean (T cancels; W integrated out with that track's τ_W, τ_S fixed), age-weighted; step 2 each track's rounds unweighted with δ_diff and τ_W fixed",
  reads: READS,
  levelReads: [],
  subtracts: [RACE_MODE, DIFFICULTY_SLOPE, ...WARMUP_KEYS],
  kind: 'quick',
  version: VERSION,
  parents: {
    [BASE]: { track: { profile: POPULATION, key: BASE }, trackPopulation: null },
    [BASE_BETWEEN]: { trackPopulation: null },
    [TAU_W]: { track: { profile: POPULATION, key: TAU_W }, trackPopulation: null },
    [TAU_W_BETWEEN]: { trackPopulation: null },
    [DELTA]: { aiPopulation: null },
  },
  measure: (slice) => measure(slice),
  empty: [],
  combine,
  subtract,
  discount,
  estimate: (s, _prior, read, ctx) => estimate(s, read, ctx),
  fromValue: () => [],
  observe: (s, read) => observe(s, read),
};

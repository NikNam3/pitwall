// `race-start`'s estimators (race model run5 revision §2.1, R82, R88; math §2.1, §3.1, §3.2, §4.3, §6.1; R44, R46, R60,
// R61, R63, R65; C8, C25, C26, C31, C62a, C86):
//  - `race-start.lap1` (block `race-start.lap1Ms` + `race-start.gridSlopeMs`): one regression on the same laps, the
//    race's lap 1 against its grid slot: the slope from each race's laps about their own mean (the races' intercepts
//    free), pooled over the races (kind 2, on the track population, shrunk toward its declared default, a root); each
//    race's mean lap-1 residual less the slope's part, `lap1Ms` at slot 1 (kind 1, the field's level per track, toward
//    the track population's, R61, R65);
//  - `race-start.lap2` (`race-start.lap2Ms`): each race's mean lap-2 residual, kind 1 as `lap1Ms`;
//  - `race-start.driver` (`race-start.driverMs`, lap 1 only): each car's lap-1 residual less the field's lap 1 at its
//    slot (the track's `lap1Ms` at its session value, `levelReads`, plus the slope's part), kind 1 per driver role: an AI
//    driver toward the zero point `ai-start-0`, a person toward driver defaults (R60: solved apart).
//
// The laps (R82): laps 1 and 2 of a race of a car that started from a grid slot (its `grid` fact; a pit-lane starter, a
// `pitLane` car-location span at the frame the fact describes, C26, teaches nothing), clean (green: neutralised under
// 2 s, valid, neither an in-lap nor an out-lap; the shared clean-lap rule), dry (`dryLaps`, R31), fuel and wear known
// (realism-hidden: skipped, C8), in a race without equal car performance (the car offsets' frame, as `tyre-warmup`).
// No mistake filter: none is detectable on laps 1–2 (run5 revision §10). `lap1`/`lap2` learn on AI-driven frames (the
// cut, R60), `driver` on either role's.
//
// A lap's residual is its time less its car's full learned prediction by the one lap formula (`lapFormulaMs`, no
// warm-up and no start term, R46): T at the race's own session value (`session-levels.levels`, R88), evolution by session
// progress and fuel effect, the compound's fresh offset and scaled stated loss, the car's offset, the driver role's push
// pace at its race-day session value (`driver-pace.offset`, R88), its race mode and, on AI frames, its difficulty term.
// Its variance is the driver role's learned lap noise (R84: the track's field noise × the role's factor,
// `driverLapNoiseMs`). `observe` reads `read` (in a run: the snapshot's values and the
// upstream levels' session values); `estimate` reads each race's levels through `read(…, session)`. Raw laps per
// session: quick (C31.1).
import {
  carLocationSpans,
  currentLaps,
  isPerRaceLength,
  type EntryKey,
  type LapRecord,
  type ParentRef,
  type ProfileId,
  type ProfileKind,
  type ProfileValue,
  type RaceLength,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import { situationAt, type DeepReadonly, type Estimator, type EstimatorCtx, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { shrink } from '../shared/estimation/index.ts';
import { lapFormulaMs, LOSS_CURVE_KNOTS_PCT, lossCurveAtMs, progressLapsIndexOfCurrent, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { cleanLap } from '../shared/slices/conditions.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { membershipSourceOf } from '../shared/slices/membership.ts';
import { driverLapNoiseMs } from '../tyre-pace/lap-noise.ts';
import { keysOf, poolGroup, type Member, type PooledSession } from '../race-interaction/pooling.ts';
import { declaredValue, entriesOf, kind1Stage, learned, namedDrivers, refOf, refOfSlice, roleAt, tyreProfileOf, type Group } from '../tyre-pace/common.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const UNIT = 'race-start';
const VERSION = 1;

export const RACE_START_IDS = { lap1: 'race-start.lap1', lap2: 'race-start.lap2', driver: 'race-start.driver' } as const;
const IDS = RACE_START_IDS;
const KEYS = { lap1: 'race-start.lap1Ms', slope: 'race-start.gridSlopeMs', lap2: 'race-start.lap2Ms', driver: 'race-start.driverMs' } as const;

const TRACK_POPULATION: ProfileId = 'track:population';
const AI_POPULATION: ProfileId = 'driver:ai-population';
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';
/** The zero point of an AI driver's own start (ai-start-0): the AI field's start is the track's (math §6.1). */
const AI_START_ZERO = 'ai-start-0';

/** The values the lap formula holds that a start lap subtracts (R46). */
const BASE = 'session-levels.base';
const EVOLUTION = 'track-evolution.evolution';
const FUEL_EFFECT = 'track-evolution.fuelEffect';
const FRESH_OFFSET = 'tyre-pace.freshOffset';
const LOSS_SCALE = 'tyre-pace.lossScale';
const CURVE_KEYS: readonly EntryKey[] = LOSS_CURVE_KNOTS_PCT.map((k) => `tyre-pace.lossCurve.${k}`);
const CAR_OFFSET = 'car-pace.offset';
const DRIVER_PACE = 'driver-pace.offset';
const RACE_MODE = 'driver-pace.raceMode';
const DIFFICULTY_SLOPE = 'driver-pace.difficultySlope';

/** The difficulty the difficulty term is centred on (math §2.1 stored form). */
const DIFFICULTY_CENTRE = 90;

/** E's and the driver roles' session values (R88): the upstream levels every start lap is measured against. */
const LEVELS = 'session-levels.levels';
const DRIVER_LEVELS = 'driver-pace.offset';

/** Every estimator whose values the full prediction holds (R46), in the chain before the start. */
const READS: readonly string[] = [
  LEVELS,
  'car-pace.offset',
  DRIVER_LEVELS,
  'driver-pace.race-mode',
  'driver-pace.difficulty-slope',
  'tyre-pace.fresh-offset',
  'tyre-pace.loss-curve',
  'tyre-pace.field-lap-noise',
  'tyre-pace.driver-lap-noise',
  'tyre-pace.loss-scale',
  'tyre-warmup.lap-1',
  'tyre-warmup.lap-2',
  'track-evolution.fuel-evolution',
];

// ---------------------------------------------------------------------------------------------------------------------
// The statistic: raw laps only (C31)

/** One start lap that teaches: its lap (1 or 2), its grid slot, its driver role and profiles, its time and state. */
type StartLap = {
  lap: 1 | 2;
  slot: number;
  role: 'ai' | 'human';
  driver: ProfileId;
  car: ProfileId;
  tyre: ProfileId;
  ms: number;
  progress: number;
  fuelKg: number;
  wearMid: number;
};

/** One race: its ref, round, track, setting, AI difficulty, the driver roles it names, its start laps. */
type StartSession = {
  ref: SessionRef;
  round: string;
  track: ProfileId | null;
  raceLength: RaceLength | 'unknown';
  difficulty: number | null;
  drivers: readonly { profile: ProfileId; role: 'ai' | 'human' }[];
  laps: readonly StartLap[];
};

/** The statistic: the sessions in the order combined. */
export type StartStat = readonly StartSession[];

const meanCorner = (c: DeepReadonly<LapRecord>['wearAtStartPct']): number | null =>
  c.fl.known && c.fr.known && c.rl.known && c.rr.known ? (c.fl.value + c.fr.value + c.rl.value + c.rr.value) / 4 : null;

/** The entries' teaching kinds (races; every entry alike). */
const TEACHES: readonly string[] = entryOf(KEYS.lap1)?.teaches ?? [];

/**
 * Each grid-slot starter's slot (C26): the race's `grid` facts, less the cars in the pit lane at the frame the fact
 * describes (a `pitLane` car-location span there, the projection's `situationAt`).
 */
function gridSlots(slice: DeepReadonly<SessionSlice>): Map<number, number> {
  const out = new Map<number, number>();
  const history = slice.projection;
  for (const g of history.grid) {
    const location = situationAt({ history } as never, g.frame)[carLocationSpans.machine] ?? [];
    if (location.some((s) => s.carId === g.carId && s.kind === 'pitLane')) continue;
    out.set(g.carId, g.slot);
  }
  return out;
}

/** One race's statistic (see the header). */
function measureStart(slice: DeepReadonly<SessionSlice>): StartStat {
  const d = slice.settings.aiDifficulty;
  const session: Omit<StartSession, 'laps'> = {
    ref: refOfSlice(slice),
    round: slice.round,
    track: slice.association.track ?? null,
    raceLength: slice.settings.raceLength,
    difficulty: d.known ? d.value : null,
    drivers: namedDrivers(slice),
  };
  const equal = slice.settings.equalCars;
  if (slice.kind === 'none' || !TEACHES.includes(slice.kind) || !equal.known || equal.value || session.track === null) return [{ ...session, laps: [] }];
  const slots = gridSlots(slice);
  if (slots.size === 0) return [{ ...session, laps: [] }];
  const projection = slice.projection;
  const current = currentLaps(projection.laps as readonly LapRecord[]);
  type Row = Omit<StartLap, 'progress'> & { startAt: number };
  const candidates: DeepReadonly<LapRecord>[] = [];
  const rows: Row[] = [];
  for (const l of current) {
    if (l.lapNumber !== 1 && l.lapNumber !== 2) continue;
    const slot = slots.get(l.carId);
    if (slot === undefined) continue;
    if (!cleanLap(l) || !(l.lapTimeMs > 0) || !l.fuelAtStartKg.known || !l.fuelAtEndKg.known) continue;
    const ws = meanCorner(l.wearAtStartPct);
    const we = meanCorner(l.wearAtEndPct);
    if (ws === null || we === null) continue;
    const role = roleAt(slice, l.carId, l.frame);
    const car = slice.association.car[l.carId] ?? null;
    const tyre = tyreProfileOf(slice, l.actualCompound);
    if (role === null || car === null || tyre === null) continue;
    candidates.push(l);
    rows.push({
      lap: l.lapNumber,
      slot,
      role: role.role,
      driver: role.profile,
      car,
      tyre,
      ms: l.lapTimeMs,
      fuelKg: (l.fuelAtStartKg.value + l.fuelAtEndKg.value) / 2,
      wearMid: (ws + we) / 2,
      startAt: l.completedAt - l.lapTimeMs,
    });
  }
  if (rows.length === 0) return [{ ...session, laps: [] }];
  const dry = dryLaps(candidates, projection.weather, membershipSourceOf(slice));
  const progressAt = progressLapsIndexOfCurrent(current);
  const laps: StartLap[] = rows.filter((_, i) => dry[i] === true).map(({ startAt, ...r }) => ({ ...r, progress: progressAt(startAt as never) }));
  return [{ ...session, laps }];
}

const combine = (a: StartStat, b: StartStat): StartStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const subtract = (a: StartStat, b: StartStat): StartStat => {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('race-start: subtracting more sessions than the statistic holds');
  a.slice(a.length - b.length).forEach((s, i) => {
    if (JSON.stringify(s) !== JSON.stringify(b[i])) throw new Error('race-start: subtracting a session that is not the last ones combined');
  });
  return a.slice(0, a.length - b.length);
};
/** Every race counts alike (no age weight): the identity. */
const discount = (s: StartStat): StartStat => s;

// ---------------------------------------------------------------------------------------------------------------------
// A start lap's residual against its full learned prediction

const numberOf = (v: DeepReadonly<{ value: { known: boolean; value?: number } }> | undefined): number | undefined => (v !== undefined && v.value.known ? (v.value.value as number) : undefined);

/** The key a session with setting `rl` reads of `key` (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const atSetting = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

/** A read value: its number and its ref (null: a fixed input, no sensitivity). */
type Got = { x: number; ref: ValueRef | null };

/** A lap's residual (ms), its noise variance and ∂ residual / ∂ each read value. */
type Residual = { r: number; v: number; dy: Record<ValueRef, number> };

const unitCurve = (m: number): LossCurveMs => LOSS_CURVE_KNOTS_PCT.map((_, i) => (i === m ? 1 : 0)) as unknown as LossCurveMs;

/** The session's reader: each value read once, at its setting, naming the session (`estimate`'s session values). */
const readerOf = (s: StartSession, read: ReadValue): ((profile: ProfileId, key: EntryKey) => Got | null) => {
  const cache = new Map<string, Got | null>();
  return (profile, key) => {
    const k = atSetting(key, s.raceLength);
    const ck = `${profile}|${k}`;
    const hit = cache.get(ck);
    if (hit !== undefined) return hit;
    const x = numberOf(read(profile, k, s.ref));
    const got = x === undefined ? null : { x, ref: ck as ValueRef };
    cache.set(ck, got);
    return got;
  };
};

/**
 * `l`'s residual against its full learned prediction (see the header); null where the prediction misses a read value.
 * Its variance: the driver role's lap noise, read through `read` (R84, `driverLapNoiseMs`, the one reader).
 */
function residualOf(s: StartSession, l: StartLap, get: (profile: ProfileId, key: EntryKey) => Got | null, read: ReadValue): Residual | null {
  if (s.track === null) return null;
  const base = get(s.track, BASE);
  const evolution = get(s.track, EVOLUTION);
  const gamma = get(s.track, FUEL_EFFECT);
  const fresh = get(l.tyre, FRESH_OFFSET);
  const scale = get(l.tyre, LOSS_SCALE);
  const knots = CURVE_KEYS.map((k) => get(l.tyre, k));
  const noise = driverLapNoiseMs(read, s.track, l.driver);
  const sigma = noise === undefined ? null : { x: noise.value };
  const car = get(l.car, CAR_OFFSET);
  const driver = get(l.driver, DRIVER_PACE);
  const mode = get(l.driver, RACE_MODE);
  // the difficulty term acts on AI-driven frames only (math §2.1)
  const difficulty = l.role === 'ai' ? s.difficulty : null;
  const off = difficulty === null ? 0 : difficulty - DIFFICULTY_CENTRE;
  const slope: Got | null = off === 0 ? { x: 0, ref: null } : get(l.driver, DIFFICULTY_SLOPE);
  if (base === null || evolution === null || gamma === null || fresh === null || scale === null || sigma === null || car === null || driver === null || mode === null || slope === null) return null;
  if (knots.some((k) => k === null)) return null;
  const curve = knots.map((k) => (k as Got).x) as unknown as LossCurveMs;
  const T = base.x;
  const pred = lapFormulaMs(
    {
      baseMs: T,
      fieldLevel: 0,
      evolution: evolution.x,
      car: car.x,
      driver: driver.x,
      difficulty: slope.x,
      raceMode: mode.x,
      freshOffset: fresh.x,
      lossCurveMs: curve,
      lossScale: scale.x,
      warmupMs: [0, 0],
      fuelEffectMsPerKg: gamma.x,
    },
    { progressLaps: l.progress, fuelKg: l.fuelKg, setAgeLaps: l.lap - 1, wearPct: l.wearMid, difficulty, race: true },
  );
  const dy: Record<ValueRef, number> = {};
  // ∂ residual / ∂ each read value: −∂ prediction
  const add = (ref: ValueRef | null, d: number): void => {
    if (ref === null || d === 0) return;
    dy[ref] = (dy[ref] ?? 0) - d;
  };
  add(base.ref, 1 + evolution.x * l.progress + fresh.x + car.x + driver.x + slope.x * off + mode.x);
  add(evolution.ref, T * l.progress);
  add(gamma.ref, l.fuelKg);
  add(fresh.ref, T);
  add(car.ref, T);
  add(driver.ref, T);
  add(mode.ref, T);
  add(slope.ref, T * off);
  add(scale.ref, lossCurveAtMs(curve, l.wearMid));
  knots.forEach((k, m) => add((k as Got).ref, scale.x * lossCurveAtMs(unitCurve(m), l.wearMid)));
  return { r: l.ms - pred, v: sigma.x * sigma.x, dy };
}

/** `a` + `k` · `b` into `a` (sensitivities). */
const addInto = (a: Record<ValueRef, number>, b: Readonly<Record<ValueRef, number>>, k: number): void => {
  for (const [ref, d] of Object.entries(b) as [ValueRef, number][]) a[ref] = (a[ref] ?? 0) + k * d;
};

/** One lap's residual with its grid offset `x = slot − 1`. */
type Row = Residual & { x: number };

/** The session's residuals of lap `lap` on frames of `role` (any role: undefined). */
function rowsOf(s: StartSession, lap: 1 | 2, read: ReadValue, role?: 'ai' | 'human'): Row[] {
  const get = readerOf(s, read);
  const out: Row[] = [];
  for (const l of s.laps) {
    if (l.lap !== lap || (role !== undefined && l.role !== role)) continue;
    const res = residualOf(s, l, get, read);
    if (res !== null) out.push({ ...res, x: l.slot - 1 });
  }
  return out;
}

/** The mean of `rows` less `slope · x`: its value, variance (the lap noise over the laps) and sensitivities. */
function fieldMean(rows: readonly Row[], slope: number): { y: number; v: number; xBar: number; dy: Record<ValueRef, number> } {
  const n = rows.length;
  let sum = 0;
  let noise = 0;
  let xs = 0;
  const dy: Record<ValueRef, number> = {};
  for (const r of rows) {
    sum += r.r - slope * r.x;
    noise += r.v;
    xs += r.x;
    addInto(dy, r.dy, 1 / n);
  }
  return { y: sum / n, v: noise / (n * n), xBar: xs / n, dy };
}

/**
 * The race's lap-1 slope from its laps about their own mean (least squares, the race's intercept free): its value, its
 * variance from each lap's noise and ∂ slope / ∂ each read value; undefined with fewer than two slots.
 */
function raceSlope(rows: readonly Row[]): { b: number; v: number; dy: Record<ValueRef, number> } | undefined {
  const n = rows.length;
  if (n < 2) return undefined;
  let xs = 0;
  let rs = 0;
  for (const r of rows) {
    xs += r.x;
    rs += r.r;
  }
  const xm = xs / n;
  const rm = rs / n;
  let sxx = 0;
  let sxr = 0;
  for (const r of rows) {
    sxx += (r.x - xm) ** 2;
    sxr += (r.x - xm) * (r.r - rm);
  }
  if (!(sxx > 0)) return undefined;
  let v = 0;
  const dy: Record<ValueRef, number> = {};
  for (const r of rows) {
    const c = (r.x - xm) / sxx;
    v += c * c * r.v;
    if (c !== 0) addInto(dy, r.dy, c);
  }
  return { b: sxr / sxx, v, dy };
}

/** A declared default's number and spread. */
const declaredOf = (key: EntryKey): { value: number; spread: number } => {
  const d = entryOf(key)?.declared;
  if (d === undefined || !('value' in d) || !d.value.known) throw new Error(`race-start: ${key} has no declared default`);
  return { value: d.value.value, spread: d.spread };
};

/**
 * The slope (kind 2, a root on the track population): every race's own slope pooled by precision, shrunk toward its
 * declared default; with no race holding two slots its declared default.
 */
function slopeOf(s: StartStat, read: ReadValue, ctx: EstimatorCtx): { value: ProfileValue; b: number; v: number } {
  let p = 0;
  let pb = 0;
  const sessions: SessionRef[] = [];
  for (const session of s) {
    const fit = raceSlope(rowsOf(session, 1, read, 'ai'));
    if (fit === undefined || !(fit.v > 0)) continue;
    p += 1 / fit.v;
    pb += fit.b / fit.v;
    sessions.push(session.ref);
  }
  if (!(p > 0)) {
    const d = declaredOf(KEYS.slope);
    return { value: declaredValue(KEYS.slope), b: d.value, v: d.spread * d.spread };
  }
  const root = declaredOf(KEYS.slope);
  const r = shrink(pb / p, 1 / Math.sqrt(p), root.value, root.spread);
  return { value: learned(r.value, r.spread, r.spread, { ctx, sessions }), b: r.value, v: r.spread * r.spread };
}

/** The tracks the statistic names (every one, data or none). */
const namedTracks = (s: StartStat): ProfileId[] => [...new Set(s.flatMap((x) => (x.track === null ? [] : [x.track])))].sort();

// ---------------------------------------------------------------------------------------------------------------------
// The parents (entry keys "Added by the run5 revision")

/** A track's value and τs toward the track population's same key; the population's keys and every between spread roots. */
const trackParents = (key: EntryKey): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = keysOf(key);
  const shrinking = (x: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ track: { profile: TRACK_POPULATION, key: x }, trackPopulation: null });
  const root = { trackPopulation: null };
  return { [key]: shrinking(key), [k.tauRound]: shrinking(k.tauRound), [k.tauSession]: shrinking(k.tauSession), [k.tauRoundBetween]: root, [k.tauSessionBetween]: root, [k.tauBetween]: root };
};

/** An AI driver's own start the zero point ai-start-0, a person's driver defaults'; each profile's τs toward its population's; the populations' keys and every between spread roots. */
const driverParents = (): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = keysOf(KEYS.driver);
  const shrinking = (x: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ aiDriver: { profile: AI_POPULATION, key: x }, person: { profile: DRIVER_DEFAULTS, key: x }, aiPopulation: null, driverDefaults: null });
  const root = { aiPopulation: null, driverDefaults: null };
  return {
    [KEYS.driver]: { aiDriver: { zeroPoint: AI_START_ZERO }, person: { profile: DRIVER_DEFAULTS, key: KEYS.driver }, aiPopulation: null, driverDefaults: null },
    [k.tauRound]: shrinking(k.tauRound),
    [k.tauSession]: shrinking(k.tauSession),
    [k.tauRoundBetween]: root,
    [k.tauSessionBetween]: root,
    [k.tauBetween]: root,
  };
};

// ---------------------------------------------------------------------------------------------------------------------
// The declarations

const algebra = {
  kind: 'quick' as const,
  version: VERSION,
  measure: (slice: DeepReadonly<SessionSlice>): StartStat => measureStart(slice),
  empty: [] as StartStat,
  combine,
  subtract,
  discount,
  fromValue: (): StartStat => [],
};

const LAPS_TEACH =
  'laps 1 and 2 of a race of the cars that started from a grid slot (the grid facts; a pit-lane starter never), green, dry, neither an in-lap nor an out-lap';

const KIND1_BLOCK =
  "a kind-1 value with its levels: each track's value, its round and session τ and the track population's between spreads rest on the same races' observations (the nested marginal, `profileTaus`, R61; math §4.3)";

/** `race-start.lap1`: the block of lap 1 at slot 1 and the grid slope (see the header). */
const lap1: Estimator<StartStat> = {
  ...algebra,
  id: IDS.lap1,
  unit: UNIT,
  entries: entriesOf(IDS.lap1).map((e) => e.key),
  blockBecause: `lap 1 at slot 1 and the slope per slot are the intercept and the slope of one regression on the same laps (each race's lap 1 against its grid slot), so neither is measured without the other; ${KIND1_BLOCK}`,
  isolatedBy: `${LAPS_TEACH}, on AI-driven frames: lap 1 against the car's full learned prediction at the race's own E and each driver role's race-day level (R46, R88), regressed on the grid slot`,
  reads: READS,
  levelReads: [LEVELS, DRIVER_LEVELS],
  parents: { ...trackParents(KEYS.lap1), [KEYS.slope]: { trackPopulation: null } },
  estimate: (s, prior, read, ctx) => {
    const out: ProfileValues = {};
    const slope = slopeOf(s, read, ctx);
    out[TRACK_POPULATION] = { ...out[TRACK_POPULATION], [KEYS.slope]: slope.value };
    const data = new Map<ProfileId, Group[]>();
    for (const session of s) {
      if (session.track === null) continue;
      const rows = rowsOf(session, 1, read, 'ai');
      if (rows.length === 0) continue;
      const m = fieldMean(rows, slope.b);
      // the slope's own uncertainty enters each race's intercept at its mean grid offset
      data.set(session.track, [...(data.get(session.track) ?? []), { y: m.y, v: m.v + m.xBar * m.xBar * slope.v, a: 1, round: session.round, ref: session.ref, dy: m.dy }]);
    }
    kind1Stage({ key: KEYS.lap1, population: TRACK_POPULATION, named: namedTracks(s), data, log: false, prior, read, ctx, out });
    return out;
  },
  observe: (s, read) => {
    const values: Record<ValueRef, Observation> = {};
    for (const session of s) {
      if (session.track === null) continue;
      const learnedSlope = read(TRACK_POPULATION, KEYS.slope, session.ref);
      const b0 = numberOf(learnedSlope);
      const rows = rowsOf(session, 1, read, 'ai');
      if (learnedSlope === undefined || b0 === undefined || rows.length === 0) continue;
      // the slope this race's lap 1 is read at: the learned slope (its value ± total) updated by the race's own laps
      // (the block's one regression), so lap 1 at slot 1 rests on both; w = the learned slope's share
      const own = raceSlope(rows);
      const p0 = learnedSlope.total > 0 ? 1 / (learnedSlope.total * learnedSlope.total) : Number.POSITIVE_INFINITY;
      const w = own === undefined || !Number.isFinite(p0) ? 1 : p0 / (p0 + 1 / own.v);
      const b = own === undefined ? b0 : w * b0 + (1 - w) * own.b;
      const m = fieldMean(rows, b);
      const sensitivities: Record<ValueRef, number> = { ...m.dy };
      if (own !== undefined && w < 1) addInto(sensitivities, own.dy, -m.xBar * (1 - w));
      if (m.xBar !== 0 && w > 0) sensitivities[refOf(TRACK_POPULATION, KEYS.slope)] = (sensitivities[refOf(TRACK_POPULATION, KEYS.slope)] ?? 0) - m.xBar * w;
      // the race's own slope's noise at the race's mean grid offset (conditional on the learned slope)
      const slopeVar = own === undefined ? 0 : (1 - w) * (1 - w) * own.v;
      values[refOf(session.track, KEYS.lap1)] = { kind: 'normal', value: m.y, variance: m.v + m.xBar * m.xBar * slopeVar, df: Math.max(0, rows.length - 2), sensitivities };
    }
    return { values, blocks: [] };
  },
};

/** `race-start.lap2`: race lap 2's extra time (see the header). */
const lap2: Estimator<StartStat> = {
  ...algebra,
  id: IDS.lap2,
  unit: UNIT,
  entries: entriesOf(IDS.lap2).map((e) => e.key),
  blockBecause: KIND1_BLOCK,
  isolatedBy: `${LAPS_TEACH}, on AI-driven frames: lap 2 against the car's full learned prediction at the race's own E and each driver role's race-day level (R46, R88)`,
  reads: READS,
  levelReads: [LEVELS, DRIVER_LEVELS],
  parents: trackParents(KEYS.lap2),
  estimate: (s, prior, read, ctx) => {
    const out: ProfileValues = {};
    const data = new Map<ProfileId, Group[]>();
    for (const session of s) {
      if (session.track === null) continue;
      const rows = rowsOf(session, 2, read, 'ai');
      if (rows.length === 0) continue;
      const m = fieldMean(rows, 0);
      data.set(session.track, [...(data.get(session.track) ?? []), { y: m.y, v: m.v, a: 1, round: session.round, ref: session.ref, dy: m.dy }]);
    }
    kind1Stage({ key: KEYS.lap2, population: TRACK_POPULATION, named: namedTracks(s), data, log: false, prior, read, ctx, out });
    return out;
  },
  observe: (s, read) => {
    const values: Record<ValueRef, Observation> = {};
    for (const session of s) {
      if (session.track === null) continue;
      const rows = rowsOf(session, 2, read, 'ai');
      if (rows.length === 0) continue;
      const m = fieldMean(rows, 0);
      values[refOf(session.track, KEYS.lap2)] = { kind: 'normal', value: m.y, variance: m.v, df: Math.max(0, rows.length - 1), sensitivities: m.dy };
    }
    return { values, blocks: [] };
  },
};

/** One driver role's lap-1 start in one race against the field's lap 1 at its slot: value, variance, sensitivities. */
type Own = { profile: ProfileId; role: 'ai' | 'human'; value: number; v: number; sensitivities: Record<ValueRef, number> };

/**
 * Each driver role's own start in session `s` (lap 1 only): its residual less the track's `lap1Ms` (its session value)
 * and the slope's part at its slot. None where the race's track or either read value is missing.
 */
function driverStarts(s: StartSession, read: ReadValue): Own[] {
  if (s.track === null) return [];
  const get = readerOf(s, read);
  const field = get(s.track, KEYS.lap1);
  const slope = get(TRACK_POPULATION, KEYS.slope);
  if (field === null || slope === null) return [];
  const out: Own[] = [];
  for (const l of s.laps) {
    if (l.lap !== 1) continue;
    const res = residualOf(s, l, get, read);
    if (res === null) continue;
    const x = l.slot - 1;
    const sensitivities: Record<ValueRef, number> = { ...res.dy };
    if (field.ref !== null) sensitivities[field.ref] = (sensitivities[field.ref] ?? 0) - 1;
    if (slope.ref !== null && x !== 0) sensitivities[slope.ref] = (sensitivities[slope.ref] ?? 0) - x;
    out.push({ profile: l.driver, role: l.role, value: res.r - field.x - slope.x * x, v: res.v, sensitivities });
  }
  return out;
}

/** `race-start.driver`: a driver role's own start against the field's lap 1 at its slot (see the header). */
const driver: Estimator<StartStat> = {
  ...algebra,
  id: IDS.driver,
  unit: UNIT,
  entries: entriesOf(IDS.driver).map((e) => e.key),
  blockBecause: "a kind-1 value with its levels: each driver role's value, its round and session τ and its population's between spreads rest on the same races' observations (the nested marginal, `profileTaus`, R61; math §4.3)",
  isolatedBy: `${LAPS_TEACH}, on either role's frames: a car's lap 1 against its full learned prediction at the race's own E and its race-day level (R46, R88), less the field's lap 1 at its slot (the track's lap1Ms at its session value and the grid slope)`,
  reads: [...READS, IDS.lap1, IDS.lap2],
  levelReads: [LEVELS, DRIVER_LEVELS, IDS.lap1],
  parents: driverParents(),
  estimate: (s, prior, read, ctx) => {
    const out: ProfileValues = {};
    const named = [...new Map(s.flatMap((x) => x.drivers).map((d) => [`${d.role}|${d.profile}`, d])).values()];
    const sessionsOf = new Map<string, PooledSession[]>();
    for (const session of s) {
      for (const o of driverStarts(session, read)) {
        const id = `${o.role}|${o.profile}`;
        sessionsOf.set(id, [...(sessionsOf.get(id) ?? []), { centre: { value: o.value, se: Math.sqrt(o.v) }, weight: 1, round: session.round, ref: session.ref }]);
      }
    }
    // AI drivers and persons solved apart (R60): an AI driver toward the zero point, a person toward driver defaults
    for (const [role, population, parent] of [
      ['ai', AI_POPULATION, { kind: 'zeroPoint', value: 0 }],
      ['human', DRIVER_DEFAULTS, { kind: 'population' }],
    ] as const) {
      const group = named.filter((d) => d.role === role).map((d) => d.profile);
      const members: Member[] = group.map((id) => ({ id, sessions: sessionsOf.get(`${role}|${id}`) ?? [] }));
      poolGroup(out, { key: KEYS.driver, population, named: group, members, prior, hyper: ctx.hyper, parent });
    }
    return out;
  },
  observe: (s, read) => {
    const values: Record<ValueRef, Observation> = {};
    for (const session of s) {
      for (const o of driverStarts(session, read)) {
        values[refOf(o.profile, KEYS.driver)] = { kind: 'normal', value: o.value, variance: o.v, df: 0, sensitivities: o.sensitivities };
      }
    }
    return { values, blocks: [] };
  },
};

/** Every estimator of `race-start`, in chain order (lap 1, lap 2, then the driver roles reading lap 1's session value). */
export const RACE_START_ESTIMATORS: readonly Estimator<unknown>[] = [lap1, lap2, driver] as readonly Estimator<unknown>[];

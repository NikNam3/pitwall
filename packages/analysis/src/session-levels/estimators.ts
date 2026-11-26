// `session-levels`' estimators (race model Plan 2 E5; design §8 (the τ_S row); math §3 "Learning τ_S and τ_W", §3.2,
// §4.3; entry keys §1–§3; R16, R44, R60, R61, R64; C8, C25, C26, C31, C62a): `session-levels.tau-session` learns τ_S
// (`session-levels.base.tauSession`, kind 3), the spread of the field's level between the push sessions (practice,
// qualifying) of one round: one track, one lobby difficulty, one round level, so `T`, `δ_diff` and `W` cancel. Each
// track's τ_S is its own, pulled toward the global value on `track:population` on the log scale, with the spread of log
// τ_S between tracks (`session-levels.base.tauSession.tauBetween`) learned with them (R61) through the one-axis
// `profileTau`.
//
// The statistic (quick, C31: raw laps, no read value): per session its round, kind, track, difficulty and setting, and
// its laps that count: AI-driven (the cut, R44, R60: a person's laps never move τ_S), dry (`dryLaps`, R19, R31), clean
// (`cleanLap`), outside warm-up windows (`warmupWindow`), with their state at the lap's start (session progress R48,
// fuel, set age, wear; realism-hidden parts skip the lap, C8), car, driver and tyre profiles. Only practice and
// qualifying without equal cars count laps (design §4, §8); every session names its track.
//
// `estimate`: per round and push kind the one session with most laps that count (ties: the smaller session uid), one
// pair per round, a pair whose difficulties differ (or one is unknown) skipped (design §8); no minimum of laps or cars
// (R64). A session's field level is the mean of its laps' residuals against each car's full learned prediction (L1's
// `fullResidualMs`: every learned value the lap formula holds, R44), as a fraction of T; its variance is the
// car-clustered spread of that mean (each car's summed deviations, squared, over the laps' count squared), so the
// drivers' own session levels count into it and a car whose offsets are subtracted moves nothing. Per track the pairs'
// likelihood of τ_S, each round's level integrated out (`pairLogLik`: the density of the pair's difference, Student-t
// levels with the run's ν as a scale mixture, R25), goes to
// `profileTau` with the population's declared default as its prior and the between spread's declared default as its.
// A track the statistic names without a pair is its parent widened by the between spread (`noDataTauValue`, R61, R63);
// with no pair anywhere the population holds its declared defaults (a root, C86). Kind 3: `observe` gives nothing, a
// run never moves it (R24a, R30). Track values are unweighted (R16): `discount` is the identity.
import {
  ActualCompound,
  actualCompoundFromCode,
  currentLaps,
  isPerRaceLength,
  known,
  type Association,
  type EntryKey,
  type LapRecord,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionKind,
  type SessionRef,
  type StintRecord,
  type ValueRef,
} from '@pitwall/domain';
import { type DeepReadonly, type Estimator, type EstimatorCtx, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { noDataTauValue, profileTau, storedTau, tauValue, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { dropTail } from '../shared/estimation/matrix.ts';
import { logNormal, mixtureNodes } from '../shared/estimation/quadrature.ts';
import { fullResidualMs, LOSS_CURVE_KNOTS_PCT, progressLapsIndexOfCurrent, warmupWindow, type LapState, type LapValues, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { cleanLap } from '../shared/slices/conditions.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { membershipSourceOf } from '../shared/slices/membership.ts';

const UNIT = 'session-levels';
const VERSION = 1;
const POPULATION: ProfileId = 'track:population';

// ---------------------------------------------------------------------------------------------------------------------
// Keys

const TAU_SESSION_ID ='session-levels.tau-session';
const TAU_S = 'session-levels.base.tauSession';
const TAU_S_BETWEEN = 'session-levels.base.tauSession.tauBetween';
/** γ and evolution: one block (E4), the estimator it reads. */
const FUEL_EVOLUTION_ID = 'track-evolution.fuel-evolution';

const BASE = 'session-levels.base';
const EVOLUTION = 'track-evolution.evolution';
const FUEL_EFFECT = 'track-evolution.fuelEffect';
const CAR_OFFSET = 'car-pace.offset';
const DRIVER_OFFSET = 'driver-pace.offset';
const DIFFICULTY_SLOPE = 'driver-pace.difficultySlope';
const FRESH_OFFSET = 'tyre-pace.freshOffset';
const LOSS_SCALE = 'tyre-pace.lossScale';
const CURVE_KEYS: readonly EntryKey[] = LOSS_CURVE_KNOTS_PCT.map((knot) => `tyre-pace.lossCurve.${knot}`);
const WARMUP_KEYS = ['tyre-warmup.lap1', 'tyre-warmup.lap2'] as const;

/** The push kinds whose sessions pair within a round (math §3). */
const PUSH: readonly SessionKind[] = ['practice', 'qualifying'];

// ---------------------------------------------------------------------------------------------------------------------
// The statistic

/**
 * A session's laps that count, column by column (one array per field: a live practice holds over a thousand laps and is
 * measured every pass): each lap's time, car slot, tyre profile (null: none named) and state at its start (session
 * progress, fuel, set age, mean wear; R48).
 */
type TauLaps = { lapMs: number[]; slot: number[]; tyre: (ProfileId | null)[]; progress: number[]; fuel: number[]; age: number[]; wear: number[] };

/**
 * One session: its ref, round, kind, track, lobby difficulty (null: unknown), setting, the car and AI driver profile
 * each slot's roles name, and its laps that count.
 */
type SessionTau = {
  ref: SessionRef;
  round: string;
  kind: SessionKind | 'none';
  track: ProfileId;
  difficulty: number | null;
  raceLength: RaceLength | 'unknown';
  car: readonly (ProfileId | null)[];
  driver: readonly (ProfileId | null)[];
  laps: TauLaps;
};

const noLaps = (): TauLaps => ({ lapMs: [], slot: [], tyre: [], progress: [], fuel: [], age: [], wear: [] });

/** The statistic: the sessions in the order combined (raw laps: exact under combine, subtract and the folds, math §8.2). */
export type TauSessionStat = readonly SessionTau[];

/** The game's code of each actual compound (`actualCompoundFromCode` inverted): the tyre role's key (C62c). */
const CODE_OF: ReadonlyMap<string, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([compound]) => compound !== ActualCompound.unknown),
);

const tyreOf = (association: DeepReadonly<Association>, lap: DeepReadonly<LapRecord>): ProfileId | null => {
  const code = CODE_OF.get(lap.actualCompound);
  if (code === undefined) return null;
  return (Object.hasOwn(association.tyre, code) ? association.tyre[code] : null) ?? null;
};

/** The mean of a lap's four corners' wear at its start; undefined where one is unknown (C8). */
const wearOf = (lap: DeepReadonly<LapRecord>): number | undefined => {
  const w = lap.wearAtStartPct;
  if (!w.fl.known || !w.fr.known || !w.rl.known || !w.rr.known) return undefined;
  return (w.fl.value + w.fr.value + w.rl.value + w.rr.value) / 4;
};

const covers = (ranges: DeepReadonly<SessionSlice>['roleFrames'][number]['ai'], frame: number): boolean => {
  for (const r of ranges) if (r.from <= frame && (r.to === undefined || frame < r.to)) return true;
  return false;
};

/** One session's statistic (see the header). */
function measureTau(slice: DeepReadonly<SessionSlice>): TauSessionStat {
  const session = {
    ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId },
    round: slice.round,
    kind: slice.kind,
    track: slice.association.track,
    difficulty: slice.settings.aiDifficulty.known ? slice.settings.aiDifficulty.value : null,
    raceLength: slice.settings.raceLength,
    car: [...slice.association.car],
    driver: [...slice.association.aiDriver],
  };
  const equal = slice.settings.equalCars;
  // design §4: equal-car sessions (or sessions whose setting is unknown, C3) teach no level entry
  if (slice.kind === 'none' || !PUSH.includes(slice.kind) || !equal.known || equal.value) return [{ ...session, laps: noLaps() }];
  const current = currentLaps(slice.projection.laps as readonly LapRecord[]);
  if (current.length === 0) return [{ ...session, laps: noLaps() }];
  const progressAt = progressLapsIndexOfCurrent(current);
  const aiFrames = new Map(slice.roleFrames.map((r) => [r.car as number, r.ai]));
  // each car's stints, once: `warmupWindow` reads only the lap's own car's
  const stintsOf = new Map<number, DeepReadonly<StintRecord>[]>();
  for (const s of slice.projection.stints) {
    const own = stintsOf.get(s.carId);
    if (own === undefined) stintsOf.set(s.carId, [s]);
    else own.push(s);
  }
  const candidates: DeepReadonly<LapRecord>[] = [];
  const wears: number[] = [];
  for (const l of current) {
    const car = l.carId as number;
    if ((slice.association.aiDriver[car] ?? null) === null || !cleanLap(l) || !l.fuelAtStartKg.known) continue;
    const ai = aiFrames.get(car);
    if (ai === undefined || !covers(ai, l.frame) || warmupWindow(l, stintsOf.get(car) ?? [])) continue;
    const wear = wearOf(l);
    if (wear === undefined) continue;
    candidates.push(l);
    wears.push(wear);
  }
  const laps = noLaps();
  if (candidates.length === 0) return [{ ...session, laps }];
  const dry = dryLaps(candidates, slice.projection.weather, membershipSourceOf(slice));
  for (let i = 0; i < candidates.length; i++) {
    if (dry[i] !== true) continue;
    const l = candidates[i] as DeepReadonly<LapRecord>;
    laps.lapMs.push(l.lapTimeMs);
    laps.slot.push(l.carId);
    laps.tyre.push(tyreOf(slice.association, l));
    laps.progress.push(progressAt(l.completedAt - l.lapTimeMs));
    laps.fuel.push((l.fuelAtStartKg as { value: number }).value);
    laps.age.push(l.tyreAgeAtStart);
    laps.wear.push(wears[i] as number);
  }
  return [{ ...session, laps }];
}

const combine = (a: TauSessionStat, b: TauSessionStat): TauSessionStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const subtract = (a: TauSessionStat, b: TauSessionStat): TauSessionStat => dropTail(a, b);
// R16: track values are unweighted; the runner still calls it (M7a)
const discount = (s: TauSessionStat): TauSessionStat => s;

// ---------------------------------------------------------------------------------------------------------------------
// Values

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** An entry's declared default (`value ± spread`). */
const declaredOf = (key: EntryKey): { value: number; spread: number; note: string } => {
  const d = entryOf(key)?.declared;
  if (d === undefined || !('value' in d) || !d.value.known) throw new Error(`session-levels: ${key} has no declared default`);
  return { value: d.value.value, spread: d.spread, note: d.from.note };
};

/** A root's declared default as a value (C86: no data → exactly it). */
const declaredValue = (key: EntryKey): ProfileValue => {
  const d = declaredOf(key);
  return { value: known(d.value, 0), total: d.spread, own: d.spread, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'declared', from: d.note }, stale: false };
};

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
const Z95 = 1.959963984540054;
const priorOf = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: (Math.log(p.hi) - Math.log(p.lo)) / (2 * Z95) });

/** The key a session at setting `rl` reads (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const keyAt = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

/** A session's field level (a fraction of T) and its variance; undefined where no lap has every value it reads (C3). */
type Level = { y: number; v: number };

/** The lap formula's values of a lap of car `carProfile`, AI driver `driverProfile` on `tyre`; undefined where `read` lacks one (C3). */
function lapValuesOf(read: (profile: ProfileId, key: EntryKey) => number | undefined, s: SessionTau, carProfile: ProfileId | null, driverProfile: ProfileId | null, tyre: ProfileId | null, baseMs: number): LapValues | undefined {
  if (carProfile === null || driverProfile === null || tyre === null) return undefined;
  const rl = s.raceLength;
  const evolution = read(s.track, keyAt(EVOLUTION, rl));
  const fuel = read(s.track, keyAt(FUEL_EFFECT, rl));
  const car = read(carProfile, CAR_OFFSET);
  const driver = read(driverProfile, DRIVER_OFFSET);
  const difficulty = read(driverProfile, DIFFICULTY_SLOPE);
  const fresh = read(tyre, FRESH_OFFSET);
  const lossScale = read(tyre, keyAt(LOSS_SCALE, rl));
  const w1 = read(tyre, WARMUP_KEYS[0]);
  const w2 = read(tyre, WARMUP_KEYS[1]);
  const curve = CURVE_KEYS.map((k) => read(tyre, k));
  if (evolution === undefined || fuel === undefined || car === undefined || driver === undefined || difficulty === undefined || fresh === undefined || lossScale === undefined || w1 === undefined || w2 === undefined || curve.includes(undefined)) {
    return undefined;
  }
  return {
    baseMs,
    fieldLevel: 0,
    evolution,
    car,
    driver,
    difficulty,
    raceMode: 0,
    freshOffset: fresh,
    lossCurveMs: curve as unknown as LossCurveMs,
    lossScale,
    warmupMs: [w1, w2],
    fuelEffectMsPerKg: fuel,
  };
}

/** Session `s`'s field level: its laps' mean residual against each car's full learned prediction (R44), with its car-clustered variance. */
function levelOf(s: SessionTau, read: (profile: ProfileId, key: EntryKey) => number | undefined): Level | undefined {
  const baseMs = read(s.track, BASE);
  if (baseMs === undefined || !(baseMs > 0)) return undefined;
  const rs: number[] = [];
  const slots: number[] = [];
  const laps = s.laps;
  for (let i = 0; i < laps.lapMs.length; i++) {
    const slot = laps.slot[i] as number;
    const v = lapValuesOf(read, s, s.car[slot] ?? null, s.driver[slot] ?? null, laps.tyre[i] ?? null, baseMs);
    if (v === undefined) continue;
    const state: LapState = { progressLaps: laps.progress[i] as number, fuelKg: laps.fuel[i] as number, setAgeLaps: laps.age[i] as number, wearPct: laps.wear[i] as number, difficulty: s.difficulty, race: false };
    rs.push(fullResidualMs(laps.lapMs[i] as number, v, state) / baseMs);
    slots.push(slot);
  }
  const n = rs.length;
  if (n === 0) return undefined;
  let sum = 0;
  for (const r of rs) sum += r;
  const y = sum / n;
  const byCar = new Map<number, number>();
  rs.forEach((r, i) => byCar.set(slots[i] as number, (byCar.get(slots[i] as number) ?? 0) + (r - y)));
  let ss = 0;
  for (const d of byCar.values()) ss += d * d;
  return { y, v: ss / (n * n) };
}

/** The round's one session of `kind`: the one with most laps that count (ties: the smaller session uid). */
const chosen = (sessions: readonly SessionTau[], kind: SessionKind): SessionTau | undefined => {
  let best: SessionTau | undefined;
  for (const s of sessions) {
    const n = s.laps.lapMs.length;
    if (s.kind !== kind || n === 0) continue;
    const m = best === undefined ? 0 : best.laps.lapMs.length;
    if (best === undefined || n > m || (n === m && String(s.ref.sessionUid) < String(best.ref.sessionUid))) best = s;
  }
  return best;
};

/** Per track its rounds' pairs (practice, qualifying) at one known difficulty. */
function pairsByTrack(s: TauSessionStat): Map<ProfileId, [SessionTau, SessionTau][]> {
  const rounds = new Map<ProfileId, Map<string, SessionTau[]>>();
  for (const x of s) {
    let byRound = rounds.get(x.track);
    if (byRound === undefined) rounds.set(x.track, (byRound = new Map()));
    const list = byRound.get(x.round);
    if (list === undefined) byRound.set(x.round, [x]);
    else list.push(x);
  }
  const out = new Map<ProfileId, [SessionTau, SessionTau][]>();
  for (const [track, byRound] of rounds) {
    const pairs: [SessionTau, SessionTau][] = [];
    for (const sessions of byRound.values()) {
      const p = chosen(sessions, 'practice');
      const q = chosen(sessions, 'qualifying');
      if (p === undefined || q === undefined || p.difficulty === null || p.difficulty !== q.difficulty) continue;
      pairs.push([p, q]);
    }
    out.set(track, pairs);
  }
  return out;
}

/**
 * One round's log-likelihood of τ_S (math §3, §3.2): its two session levels `y = μ + u + e`, `u ~ t_ν(0, τ)`, `e` the
 * level's measurement error, the round's level μ flat and integrated out, is the density of their difference
 * `d = y_p − y_q`. As a scale mixture of normals (the one convention, `mixtureNodes`): per pair of mixing nodes
 * `N(d; 0, v_p + v_q + τ² (1/λ_k + 1/λ_l))`, weighted `w_k w_l`. ν = ∞: the normal, `N(d; 0, v_p + v_q + 2τ²)`.
 */
function pairLogLik(d: number, v: number, tau: number, nu: number): number {
  const tau2 = tau * tau;
  if (!Number.isFinite(nu)) return logNormal(d, v + 2 * tau2);
  const { lambda, weight } = mixtureNodes(nu);
  const n = lambda.length;
  let max = Number.NEGATIVE_INFINITY;
  const terms = PAIR_TERMS.length === n * n ? PAIR_TERMS : (PAIR_TERMS = new Float64Array(n * n));
  for (let k = 0; k < n; k++) {
    const ik = 1 / (lambda[k] as number);
    const lk = Math.log(weight[k] as number);
    for (let l = 0; l < n; l++) {
      const t = lk + Math.log(weight[l] as number) + logNormal(d, v + tau2 * (ik + 1 / (lambda[l] as number)));
      terms[k * n + l] = t;
      if (t > max) max = t;
    }
  }
  let sum = 0;
  for (let i = 0; i < terms.length; i++) sum += Math.exp((terms[i] as number) - max);
  return max + Math.log(sum);
}
/** `pairLogLik`'s scratch terms (filled and read within one call only). */
let PAIR_TERMS = new Float64Array(0);

/** A τ's posterior as a value, learned from `sessions` (the one stored form, `tauValue`). */
const tauOf = (t: TauPosterior, ctx: EstimatorCtx, sessions: readonly SessionRef[]): ProfileValue => tauValue(t, ctx, { sessions, df: sessions.length });

function estimateTau(s: TauSessionStat, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const cache = new Map<string, number | undefined>();
  const readNumber = (profile: ProfileId, key: EntryKey): number | undefined => {
    const at = `${profile}|${key}`;
    if (cache.has(at)) return cache.get(at);
    const x = numberOf(read(profile, key));
    cache.set(at, x);
    return x;
  };
  const nu = ctx.hyper.nu;
  const profiles: { id: ProfileId; logLik: (logTau: number) => number }[] = [];
  const sessionsOf = new Map<ProfileId, SessionRef[]>();
  const named: ProfileId[] = [];
  for (const [track, pairs] of pairsByTrack(s)) {
    if (track === POPULATION) continue;
    named.push(track);
    const diffs: { d: number; v: number }[] = [];
    const refs: SessionRef[] = [];
    for (const [p, q] of pairs) {
      const a = levelOf(p, readNumber);
      const b = levelOf(q, readNumber);
      if (a === undefined || b === undefined) continue;
      diffs.push({ d: a.y - b.y, v: a.v + b.v });
      refs.push(p.ref, q.ref);
    }
    if (diffs.length === 0) continue;
    sessionsOf.set(track, refs);
    profiles.push({
      id: track,
      logLik: (lt) => {
        const tau = Math.exp(lt);
        let sum = 0;
        for (const x of diffs) sum += pairLogLik(x.d, x.v, tau, nu);
        return sum;
      },
    });
  }
  const out: ProfileValues = {};
  const declaredTau = declaredOf(TAU_S);
  const declaredBetween = declaredOf(TAU_S_BETWEEN);
  const parentRef = refOf(POPULATION, TAU_S);
  if (profiles.length === 0) {
    // no pair anywhere: the population a root on its declared defaults, every named track its parent widened by the between spread
    out[POPULATION] = { [TAU_S]: declaredValue(TAU_S), [TAU_S_BETWEEN]: declaredValue(TAU_S_BETWEEN) };
    const population = storedTau({ value: declaredTau.value, total: declaredTau.spread });
    const between = storedTau({ value: declaredBetween.value, total: declaredBetween.spread });
    for (const t of named) out[t] = { [TAU_S]: noDataTauValue(population, between, ctx, parentRef) };
    return out;
  }
  const r = profileTau(profiles, priorOf(storedTau({ value: declaredTau.value, total: declaredTau.spread })), priorOf(storedTau({ value: declaredBetween.value, total: declaredBetween.spread })));
  const all = [...sessionsOf.values()].flat();
  out[POPULATION] = { [TAU_S]: tauOf(r.population, ctx, all), [TAU_S_BETWEEN]: tauOf(r.spread, ctx, all) };
  for (const t of named) {
    const own = r.byProfile[t];
    out[t] = { [TAU_S]: own === undefined ? noDataTauValue(r.population, r.spread, ctx, parentRef) : tauOf(own, ctx, sessionsOf.get(t) ?? []) };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The declaration

// Two entries, no block: the between spread is τ_S's own spread between tracks, learned with it (R61), not a second
// value no measurement isolates; `defineEstimator` would take it for a block (see the E5 report).
const tauSession: Estimator<TauSessionStat> = {
  id: TAU_SESSION_ID,
  unit: UNIT,
  entries: [TAU_S, TAU_S_BETWEEN],
  isolatedBy:
    "the field level's spread between the push sessions (practice, qualifying) of one round, at one lobby difficulty: per round and kind the session with most laps that count (AI-driven, dry, clean, outside warm-up windows), each lap against its car's full learned prediction (R44); T, δ_diff and the round level cancel",
  reads: [FUEL_EVOLUTION_ID],
  kind: 'quick',
  version: VERSION,
  parents: {
    [TAU_S]: { track: { profile: POPULATION, key: TAU_S }, trackPopulation: null },
    [TAU_S_BETWEEN]: { trackPopulation: null },
  },
  subtracts: [BASE, CAR_OFFSET, DRIVER_OFFSET, DIFFICULTY_SLOPE, FRESH_OFFSET, ...CURVE_KEYS, LOSS_SCALE, ...WARMUP_KEYS],
  measure: (slice) => measureTau(slice),
  empty: [],
  combine,
  subtract,
  discount,
  estimate: (s, _prior, read, ctx) => estimateTau(s, read, ctx),
  fromValue: () => [],
  // kind 3: no session level (R24a, R30)
  observe: () => ({ values: {}, blocks: [] }),
};

/** The unit's estimators, in chain order (C62a): E5's `tau-session`; E8's `levels` follows. */
export const SESSION_LEVELS_ESTIMATORS: readonly Estimator<unknown>[] = [tauSession as Estimator<unknown>];


// `track-evolution`'s estimator (race model Plan 2 E4; design §8, math §2.1, §3.2, §4.3, §8.1, §8.2; R16, R36, R44,
// R45, R48, R60, R61, R63, R65, R68, R80; review F5; rulings Q1 a, Q2 b, Q3 a, Q4 a; C3, C8, C31, C62a):
// `fuel-evolution`, the block of a track's fuel effect γ (`track-evolution.fuelEffect`, kind 2, inside the evolution
// term) and its evolution (`track-evolution.evolution`, kind 1, the field's level; R36: in a race fuel and evolution both
// run with the lap number, so no measurement isolates them).
//
// The measurement: a session's dry (`dryLaps`), clean (`cleanLap`), AI-driven (the cut, R44, R60) laps outside the warm-up
// windows (`warmupWindow`) with wear and fuel known (values realism hid are skipped, C8), on a slick the association
// names. Each lap's time is taken against its car's own session mean (a within-car contrast: each car and AI driver's laps
// against their own mean, so the car, driver, difficulty, race-mode, base and field-level terms cancel; never
// `fieldReference`, which cancels evolution in its race-clock window, review F5):
//   y − tyre part = α_{car,driver} + γ · fuel + T · θ_s · progress + e,   e ~ N(0, σ_d²),
// the tyre part `statePartMs`'s (`T · freshOffset_k + lossScale_k × lossCurveAtMs(curve_k, wear %)`, R80; wear at the
// lap's middle, the mean of the four corners at (start + end) / 2, Q3 a), progress L1's (`progressLapsIndexOfCurrent`,
// R48: the field's mean completed laps at the lap's start), the fuel at the lap's start, σ_d the driver role's learned
// lap noise (Q1 a; R84: the track's `tyre-pace.fieldLapNoiseMs` × its `tyre-pace.driverLapNoiseFactor`), T the track's learned `session-levels.base` in every lap-formula term (the tyre part's
// `T · freshOffset` and the evolution column `T · progress`; read through `subtracts`, R44: from the snapshot in a run,
// from the stage before in learning; round 2 ruling, the pace chain's one rule of E7 Q3 a).
// θ_s = evolution + u_round + u_session: the one level of the evolution term, a random slope on `T · progress` (math §3).
// Qualifying teaches no γ (`teaches`): its rows enter with the fuel column dropped, γ held at its read value (Q4 a).
//
// The statistic is the within-car sufficient sums of those laps (no read value, C31): per car and AI driver the centred
// cross-products of fuel and progress (T, a read value, scales them in `observe` and `estimate`), with the lap times and with the tyre part's basis (each compound's laps'
// sum, and their sum weighted by each knot's share of the curve at the lap's wear), so the reads enter only in `observe`
// and `estimate`. Track values are unweighted (R16: `discount` is the identity).
//
// `estimate` (the linear family with its levels' τs, `linearTau`): each track's round and session τ of the evolution
// through `profileTaus` toward the track population's (R61); each track's data-only (γ, evolution) at its τs; the
// population's values (roots, each shrunk toward its declared default) and between spreads from them; each track's
// block from its data with each coefficient's deviation from the population's Student-t (ν) inside the solve (R65), its
// covariance the block's; a track without data its parent ± its between spread (R63). `observe` gives each session's
// evolution (θ_s) with γ at its read value ± its spread (its prior inside the session's solve), `estimateGroup` one
// race-length setting's data-only block (R68).
import {
  actualCompoundFromCode,
  ActualCompound,
  currentLaps,
  isPerRaceLength,
  known,
  type ActualCompound as Compound,
  type EntryDeclaration,
  type EntryKey,
  type LapRecord,
  type ParentRef,
  type ProfileId,
  type ProfileKind,
  type ProfileValue,
  type RaceLength,
  type SessionRef,
  type StintRecord,
  type ValueRef,
} from '@pitwall/domain';
import {
  type DeepReadonly,
  type Estimator,
  type EstimatorCtx,
  type FrameRange,
  type MembershipSource,
  type Observation,
  type ProfileValues,
  type ReadValue,
  type SessionSlice,
} from '@pitwall/engine/readers';
import { ALL_ENTRIES, entryOf } from '../shared/entries/index.ts';
import { linearTau, noDataTauValue, profileTaus, shrink, storedTau, tauPosterior, tauValue as sharedTauValue, type LinearGroup, type LinearStat, type Prior, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { linearMarginal, roundIndex } from '../shared/estimation/linear.ts';
import { declarationOf, rangeOf, scaleOf, secantOf, secantPoints } from '../shared/refine/secant.ts';
import { LOSS_CURVE_KNOTS_PCT, lossCurveAtMs, progressLapsIndexOfCurrent, warmupWindow, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { cleanLap, membershipSourceOf } from '../shared/slices/index.ts';
import { driverLapNoiseMs } from '../tyre-pace/lap-noise.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const UNIT = 'track-evolution';
/** D16 (run5 revision §6): bumped with D4 (the block fitted over the union of its entries' sessions). */
const VERSION = 2;
const ID = 'track-evolution.fuel-evolution';

const FUEL_EFFECT = 'track-evolution.fuelEffect';
const EVOLUTION = 'track-evolution.evolution';
const POPULATION: ProfileId = 'track:population';

/** `tyre-pace`'s estimators and the keys the tyre part and the weights read (R80, Q1 a). */
const TYRE_PACE = {
  freshOffset: 'tyre-pace.fresh-offset',
  lossCurve: 'tyre-pace.loss-curve',
  fieldLapNoise: 'tyre-pace.field-lap-noise',
  driverLapNoise: 'tyre-pace.driver-lap-noise',
  lossScale: 'tyre-pace.loss-scale',
} as const;
const FRESH_OFFSET = 'tyre-pace.freshOffset';
const LOSS_SCALE = 'tyre-pace.lossScale';
/** T: the track's learned base lap, every lap-formula term's lap scale (R44: `subtracts`; round 2 ruling). */
const BASE = 'session-levels.base';
const CURVE_KEYS: readonly EntryKey[] = LOSS_CURVE_KNOTS_PCT.map((k) => `tyre-pace.lossCurve.${k}`);
const K = CURVE_KEYS.length;

const KEYS = {
  tauRound: `${EVOLUTION}.tauRound`,
  tauSession: `${EVOLUTION}.tauSession`,
  tauRoundBetween: `${EVOLUTION}.tauRound.tauBetween`,
  tauSessionBetween: `${EVOLUTION}.tauSession.tauBetween`,
  evolutionBetween: `${EVOLUTION}.tauBetween`,
  evolutionRaceLength: `${EVOLUTION}.raceLengthBetween`,
  fuelBetween: `${FUEL_EFFECT}.tauBetween`,
  fuelRaceLength: `${FUEL_EFFECT}.raceLengthBetween`,
} as const;

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;
const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => {
  const at = ref.indexOf('|');
  return [ref.slice(0, at), ref.slice(at + 1)];
};

// ---------------------------------------------------------------------------------------------------------------------
// Values

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** An entry's declared default (`value ± spread`); every `track-evolution` entry declares one. */
const declaredOf = (key: EntryKey): { value: number; spread: number; note: string } => {
  const d = entryOf(key)?.declared;
  if (d === undefined || !('value' in d) || !d.value.known) throw new Error(`track-evolution: ${key} has no declared default`);
  return { value: d.value.value, spread: d.spread, note: d.from.note };
};

/** An entry's declared default as a value (a root with no data, C86). */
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

/** A learned value. */
const learned = (
  value: number,
  total: number,
  own: number,
  o: { ctx: EstimatorCtx; sessions: readonly SessionRef[]; sensitivities?: Record<ValueRef, number>; noData?: boolean; df?: number; block?: ProfileValue['block'] },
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
    against: '',
    gameVersion: null,
    estimatorVersion: VERSION,
    learnedAt: '',
    ...(o.noData === true && { noData: true as const }),
  },
  stale: false,
});

/** R63: a value with no data of its own: its parent `parentRef` ± its between spread (C86). */
const noDataValue = (parent: ProfileValue, parentRef: ValueRef, between: number, ctx: EstimatorCtx): ProfileValue => {
  const p = numberOf(parent) as number;
  return learned(p, Math.hypot(between, parent.total), between, { ctx, sessions: [], sensitivities: { [parentRef]: 1 }, noData: true, df: 0 });
};

/** A positive value ± spread as a log-normal prior on it (math §4.3). */
const logPrior = (v: { value: number; total: number }): TauPrior => ({ logMean: Math.log(v.value), logSd: Math.max(Math.sqrt(Math.log1p((v.total / v.value) ** 2)), 1e-3) });

/** The key a session at setting `rl` reads of `key` (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const keyAt = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

// ---------------------------------------------------------------------------------------------------------------------
// The declaration: entries and parents (entry-keys §3)

/** The estimator's entries (P0's catalogue, the generated spreads included; the per-setting copies are M7a's, R68). */
const ENTRIES: readonly EntryDeclaration[] = ALL_ENTRIES.filter((e) => e.estimator === ID && !e.key.includes('#'));

/** Entry-keys §3: a track's value toward the track population's same key; the population's values roots. */
const PARENTS: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> = Object.fromEntries(
  ENTRIES.map((e): [EntryKey, Partial<Record<ProfileKind, ParentRef>>] => [e.key, e.scope === 'population' ? { trackPopulation: null } : { track: { profile: POPULATION, key: e.key }, trackPopulation: null }]),
);

/** Whether a session of `kind` teaches `key` (its kind among the entry's `teaches`). */
const teaches = (kind: SessionSlice['kind'], key: EntryKey): boolean => {
  const e = entryOf(key);
  return e !== undefined && kind !== 'none' && e.teaches.includes(kind);
};

// ---------------------------------------------------------------------------------------------------------------------
// The statistic (C31: the laps' within-car sums, no read value)

/** One compound's laps of a car and driver: Σ x_c (fuel, progress, centred) and Σ x_c · basis_j(wear) per knot j. */
type TyreSums = { tyre: ProfileId; f1: number; p1: number; fB: number[]; pB: number[] };

/** One car and AI driver's laps (x = (fuel, progress), centred on their own mean): Σ x xᵀ, Σ x · y and per compound the tyre sums. */
type CarGroup = { car: number; driver: ProfileId; n: number; ff: number; fp: number; pp: number; fy: number; py: number; tyres: TyreSums[] };

/** One session: its ref, round, track, race-length setting, whether it teaches γ and its groups. */
type EvoSession = {
  ref: SessionRef;
  round: string;
  track: ProfileId;
  raceLength: RaceLength | 'unknown';
  /** Whether the session teaches γ (practice, race); a qualifying's rows drop the fuel column (Q4 a). */
  fuel: boolean;
  laps: number;
  groups: CarGroup[];
};

type EvoStat = readonly EvoSession[];

/** Each knot's unit curve: `lossCurveAtMs` of it at a wear % is that knot's share of the curve there (the curve is linear in its knots). */
const UNIT_CURVES: readonly LossCurveMs[] = CURVE_KEYS.map((_, j) => CURVE_KEYS.map((__, i) => (i === j ? 1 : 0)) as unknown as LossCurveMs);

const meanCorner = (c: DeepReadonly<LapRecord>['wearAtStartPct']): number | null =>
  c.fl.known && c.fr.known && c.rl.known && c.rr.known ? (c.fl.value + c.fr.value + c.rl.value + c.rr.value) / 4 : null;

/** The tyre profile the session's association names for each compound (its tyre roles, by game id). */
const tyreRoles = (slice: DeepReadonly<SessionSlice>): Map<Compound, ProfileId> => {
  const out = new Map<Compound, ProfileId>();
  for (const [code, profile] of Object.entries(slice.association.tyre as Readonly<Record<number, ProfileId | null>>)) {
    if (typeof profile !== 'string') continue;
    const c = actualCompoundFromCode(Number(code));
    if (c === ActualCompound.inter || c === ActualCompound.wet || c === ActualCompound.unknown) continue;
    out.set(c, profile);
  }
  return out;
};

const refOfSlice = (slice: DeepReadonly<SessionSlice>): SessionRef => ({ sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId }) as SessionRef;

/** Whether one of a role's frame ranges (`roleFramesOf`'s) holds `frame`. */
const covers = (ranges: readonly DeepReadonly<FrameRange>[] | undefined, frame: number): boolean => {
  for (const r of ranges ?? []) if (r.from <= frame && (r.to === undefined || frame < r.to)) return true;
  return false;
};

type Taken = { car: number; driver: ProfileId; ms: number; fuel: number; progress: number; wear: number; tyre: ProfileId };

/** One session's statistic (see the file's head); a session that teaches nothing, or has no lap to take, keeps its names only. */
function measure(slice: DeepReadonly<SessionSlice>): EvoStat {
  const head: EvoSession = {
    ref: refOfSlice(slice),
    round: slice.round,
    track: slice.association.track,
    raceLength: slice.settings.raceLength,
    fuel: teaches(slice.kind, FUEL_EFFECT),
    laps: 0,
    groups: [],
  };
  if (!teaches(slice.kind, EVOLUTION)) return [head];
  const projection = slice.projection;
  const current = currentLaps(projection.laps as readonly LapRecord[]);
  if (current.length === 0) return [head];
  const progressAt = progressLapsIndexOfCurrent(current);
  const tyres = tyreRoles(slice);
  // `dryLaps` reads the laps only for cars on an inter or a wet: with none in the session the weather alone decides, so
  // it gets a source of no laps (copying the projection would read every list of it, C41)
  const anyWet = current.some((l) => l.actualCompound === ActualCompound.inter || l.actualCompound === ActualCompound.wet);
  const source = anyWet ? membershipSourceOf(slice) : ({ history: { laps: [] } } as unknown as MembershipSource);
  // each car's AI-driven frames: the slice's role frames, the engine's one role reader over the car-driver spans (closed
  // and open, `roleFramesOf`, C20, C26, C39)
  const aiFrames = new Map(slice.roleFrames.map((r) => [r.car as number, r.ai]));
  const aiDriver = slice.association.aiDriver;
  // each car's stints, once per pass: `warmupWindow` reads only the lap's own car's
  const stintsOf = new Map<number, DeepReadonly<StintRecord>[]>();
  for (const s of projection.stints) {
    const own = stintsOf.get(s.carId);
    if (own === undefined) stintsOf.set(s.carId, [s]);
    else own.push(s);
  }
  // dry laps only (slick values, L1): one `dryLaps` pass over the session's current laps
  const dry = dryLaps(current, projection.weather, source);
  const taken: Taken[] = [];
  for (let i = 0; i < current.length; i++) {
    if (dry[i] !== true) continue;
    const l = current[i] as DeepReadonly<LapRecord>;
    if (!(l.lapTimeMs > 0) || !l.fuelAtStartKg.known) continue;
    const tyre = tyres.get(l.actualCompound);
    if (tyre === undefined) continue;
    // AI-driven laps only (the cut, R44, R60): a person's laps never move a shared value
    if (!covers(aiFrames.get(l.carId), l.frame)) continue;
    const driver = aiDriver[l.carId] ?? null;
    if (driver === null) continue;
    const start = meanCorner(l.wearAtStartPct);
    const end = meanCorner(l.wearAtEndPct);
    if (start === null || end === null) continue;
    if (!cleanLap(l) || warmupWindow(l, stintsOf.get(l.carId) ?? [])) continue;
    taken.push({ car: l.carId, driver, ms: l.lapTimeMs, fuel: l.fuelAtStartKg.value, progress: progressAt(l.completedAt - l.lapTimeMs), wear: (start + end) / 2, tyre });
  }
  if (taken.length === 0) return [head];
  // per car and AI driver: centre fuel and progress on their own mean (the contrast), then the sums
  const byGroup = new Map<string, Taken[]>();
  for (const t of taken) {
    const k = `${t.car}|${t.driver}`;
    const g = byGroup.get(k);
    if (g === undefined) byGroup.set(k, [t]);
    else g.push(t);
  }
  const groups: CarGroup[] = [];
  // each knot's share of the curve at a wear %, once per wear value of this pass (no memo across passes: C31)
  const basisCache = new Map<number, number[]>();
  for (const laps of byGroup.values()) {
    const n = laps.length;
    let mf = 0;
    let mp = 0;
    for (const t of laps) {
      mf += t.fuel;
      mp += t.progress;
    }
    mf /= n;
    mp /= n;
    const g: CarGroup = { car: (laps[0] as Taken).car, driver: (laps[0] as Taken).driver, n, ff: 0, fp: 0, pp: 0, fy: 0, py: 0, tyres: [] };
    const byTyre = new Map<ProfileId, TyreSums>();
    for (const t of laps) {
      const f = t.fuel - mf;
      const p = t.progress - mp;
      g.ff += f * f;
      g.fp += f * p;
      g.pp += p * p;
      g.fy += f * t.ms;
      g.py += p * t.ms;
      let s = byTyre.get(t.tyre);
      if (s === undefined) {
        s = { tyre: t.tyre, f1: 0, p1: 0, fB: new Array<number>(K).fill(0), pB: new Array<number>(K).fill(0) };
        byTyre.set(t.tyre, s);
      }
      s.f1 += f;
      s.p1 += p;
      let basis = basisCache.get(t.wear);
      if (basis === undefined) {
        basis = UNIT_CURVES.map((c) => lossCurveAtMs(c, t.wear));
        basisCache.set(t.wear, basis);
      }
      for (let j = 0; j < K; j++) {
        const b = basis[j] as number;
        if (b === 0) continue;
        (s.fB as number[])[j] = (s.fB[j] as number) + f * b;
        (s.pB as number[])[j] = (s.pB[j] as number) + p * b;
      }
    }
    g.tyres = [...byTyre.values()].sort((a, b) => (a.tyre < b.tyre ? -1 : a.tyre > b.tyre ? 1 : 0));
    groups.push(g);
  }
  groups.sort((a, b) => a.car - b.car || (a.driver < b.driver ? -1 : a.driver > b.driver ? 1 : 0));
  return [{ ...head, laps: taken.length, groups }];
}

/** Concatenation; `subtract` removes the last sessions combined; track values are unweighted (R16): `discount` the identity. */
const family = {
  empty: [] as EvoStat,
  combine: (a: EvoStat, b: EvoStat): EvoStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a: EvoStat, b: EvoStat): EvoStat => {
    if (b.length === 0) return a;
    if (b.length > a.length) throw new Error('track-evolution: subtracting more sessions than the statistic holds');
    a.slice(a.length - b.length).forEach((s, i) => {
      if (JSON.stringify(s) !== JSON.stringify(b[i])) throw new Error('track-evolution: subtracting a session that is not the last ones combined');
    });
    return a.slice(0, a.length - b.length);
  },
  discount: (s: EvoStat): EvoStat => s,
};

// ---------------------------------------------------------------------------------------------------------------------
// The reads: each group's weight and its tyre part's sums

/** One read value a session's rows rest on: its ref, number and spread. */
type Used = { ref: ValueRef; key: EntryKey; value: number; total: number; own: number };

/** A read that records every known value it gives (the values the rows rest on, for their sensitivities). */
const logging = (read: ReadValue, used: Map<ValueRef, Used>): ReadValue => (profile, key) => {
  const v = read(profile, key);
  const x = numberOf(v);
  if (v !== undefined && x !== undefined) used.set(refOf(profile, key), { ref: refOf(profile, key), key, value: x, total: v.total, own: v.own });
  return v;
};

/** One group as the reads make it: its weight 1/σ², its driver's noise σ, its centred sums and Σ x · (y − tyre part). */
/** `noise`: ∂σ / ∂ each value σ reads (R84: the field's and the driver's factor). */
type Row = { w: number; sigma: number; noise: Readonly<Record<ValueRef, number>>; driver: ProfileId; ff: number; fp: number; pp: number; rf: number; rp: number; n: number };

/**
 * The tyre part's sums of a group (2-vector Σ x_c · tyre part, x = (fuel, progress)): `T · freshOffset_k · Σ x_c +
 * lossScale_k · Σ_j knot_kj · Σ x_c basis_j(wear)` over its compounds (R80); null where a value it needs is missing.
 */
const tyrePart = (g: CarGroup, s: EvoSession, tMs: number, read: ReadValue): [number, number] | null => {
  let f = 0;
  let p = 0;
  for (const t of g.tyres) {
    const fresh = numberOf(read(t.tyre, FRESH_OFFSET));
    const scale = numberOf(read(t.tyre, keyAt(LOSS_SCALE, s.raceLength)));
    if (fresh === undefined || scale === undefined) return null;
    f += tMs * fresh * t.f1;
    p += tMs * fresh * t.p1;
    for (let j = 0; j < K; j++) {
      const fb = t.fB[j] as number;
      const pb = t.pB[j] as number;
      if (fb === 0 && pb === 0) continue;
      const knot = numberOf(read(t.tyre, CURVE_KEYS[j] as EntryKey));
      if (knot === undefined) return null;
      f += scale * knot * fb;
      p += scale * knot * pb;
    }
  }
  return [f, p];
};

/** T of `s`: its track's learned base lap (ms), or undefined. */
const tOf = (s: EvoSession, read: ReadValue): number | undefined => {
  const t = numberOf(read(s.track, BASE));
  return t !== undefined && t > 0 ? t : undefined;
};

/** One group's row (x = (fuel, T · progress)) at `tMs`, or null where its noise or tyre values are missing. */
const rowOf = (g: CarGroup, s: EvoSession, tMs: number, read: ReadValue): Row | null => {
  const noise = driverLapNoiseMs(read, s.track, g.driver);
  const sigma = noise?.value;
  if (noise === undefined || sigma === undefined || !(sigma > 0)) return null;
  const tp = tyrePart(g, s, tMs, read);
  if (tp === null) return null;
  return { w: 1 / (sigma * sigma), sigma, noise: noise.sensitivities, driver: g.driver, ff: g.ff, fp: tMs * g.fp, pp: tMs * tMs * g.pp, rf: g.fy - tp[0], rp: tMs * (g.py - tp[1]), n: g.n };
};

/** Each group of `s` with its weight and its residual sums; a group whose noise or tyre values are missing is skipped; none without T. */
const rowsOf = (s: EvoSession, read: ReadValue): Row[] => {
  const tMs = tOf(s, read);
  if (tMs === undefined) return [];
  const rows: Row[] = [];
  for (const g of s.groups) {
    const r = rowOf(g, s, tMs, read);
    if (r !== null) rows.push(r);
  }
  return rows;
};

/** γ as a session at `s`'s setting reads it (R68), or undefined. */
const gammaRead = (s: EvoSession, read: ReadValue): { value: number; total: number; ref: ValueRef } | undefined => {
  const key = keyAt(FUEL_EFFECT, s.raceLength);
  const v = read(s.track, key);
  const x = numberOf(v);
  return v === undefined || x === undefined ? undefined : { value: x, total: v.total, ref: refOf(s.track, key) };
};

/**
 * One session's linear group for the track's fit (math §8.2): x = (fuel, T · progress) (`p` 2) or (T · progress) (`p` 1,
 * a fit without γ), the level's covariate z = T · progress, so `xtw1 = XᵀWz`, `ytw1 = yᵀWz`, `sw = zᵀWz` (its session
 * and round levels a random slope on the evolution). A qualifying's rows drop the fuel column, γ held at its read value
 * (Q4 a). `ytwy` 0: the fit never reads it (a constant of the levels' marginal).
 */
const groupOf = (s: EvoSession, read: ReadValue, p: 1 | 2): LinearGroup | null => {
  const rows = rowsOf(s, read);
  if (rows.length === 0) return null;
  let ff = 0;
  let fp = 0;
  let pp = 0;
  let rf = 0;
  let rp = 0;
  let n = 0;
  const g0 = s.fuel && p === 2 ? 0 : (gammaRead(s, read)?.value ?? 0);
  for (const r of rows) {
    ff += r.w * r.ff;
    fp += r.w * r.fp;
    pp += r.w * r.pp;
    rf += r.w * r.rf;
    rp += r.w * (r.rp - g0 * r.fp);
    n += r.n;
  }
  if (!(pp > 0)) return null;
  if (p === 1 || !s.fuel) {
    // the fuel column dropped: a qualifying (Q4 a), or a fit without γ
    const xtwx = p === 1 ? [[pp]] : [[0, 0], [0, pp]];
    const xtwy = p === 1 ? [rp] : [0, rp];
    const xtw1 = p === 1 ? [pp] : [0, pp];
    return { round: s.round, n, xtwx, xtwy, ytwy: 0, xtw1, ytw1: rp, sw: pp };
  }
  return { round: s.round, n, xtwx: [[ff, fp], [fp, pp]], xtwy: [rf, rp], ytwy: 0, xtw1: [fp, pp], ytw1: rp, sw: pp };
};

/** A track's sessions with their groups (p = 2 when any session teaches γ, else 1). */
type TrackData = { stat: LinearStat; p: 1 | 2; sessions: SessionRef[] };

const trackData = (sessions: readonly EvoSession[], read: ReadValue): TrackData | null => {
  const p: 1 | 2 = sessions.some((s) => s.fuel && s.groups.some((g) => g.ff > 0)) ? 2 : 1;
  const groups: LinearGroup[] = [];
  const refs: SessionRef[] = [];
  for (const s of sessions) {
    const g = groupOf(s, read, p);
    if (g === null) continue;
    groups.push(g);
    refs.push(s.ref);
  }
  if (groups.length === 0) return null;
  // γ needs a session that teaches it with weight (else the fit has no γ)
  if (p === 2 && !groups.some((g) => ((g.xtwx[0] as number[])[0] as number) > 0)) return reduced(groups, refs);
  return { stat: { p, groups }, p, sessions: refs };
};

/** The groups with the fuel column dropped (a fit without γ). */
const reduced = (groups: readonly LinearGroup[], refs: SessionRef[]): TrackData => ({
  stat: { p: 1, groups: groups.map((g) => ({ round: g.round, n: g.n, xtwx: [[g.sw]], xtwy: [g.ytw1], ytwy: 0, xtw1: [g.sw], ytw1: g.ytw1, sw: g.sw })) },
  p: 1,
  sessions: refs,
});

// ---------------------------------------------------------------------------------------------------------------------
// The fit

/** The log marginal likelihood of the levels' τs (normal levels, the coefficients flat and integrated out; up to a constant). */
const remlLogLik = (d: TrackData): ((lr: number, ls: number) => number) => {
  const { roundOf, count } = roundIndex(d.stat);
  const sv = new Float64Array(d.stat.groups.length);
  const rv = new Float64Array(count);
  return (lr, ls) => {
    sv.fill(Math.exp(2 * ls));
    rv.fill(Math.exp(2 * lr));
    const m = linearMarginal(d.stat, d.p, 1, sv, rv, roundOf, count);
    if (d.p === 1) {
      const a = (m.a[0] as number[])[0] as number;
      const b = m.b[0] as number;
      return -0.5 * (m.logDet + Math.log(a) + m.c - (b * b) / a);
    }
    const [a00, a01] = m.a[0] as [number, number];
    const a11 = (m.a[1] as number[])[1] as number;
    const det = a00 * a11 - a01 * a01;
    const [b0, b1] = m.b as [number, number];
    const quad = (a11 * b0 * b0 - 2 * a01 * b0 * b1 + a00 * b1 * b1) / det;
    return -0.5 * (m.logDet + Math.log(det) + m.c - quad);
  };
};

const FLAT: Prior = { mean: 0, sd: Number.POSITIVE_INFINITY };

/** The fit at fixed τs with `priors` (Student-t levels and coefficient deviations, ν; linearTau): (γ, evolution) or (evolution). */
const fit = (d: TrackData, priors: readonly Prior[], tau: { round: number; session: number }, nu: number) => linearTau(d.stat, priors, { session: tau.session, round: tau.round }, 1, nu);

/** A coefficient's index in a fit: γ only with p = 2. */
const at = (d: TrackData, key: typeof FUEL_EFFECT | typeof EVOLUTION): number | null => (key === EVOLUTION ? d.p - 1 : d.p === 2 ? 0 : null);

/**
 * The population's value of `key` and its between spread (math §4.3): the between spread from the tracks' data-only
 * values (its prior the population's, read through `prior`, else declared), the population's value from them (shrunk
 * toward its declared default, a root); both declared without data.
 */
const pool = (key: EntryKey, between: EntryKey, groups: readonly { y: number; v: number; sessions: readonly SessionRef[] }[], prior: ReadValue, ctx: EstimatorCtx): { value: ProfileValue; between: ProfileValue } => {
  if (groups.length === 0) return { value: declaredValue(key), between: declaredValue(between) };
  const post = tauPosterior(groups, logPrior(readOr(prior, POPULATION, between)), 401, ctx.hyper.nu);
  const tb = post.median;
  let sw = 0;
  let swy = 0;
  for (const g of groups) {
    const w = 1 / (g.v + tb * tb);
    sw += w;
    swy += w * g.y;
  }
  const root = declaredOf(key);
  const r = shrink(swy / sw, 1 / Math.sqrt(sw), root.value, root.spread);
  const sessions = groups.flatMap((g) => g.sessions);
  return { value: learned(r.value, r.spread, r.spread, { ctx, sessions }), between: sharedTauValue(post, ctx, { sessions: sessions }) };
};

/** A read with `ref`'s value moved by `by`. */
const moved = (read: ReadValue, ref: ValueRef, by: number): ReadValue => {
  const [profile, key] = splitRef(ref);
  return (p, k) => {
    const v = read(p, k);
    if (p !== profile || k !== key || v === undefined || !v.value.known) return v;
    return { ...v, value: known(v.value.value + by, 0) };
  };
};

function estimate(s: EvoStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const nu = ctx.hyper.nu;
  const out: ProfileValues = {};
  const named = [...new Set(s.map((x) => x.track).filter((t) => t !== POPULATION))].sort();
  const sessionsOf = (track: ProfileId): EvoSession[] => s.filter((x) => x.track === track);

  // each track's data at the reads, the reads it rests on logged
  const data = new Map<ProfileId, { d: TrackData; used: Map<ValueRef, Used> }>();
  for (const t of named) {
    const used = new Map<ValueRef, Used>();
    const d = trackData(sessionsOf(t), logging(read, used));
    if (d !== null) data.set(t, { d, used });
  }
  const withData = [...data.keys()].sort();

  // 1. each track's round and session τ of the evolution, toward the population's (R61)
  const popValues: Record<EntryKey, ProfileValue> = {};
  let taus: ReturnType<typeof profileTaus> | null = null;
  if (withData.length === 0) {
    for (const key of [KEYS.tauRound, KEYS.tauSession, KEYS.tauRoundBetween, KEYS.tauSessionBetween]) popValues[key] = declaredValue(key);
  } else {
    taus = profileTaus(
      withData.map((id) => ({ id, logLik: remlLogLik((data.get(id) as { d: TrackData }).d) })),
      { round: logPrior(readOr(prior, POPULATION, KEYS.tauRound)), session: logPrior(readOr(prior, POPULATION, KEYS.tauSession)) },
      logPrior(readOr(prior, POPULATION, KEYS.tauRoundBetween)),
    );
    const sessions = withData.flatMap((id) => (data.get(id) as { d: TrackData }).d.sessions);
    popValues[KEYS.tauRound] = sharedTauValue(taus.population.round, ctx, { sessions: sessions });
    popValues[KEYS.tauSession] = sharedTauValue(taus.population.session, ctx, { sessions: sessions });
    popValues[KEYS.tauRoundBetween] = sharedTauValue(taus.spread, ctx, { sessions: sessions });
    popValues[KEYS.tauSessionBetween] = sharedTauValue(taus.spread, ctx, { sessions: sessions });
  }
  const tauOf = (id: ProfileId): { round: number; session: number } => {
    const t = taus?.byProfile[id] ?? taus?.population;
    return t === undefined ? { round: 0, session: 0 } : { round: t.round.median, session: t.session.median };
  };

  // 2. each track's data-only values at its τs (flat priors), then the population's values and between spreads
  const ownOf = new Map<ProfileId, { beta: number[]; cov: number[][] }>();
  for (const id of withData) {
    const { d } = data.get(id) as { d: TrackData };
    const f = fit(d, d.p === 2 ? [FLAT, FLAT] : [FLAT], tauOf(id), nu);
    ownOf.set(id, { beta: f.beta, cov: f.cov });
  }
  const groupsOf = (key: typeof FUEL_EFFECT | typeof EVOLUTION) =>
    withData.flatMap((id) => {
      const { d } = data.get(id) as { d: TrackData };
      const i = at(d, key);
      const o = ownOf.get(id) as { beta: number[]; cov: number[][] };
      return i === null ? [] : [{ y: o.beta[i] as number, v: (o.cov[i] as number[])[i] as number, sessions: d.sessions }];
    });
  const gammaPool = pool(FUEL_EFFECT, KEYS.fuelBetween, groupsOf(FUEL_EFFECT), prior, ctx);
  const evoPool = pool(EVOLUTION, KEYS.evolutionBetween, groupsOf(EVOLUTION), prior, ctx);
  popValues[FUEL_EFFECT] = gammaPool.value;
  popValues[KEYS.fuelBetween] = gammaPool.between;
  popValues[EVOLUTION] = evoPool.value;
  popValues[KEYS.evolutionBetween] = evoPool.between;
  // the settings' spreads about the pooled values: roots on the population, learned by M7a's setting pool (R68), never by the pooled estimate
  popValues[KEYS.fuelRaceLength] = declaredValue(KEYS.fuelRaceLength);
  popValues[KEYS.evolutionRaceLength] = declaredValue(KEYS.evolutionRaceLength);
  out[POPULATION] = { ...out[POPULATION], ...popValues };

  // 3. each track: its block pulled toward the population's (Student-t inside the solve, R65); without data its parent (R63)
  const parent = {
    [FUEL_EFFECT]: { value: gammaPool.value, ref: refOf(POPULATION, FUEL_EFFECT), between: numberOf(gammaPool.between) as number },
    [EVOLUTION]: { value: evoPool.value, ref: refOf(POPULATION, EVOLUTION), between: numberOf(evoPool.between) as number },
  } as const;
  // R61, C86: a no-data track's τ = the population's, widened by the spread of log τ between tracks (TAUFIX's one owner)
  const stored = (key: EntryKey): TauPosterior => { const v = popValues[key] as ProfileValue; return storedTau({ value: numberOf(v) as number, total: v.total }); };
  const noDataTaus = (): Record<EntryKey, ProfileValue> => ({
    [KEYS.tauRound]: noDataTauValue(stored(KEYS.tauRound), stored(KEYS.tauRoundBetween), ctx, refOf(POPULATION, KEYS.tauRound)),
    [KEYS.tauSession]: noDataTauValue(stored(KEYS.tauSession), stored(KEYS.tauSessionBetween), ctx, refOf(POPULATION, KEYS.tauSession)),
  });
  const noData = (key: typeof FUEL_EFFECT | typeof EVOLUTION): ProfileValue => noDataValue(parent[key].value, parent[key].ref, parent[key].between, ctx);
  for (const id of named) {
    const got = data.get(id);
    if (got === undefined) {
      out[id] = { ...out[id], [FUEL_EFFECT]: noData(FUEL_EFFECT), [EVOLUTION]: noData(EVOLUTION), ...noDataTaus() };
      continue;
    }
    const { d, used } = got;
    const tau = tauOf(id);
    const keys = (d.p === 2 ? [FUEL_EFFECT, EVOLUTION] : [EVOLUTION]) as (typeof FUEL_EFFECT | typeof EVOLUTION)[];
    const priorsAt = (shift: { key: string; by: number } | null): Prior[] =>
      keys.map((k) => ({ mean: (numberOf(parent[k].value) as number) + (shift?.key === k ? shift.by : 0), sd: parent[k].between }));
    const base = fit(d, priorsAt(null), tau, nu);
    // sensitivities (math §8.1 secants over each read's own spread, within its declared range): to each parent, and to
    // every read value the rows rest on; `betaAt(by)` the block with the read moved by `by` (null: no such block there)
    const sens: Record<ValueRef, number>[] = keys.map(() => ({}));
    const varOf = keys.map(() => 0);
    // each value's secant on its scale (R96; the fuel effect a positive quantity's, on the log), through the one helper
    const scales = keys.map((k, i) => scaleOf(declarationOf(k), base.beta[i] as number));
    const addSens = (ref: ValueRef, key: EntryKey, x: number, own: number, total: number, betaAt: (by: number) => readonly number[] | null): void => {
      const [from, to] = secantPoints(x, own, rangeOf(key));
      const at = (by: number): readonly number[] | null => (by === 0 ? base.beta : betaAt(by));
      const lo = at(from);
      const hi = at(to);
      if (lo === null || hi === null) return;
      keys.forEach((_, i) => {
        const s0 = secantOf((by) => ((by === from ? lo : by === to ? hi : base.beta)[i] as number), x, own, key, base.beta[i] as number, scales[i]);
        if (s0 === 0 || !Number.isFinite(s0)) return;
        (sens[i] as Record<ValueRef, number>)[ref] = s0;
        varOf[i] = (varOf[i] as number) + (s0 * total) ** 2;
      });
    };
    for (const k of keys) {
      const pv = parent[k].value;
      addSens(parent[k].ref, k, numberOf(pv) as number, pv.own, pv.total, (by) => fit(d, priorsAt({ key: k, by }), tau, nu).beta);
    }
    const sessions = sessionsOf(id);
    for (const u of [...used.values()].sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))) {
      addSens(u.ref, u.key, u.value, u.own, u.total, (by) => {
        const at = trackData(sessions, moved(read, u.ref, by));
        return at === null || at.p !== d.p ? null : fit(at, priorsAt(null), tau, nu).beta;
      });
    }
    const blockId = `${ID}:${id}`;
    const covariance = (i: number): Record<ValueRef, number> => Object.fromEntries(keys.map((k, j) => [refOf(id, k), (base.cov[i] as number[])[j] as number]));
    const df = Math.max(0, d.sessions.length - 1);
    const values: Record<EntryKey, ProfileValue> = {};
    keys.forEach((k, i) => {
      const own = Math.sqrt((base.cov[i] as number[])[i] as number);
      values[k] = learned(base.beta[i] as number, Math.sqrt(own * own + (varOf[i] as number)), own, {
        ctx,
        sessions: d.sessions,
        sensitivities: sens[i] as Record<ValueRef, number>,
        df,
        ...(d.p === 2 && { block: { id: blockId, covariance: covariance(i) } }),
      });
    });
    if (d.p === 1) values[FUEL_EFFECT] = noData(FUEL_EFFECT);
    const t = taus?.byProfile[id] ?? taus?.population;
    out[id] = {
      ...out[id],
      ...values,
      ...(t === undefined ? noDataTaus() : { [KEYS.tauRound]: sharedTauValue(t.round, ctx, { sessions: d.sessions }), [KEYS.tauSession]: sharedTauValue(t.session, ctx, { sessions: d.sessions }) }),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// observe: one session's evolution θ_s (contract change 5, math §8.1)

/**
 * The session's own evolution, θ_s = evolution + u_round + u_session: its rows' weighted least squares with γ at its read
 * value ± its spread (its prior in the session's solve: in a race fuel and progress run together, so the session's
 * evolution carries γ's uncertainty), a qualifying's with the fuel column dropped and γ held (Q4 a). Its sensitivities:
 * to γ's value, to every tyre value the tyre part reads (`T · freshOffset`, `lossScale`, each knot) and to each driver's
 * lap noise (the weights), each exact.
 */
function observeSession(s: EvoSession, read: ReadValue, withSensitivities = true): Extract<Observation, { kind: 'normal' }> | null {
  const tMs = tOf(s, read);
  if (tMs === undefined) return null;
  const rows: (Row & { g: CarGroup })[] = [];
  for (const g of s.groups) {
    const r = rowOf(g, s, tMs, read);
    if (r !== null) rows.push({ ...r, g });
  }
  if (rows.length === 0) return null;
  const gamma = gammaRead(s, read);
  // γ in the solve: its prior precision π (a race or practice), or held exactly (a qualifying, or a γ known without spread)
  const held = !s.fuel || (gamma !== undefined && !(gamma.total > 0));
  const pi = held || gamma === undefined ? 0 : 1 / (gamma.total * gamma.total);
  const g0 = gamma?.value ?? 0;
  let m00 = pi;
  let m01 = 0;
  let m11 = 0;
  let b0 = pi * g0;
  let b1 = 0;
  let laps = 0;
  for (const r of rows) {
    m00 += r.w * r.ff;
    m01 += r.w * r.fp;
    m11 += r.w * r.pp;
    b0 += r.w * r.rf;
    b1 += r.w * (held ? r.rp - g0 * r.fp : r.rp);
    laps += r.n;
  }
  // the solve: (θ) alone when γ is held, else (γ, θ); the inverse's row of θ maps a change of the right side to θ's
  let theta: number;
  let variance: number;
  let row: [number, number];
  if (held) {
    if (!(m11 > 0)) return null;
    theta = b1 / m11;
    variance = 1 / m11;
    row = [0, 1 / m11];
  } else {
    const det = m00 * m11 - m01 * m01;
    if (!(det > 0) || !(m11 > 0)) return null;
    const i01 = -m01 / det;
    const i11 = m00 / det;
    theta = i01 * b0 + i11 * b1;
    variance = i11;
    row = [i01, i11];
  }
  const df = Math.max(1, laps - rows.length - (held ? 1 : 2));
  if (!withSensitivities) return { kind: 'normal', value: theta, variance, df, sensitivities: {} };
  const gHat = held ? g0 : ((m11 * b0 - m01 * b1) / (m00 * m11 - m01 * m01));
  const sensitivities: Record<ValueRef, number> = {};
  const add = (ref: ValueRef, x: number): void => {
    if (x === 0 || !Number.isFinite(x)) return;
    sensitivities[ref] = (sensitivities[ref] ?? 0) + x;
  };
  // γ's value: held, through the P row (−g0 · Σ w fp); else its prior's mean (π g0 on γ's row)
  if (gamma !== undefined) {
    if (held) add(gamma.ref, (-rows.reduce((a, r) => a + r.w * r.fp, 0)) * row[1]);
    else add(gamma.ref, pi * row[0]);
  }
  // the tyre values: Σ x · (y − tyre part) moves by −w · ∂ tyre part
  for (const r of rows) {
    for (const t of r.g.tyres) {
      const scaleKey = keyAt(LOSS_SCALE, s.raceLength);
      const scale = numberOf(read(t.tyre, scaleKey)) as number;
      const fresh = (d0: number, d1: number): number => -r.w * (row[0] * (held ? 0 : d0) + row[1] * d1);
      add(refOf(t.tyre, FRESH_OFFSET), fresh(tMs * t.f1, tMs * tMs * t.p1));
      let cf = 0;
      let cp = 0;
      for (let j = 0; j < K; j++) {
        const fb = t.fB[j] as number;
        const pb = t.pB[j] as number;
        if (fb === 0 && pb === 0) continue;
        const knot = numberOf(read(t.tyre, CURVE_KEYS[j] as EntryKey)) as number;
        cf += knot * fb;
        cp += knot * pb;
        add(refOf(t.tyre, CURVE_KEYS[j] as EntryKey), fresh(scale * fb, tMs * scale * pb));
      }
      add(refOf(t.tyre, scaleKey), fresh(cf, tMs * cp));
    }
  }
  // each driver's lap noise: w = σ⁻², ∂w/∂σ = −2w/σ; ∂β = M⁻¹ (∂b − ∂M β)
  const byDriver = new Map<ProfileId, { dw: number; noise: Readonly<Record<ValueRef, number>>; ff: number; fp: number; pp: number; rf: number; rp: number }>();
  for (const r of rows) {
    const dw = (-2 * r.w) / r.sigma;
    const x = byDriver.get(r.driver) ?? { dw, noise: r.noise, ff: 0, fp: 0, pp: 0, rf: 0, rp: 0 };
    x.ff += r.ff;
    x.fp += r.fp;
    x.pp += r.pp;
    x.rf += r.rf;
    x.rp += held ? r.rp - g0 * r.fp : r.rp;
    byDriver.set(r.driver, x);
  }
  for (const x of byDriver.values()) {
    const d0 = held ? 0 : x.dw * (x.rf - x.ff * gHat - x.fp * theta);
    const d1 = x.dw * (x.rp - (held ? 0 : x.fp * gHat) - x.pp * theta);
    // σ = field × factor (R84): through each value it reads; the field's adds up over the drivers
    for (const [ref, k] of Object.entries(x.noise) as [ValueRef, number][]) add(ref, (row[0] * d0 + row[1] * d1) * k);
  }
  // T (the base lap, R44 `subtracts`): it scales both columns and the tyre part's fresh offsets; a §8.1 secant over T's
  // own spread, within its declared range
  const baseRef = refOf(s.track, BASE);
  const [from, to] = secantPoints(tMs, (read(s.track, BASE) as DeepReadonly<ProfileValue>).own, rangeOf(BASE));
  const thetaAt = (by: number): number | null => (by === 0 ? theta : (observeSession(s, moved(read, baseRef, by), false)?.value ?? null));
  const lo = thetaAt(from);
  const hi = thetaAt(to);
  if (lo !== null && hi !== null) add(baseRef, (hi - lo) / (to - from));
  return { kind: 'normal', value: theta, variance, df, sensitivities };
}

function observe(s: EvoStat, read: ReadValue): { values: Record<ValueRef, Observation>; blocks: [] } {
  const values: Record<ValueRef, Observation> = {};
  for (const session of s) {
    if (session.track === POPULATION) continue;
    const o = observeSession(session, read);
    if (o !== null) values[refOf(session.track, EVOLUTION)] = o;
  }
  return { values, blocks: [] };
}

// ---------------------------------------------------------------------------------------------------------------------
// estimateGroup: one race-length setting's data-only block (R68)

/** A τ of `track`: its own read value, else the population's, else declared. */
const tauRead = (read: ReadValue, track: ProfileId, key: EntryKey): number => {
  const own = numberOf(read(track, key));
  return own ?? readOr(read, POPULATION, key).value;
};

function estimateGroup(s: EvoStat, read: ReadValue, taus: Record<ValueRef, { round: number; session: number }>, ctx: EstimatorCtx) {
  const values: Record<ValueRef, { value: number; se: number }> = {};
  const blocks: { refs: ValueRef[]; value: number[]; cov: number[][] }[] = [];
  const tracks = [...new Set(s.map((x) => x.track).filter((t) => t !== POPULATION))].sort();
  for (const t of tracks) {
    const d = trackData(
      s.filter((x) => x.track === t),
      read,
    );
    if (d === null) continue;
    const evoRef = refOf(t, EVOLUTION);
    const tau = taus[evoRef] ?? { round: tauRead(read, t, KEYS.tauRound), session: tauRead(read, t, KEYS.tauSession) };
    const f = fit(d, d.p === 2 ? [FLAT, FLAT] : [FLAT], tau, ctx.hyper.nu);
    if (d.p === 2) blocks.push({ refs: [refOf(t, FUEL_EFFECT), evoRef], value: [...f.beta], cov: f.cov.map((r) => [...r]) });
    else values[evoRef] = { value: f.beta[0] as number, se: Math.sqrt((f.cov[0] as number[])[0] as number) };
  }
  return { values, blocks, rates: {} };
}

// ---------------------------------------------------------------------------------------------------------------------
// The estimator

function fuelEvolutionEstimator(): Estimator<EvoStat> {
  return {
    id: ID,
    unit: UNIT,
    entries: ENTRIES.map((e) => e.key),
    blockBecause: 'in a race fuel and evolution both run with the lap number (R36): no measurement isolates them; practice programmes at different fuel loads separate them by themselves',
    isolatedBy:
      "a session's dry clean AI-driven laps outside warm-up windows, wear and fuel known, as within-car contrasts (each car and AI driver's laps against their own session mean, so car and driver offsets cancel; never fieldReference, review F5): the lap time less statePartMs's tyre part (T · freshOffset + lossScale × lossCurveAtMs at the lap's middle wear, R80) against the fuel at the lap's start and T · session progress (R48), each lap weighted by its driver's learned lap noise; T the track's learned session-levels.base (subtracts, R44); a qualifying's fuel column dropped, γ held (Q4 a)",
    reads: [TYRE_PACE.freshOffset, TYRE_PACE.lossCurve, TYRE_PACE.fieldLapNoise, TYRE_PACE.driverLapNoise, TYRE_PACE.lossScale],
    levelReads: [],
    subtracts: [BASE],
    kind: 'quick',
    version: VERSION,
    parents: PARENTS,
    measure: (slice) => measure(slice),
    ...family,
    estimate: (s, prior, read, ctx) => estimate(s, prior, read, ctx),
    fromValue: () => family.empty,
    observe: (s, read) => observe(s, read),
    estimateGroup: (s, read, taus, ctx) => estimateGroup(s, read, taus, ctx),
  };
}

/** The unit's estimators (C62a): the one block of the row. */
export const TRACK_EVOLUTION_ESTIMATORS: readonly Estimator<unknown>[] = [fuelEvolutionEstimator() as Estimator<unknown>];

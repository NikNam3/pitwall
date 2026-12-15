// `tyre-pace`'s estimators (race model Plan 2 E3; design §8, math §3.2 "Wear within a stint", §7.1, §7.5; R16, R23, R31,
// R44, R57, R60–R63, R65, R68, R80; the user's Q9 A, Q10 B; rulings Q1 B, Q4 A, Q5 A, Q6 A, Q7 A, round 2 Q1 c, Q2 a,
// Q3 a; C3, C8, C31, C62a):
// - `fresh-offset` → `tyre-pace.freshOffset` and `.freshOffset.spread` (kind 3): the game's `lapDeltaTime` between new
//   sets, ÷ T (the read `session-levels.base` of the session's track, through `subtracts`: the fresh offset enters the
//   lap formula as T · freshOffset, ruling E11 Q2 b; a session without a T teaches nothing, C3); per session a compound's statement against
//   the session's others, chained across sessions by one linear solve with C3 = 0 (Q7 A), each compound's statements
//   scattering between sessions by its learned spread (Q9 A); no lap rule applies (R23);
// - `loss-curve` → `tyre-pace.lossCurve.<knot>` and `.lossCurve.spread` (kind 3): the game's stated loss of the fitted set
//   (minus the delta of a new set of its own compound) against the fitted set's wear %, a piecewise-linear table at the
//   knots (L1's `lossCurveAtMs`), each session's whole curve a log factor `u ~ N(0, spread²)` off it (Q9 A);
// - `field-lap-noise` → `tyre-pace.fieldLapNoiseMs` (kind 1, a track value, R84): the residual scale of each AI role's
//   clean dry laps in the within-race fit, fitted as feasible GLS with REML scales (round 2 Q1 c, round 3 Q1;
//   `race-fit.ts`), pooled over the race's AI roles as the lap-count-weighted mean of their log scatters (review 3 N5);
// - `driver-lap-noise` → `tyre-pace.driverLapNoiseFactor` (kind 1, a driver value, R84): each driver role's scatter in
//   the same fit ÷ the field's session value (`levelReads`, R88); a role's lap noise = field × factor (`lap-noise.ts`);
// - `loss-scale` → `tyre-pace.lossScale` (kind 1 by Q10 B, per race-length setting, races only, Q5 A): each compound's
//   free scale on the learned curve in the same fit, at the learned lap noise (its cutoff and standard error), the
//   learned fuel effect subtracted (R44).
// Tyre values are unweighted (R16: `discount` the identity); the lap noise is a driver value, weighted by age. Inter and
// wet values never move, spreads included (R31, R57, round 2 Q3 a). `tyre-pace.lossPerPct` keeps no estimator until
// Plan 3 (Q6 A). Kind-3 values have no session level, so their estimators observe none (math §3.2: only kind-1 levels
// move in a run).
import { currentLaps, isPerRaceLength, known, type EntryKey, type LapRecord, type ProfileId, type ProfileValue, type RaceLength, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { perSessionPooled } from '../shared/estimation/index.ts';
import type { LossCurveMs } from '../shared/lap-formula/index.ts';
import { entryOf } from '../shared/entries/index.ts';
import { declarationOf, scaleOf, secantOf } from '../shared/refine/secant.ts';
import { isNewSet } from '../shared/tyre-prior.ts';
import {
  AI_POPULATION,
  C3_PROFILE,
  CURVE_KEYS,
  CURVE_SPREAD,
  declaredValue,
  deferred,
  DRIVER_DEFAULTS,
  entriesOf,
  FRESH_OFFSET,
  FRESH_SPREAD,
  FUEL_EFFECT,
  fromPosterior,
  IDS,
  kind1Stage,
  kind3Pool,
  AI_LAP_NOISE_ZERO,
  DRIVER_LAP_NOISE,
  FIELD_LAP_NOISE,
  TRACK_POPULATION,
  learned,
  logPrior,
  LOSS_SCALE,
  namedTyres,
  numberOf,
  ownSpread,
  parentsOf,
  readOr,
  refOf,
  refOfSlice,
  teaches,
  tyreProfileOf,
  TYRE_POPULATION,
  UNIT,
  VERSION,
  type Group,
  type Own,
  type Role,
} from './common.ts';
import { driverLapNoiseMs, driverLapNoiseValueMs } from './lap-noise.ts';
import { fitNoise, noiseFit, type NoiseValue } from './noise-fit.ts';
import { curveBasis, fitScales, measureRace, raceFamily, scaleFit, sweepInverse, type RaceSession, type RaceStat, type ScaleReads } from './race-fit.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The statistics' algebra: sessions in the order combined

type Listed = { ref: SessionRef };

/** Concatenation; `subtract` removes the last sessions combined; tyre values are unweighted (R16): `discount` the identity. */
const unweighted = <T extends Listed>() => ({
  empty: [] as readonly T[],
  combine: (a: readonly T[], b: readonly T[]): readonly T[] => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a: readonly T[], b: readonly T[]): readonly T[] => {
    if (b.length === 0) return a;
    if (b.length > a.length) throw new Error('tyre-pace: subtracting more sessions than the statistic holds');
    a.slice(a.length - b.length).forEach((s, i) => {
      if (JSON.stringify(s) !== JSON.stringify(b[i])) throw new Error('tyre-pace: subtracting a session that is not the last ones combined');
    });
    return a.slice(0, a.length - b.length);
  },
  discount: (s: readonly T[]): readonly T[] => s,
});

/** The game's `lapDeltaMs` is whole ms: each statement carries a rounding error of variance 1/12 ms² (uniform on ±½ ms). */
const ROUNDING_VAR_MS2 = 1 / 12;

const sortedIds = (xs: Iterable<ProfileId>): ProfileId[] => [...new Set(xs)].sort();

/** Every profile `kind3Pool` and `kind1Stage` write a value for: the named ones, the population excluded. */
const namedOf = (sessions: readonly { tyres: readonly ProfileId[] }[]): ProfileId[] => sortedIds(sessions.flatMap((s) => s.tyres));

/** A lap's sets as the game states them at its end; null where realism hid them (C8: skipped, never read around). */
const setsOf = (l: DeepReadonly<LapRecord>) => (l.tyreSets.known ? l.tyreSets.value : null);

// ---------------------------------------------------------------------------------------------------------------------
// fresh-offset

/** T, the lap scale every fresh offset converts by (ruling E11 Q2 b): read through `subtracts`, no ordering edge. */
const BASE: EntryKey = 'session-levels.base';

/**
 * One session: its track and setting (whose T converts it), per compound its statement against the session's others (ms,
 * an unknown session constant) ± √v (ms²); raw values only (C31: no read value).
 */
type FreshSession = {
  ref: SessionRef;
  track: ProfileId | null;
  raceLength: RaceLength | 'unknown';
  tyres: readonly ProfileId[];
  ms: Readonly<Record<ProfileId, { x: number; v: number }>>;
};

/** A session's statements as fractions of its read T, each with ∂ y / ∂ T, and the ref of that T. */
type FreshFractions = { ref: SessionRef; tyres: readonly ProfileId[]; baseRef: ValueRef | null; y: Readonly<Record<ProfileId, { y: number; v: number; dT: number }>> };

/**
 * One session's statements (no lap rule, R23): on each lap whose sets the game states, the new sets (unused, not fitted)
 * of each slick the association names, their deltas against the fitted set; per compound `x_k` (ms) from the lap-by-lap
 * contrasts (the lap's common part, the fitted set's own loss included, cancels). Its variance: the rounding of the
 * statements plus the scatter of the contrasts between laps. The estimate divides both by the read T (`fractionsOf`).
 */
function measureFresh(slice: DeepReadonly<SessionSlice>): readonly FreshSession[] {
  if (!teaches(slice, FRESH_OFFSET)) return [];
  const tyres = namedTyres(slice);
  const laps = currentLaps(slice.projection.laps as readonly LapRecord[]);
  const head = { ref: refOfSlice(slice), track: slice.association.track ?? null, raceLength: slice.settings.raceLength, tyres };
  const empty = [{ ...head, ms: {} }];
  // per lap the new sets' deltas by compound (several sets of one compound: their mean)
  const rows: Map<ProfileId, number>[] = [];
  for (const l of laps) {
    const sets = setsOf(l);
    if (sets === null) continue;
    const by = new Map<ProfileId, number[]>();
    for (const s of sets) {
      if (!isNewSet(s)) continue;
      const p = tyreProfileOf(slice, s.actualCompound);
      if (p === null || deferred(p, FRESH_OFFSET)) continue;
      by.set(p, [...(by.get(p) ?? []), s.lapDeltaMs]);
    }
    if (by.size <= 1) continue; // a contrast needs two compounds
    rows.push(new Map([...by].map(([p, xs]) => [p, xs.reduce((a, b) => a + b, 0) / xs.length])));
  }
  const ks = sortedIds(rows.flatMap((r) => [...r.keys()]));
  if (ks.length < 2) return empty;
  const n = ks.length;
  const ix = new Map(ks.map((k, i) => [k, i]));
  // normal equations with each lap's constant eliminated: M = Σ_l (I − 11ᵀ/n_l) on its compounds; the constraint Σ x = 0 (+ J/n)
  const m = ks.map(() => new Array<number>(n).fill(1 / n));
  const rhs = new Array<number>(n).fill(0);
  for (const r of rows) {
    const nl = r.size;
    const mean = [...r.values()].reduce((a, b) => a + b, 0) / nl;
    for (const [p, d] of r) {
      const i = ix.get(p) as number;
      rhs[i] = (rhs[i] as number) + d - mean;
      for (const q of r.keys()) {
        const j = ix.get(q) as number;
        (m[i] as number[])[j] = ((m[i] as number[])[j] as number) + (i === j ? 1 : 0) - 1 / nl;
      }
    }
  }
  const { inv, free } = sweepInverse(m);
  const x = inv.map((row) => row.reduce((s, v, j) => s + v * (rhs[j] as number), 0));
  // the contrasts' scatter between laps (0 for exact statements)
  let rss = 0;
  let nObs = 0;
  for (const r of rows) {
    const nl = r.size;
    const dm = [...r.values()].reduce((a, b) => a + b, 0) / nl;
    const xm = [...r.keys()].reduce((s, p) => s + (x[ix.get(p) as number] as number), 0) / nl;
    for (const [p, d] of r) rss += (d - dm - ((x[ix.get(p) as number] as number) - xm)) ** 2;
    nObs += nl;
  }
  const df = nObs - rows.length - (n - 1);
  const s2 = df > 0 ? rss / df : 0;
  const ms: Record<ProfileId, { x: number; v: number }> = {};
  ks.forEach((k, i) => {
    if (!free[i]) return;
    ms[k] = { x: x[i] as number, v: ROUNDING_VAR_MS2 + s2 * ((inv[i] as number[])[i] as number) };
  });
  return [{ ...head, ms }];
}

/** The key a session with setting `rl` reads of `key` (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const atSettingOf = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

/**
 * Each session's statements ÷ T, the read `session-levels.base` of its track (ruling E11 Q2 b: the fresh offset enters
 * the lap formula as T · freshOffset), the variance ÷ T², ∂ y / ∂ T = −y / T; a session whose track has no T states
 * nothing (C3: never a lap time in its place).
 */
const fractionsOf = (sessions: readonly FreshSession[], read: ReadValue): FreshFractions[] =>
  sessions.map((s) => {
    const key = atSettingOf(BASE, s.raceLength);
    const t = s.track === null ? undefined : numberOf(read(s.track, key));
    if (s.track === null || t === undefined || !(t > 0)) return { ref: s.ref, tyres: s.tyres, baseRef: null, y: {} };
    const y: Record<ProfileId, { y: number; v: number; dT: number }> = {};
    for (const [k, o] of Object.entries(s.ms)) y[k] = { y: o.x / t, v: o.v / (t * t), dT: -o.x / (t * t) };
    return { ref: s.ref, tyres: s.tyres, baseRef: refOf(s.track, key), y };
  });

/** The compounds connected to C3 through the sessions' statements (each session links the compounds it states). */
const linkedToC3 = (sessions: readonly FreshFractions[]): Set<ProfileId> => {
  const linked = new Set<ProfileId>([C3_PROFILE]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of sessions) {
      const ks = Object.keys(s.y);
      if (!ks.some((k) => linked.has(k))) continue;
      for (const k of ks) {
        if (linked.has(k)) continue;
        linked.add(k);
        grew = true;
      }
    }
  }
  return linked;
};

const FIT_ITERATIONS = 200;
const FIT_TOLERANCE = 1e-13;

/**
 * The one linear solve across sessions (Q7 A, Q9 A): `y_{s,k} = c_s + o_k + u_{s,k}`, `u_{s,k} ~ N(0, spread_k²)`, o_C3 =
 * 0 (zero point `tyre-c3-0`, its statements exact), by weighted least squares; each compound's spread from its
 * residuals about its offset (`ownSpread`), the two iterated to the fixed point. Returns each compound's data-only offset
 * ± se (with ∂ offset / ∂ T of each session's track, at the fixed point's weights) and spread ± se.
 */
function fitFresh(sessions: readonly FreshFractions[], prior: ReadValue): { offsets: Map<ProfileId, Own>; spreads: Map<ProfileId, Own> } {
  const offsets = new Map<ProfileId, Own>();
  const spreads = new Map<ProfileId, Own>();
  const linked = linkedToC3(sessions);
  const used = sessions.filter((s) => Object.keys(s.y).some((k) => linked.has(k)) && Object.keys(s.y).length >= 2);
  const ks = sortedIds(used.flatMap((s) => Object.keys(s.y).filter((k) => linked.has(k) && k !== C3_PROFILE)));
  if (ks.length === 0) return { offsets, spreads };
  const ns = used.length;
  const ko = new Map(ks.map((k, i) => [k, ns + i]));
  const p = ns + ks.length;
  const tau = new Map<ProfileId, number>(ks.map((k) => [k, readOr(prior, k, FRESH_SPREAD).value]));
  let theta = new Array<number>(p).fill(0);
  let inv: number[][] = [];
  for (let it = 0; it < FIT_ITERATIONS; it++) {
    const a = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const b = new Array<number>(p).fill(0);
    used.forEach((s, si) => {
      for (const [k, o] of Object.entries(s.y)) {
        if (!linked.has(k)) continue;
        const w = 1 / (o.v + (k === C3_PROFILE ? 0 : (tau.get(k) as number) ** 2));
        const cols = k === C3_PROFILE ? [si] : [si, ko.get(k) as number];
        for (const i of cols) {
          b[i] = (b[i] as number) + w * o.y;
          for (const j of cols) (a[i] as number[])[j] = ((a[i] as number[])[j] as number) + w;
        }
      }
    });
    inv = sweepInverse(a).inv;
    const next = inv.map((row) => row.reduce((acc, v, j) => acc + v * (b[j] as number), 0));
    let moved = 0;
    for (const k of ks) {
      const j = ko.get(k) as number;
      const groups = used.flatMap((s, si) => (s.y[k] === undefined ? [] : [{ y: (s.y[k] as { y: number }).y - (next[si] as number), v: (s.y[k] as { v: number }).v }]));
      const sp = ownSpread(groups, FRESH_SPREAD);
      if (sp !== null) {
        moved = Math.max(moved, Math.abs(sp.value - (tau.get(k) as number)));
        tau.set(k, sp.value);
      }
      moved = Math.max(moved, Math.abs((next[j] as number) - (theta[j] as number)));
    }
    theta = next;
    if (moved <= FIT_TOLERANCE) break;
  }
  for (const k of ks) {
    const j = ko.get(k) as number;
    const v = (inv[j] as number[])[j] as number;
    const refs = used.filter((s) => s.y[k] !== undefined).map((s) => s.ref);
    // ∂ θ_j / ∂ T: θ = A⁻¹ b, b linear in the statements, each statement's ∂ y / ∂ T its `dT`
    const sensitivities: Record<ValueRef, number> = {};
    used.forEach((s, si) => {
      if (s.baseRef === null) return;
      let d = 0;
      for (const [q, o] of Object.entries(s.y)) {
        if (!linked.has(q)) continue;
        const w = 1 / (o.v + (q === C3_PROFILE ? 0 : (tau.get(q) as number) ** 2));
        const cols = q === C3_PROFILE ? [si] : [si, ko.get(q) as number];
        for (const i of cols) d += ((inv[j] as number[])[i] as number) * w * o.dT;
      }
      if (d !== 0) sensitivities[s.baseRef] = (sensitivities[s.baseRef] ?? 0) + d;
    });
    if (v > 0) offsets.set(k, { value: theta[j] as number, se: Math.sqrt(v), sessions: refs, sensitivities });
    const groups = used.flatMap((s, si) => (s.y[k] === undefined ? [] : [{ y: (s.y[k] as { y: number }).y - (theta[si] as number), v: (s.y[k] as { v: number }).v }]));
    const sp = ownSpread(groups, FRESH_SPREAD);
    if (sp !== null) spreads.set(k, { value: sp.value, se: sp.se, sessions: refs });
  }
  return { offsets, spreads };
}

/** C3's values: its offset the zero point, kept exactly; its statements never move between sessions, so its spread is 0. */
const c3Value = (ctx: EstimatorCtx, sessions: readonly SessionRef[]): ProfileValue => learned(0, 0, 0, { ctx, sessions });

function freshOffsetEstimator(): Estimator<readonly FreshSession[]> {
  const entries = entriesOf(IDS.freshOffset);
  const family = unweighted<FreshSession>();
  return {
    id: IDS.freshOffset,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    isolatedBy:
      "the game's lapDeltaTime between new sets of the slicks the session names, ÷ T (the read session-levels.base of the session's track: the fresh offset enters the formula as T · freshOffset; no lap rule, R23), chained across sessions against C3 = 0",
    reads: [],
    // T read as in driver-pace and car-pace: subtracted, no ordering edge (session-levels subtracts the fresh offset)
    subtracts: [BASE],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice) => measureFresh(slice),
    ...family,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      const named = namedOf(s);
      const fractions = fractionsOf(s, read);
      const { offsets, spreads } = fitFresh(fractions, prior);
      const c3Sessions = fractions.filter((x) => x.y[C3_PROFILE] !== undefined).map((x) => x.ref);
      const fixed = new Map<ProfileId, ProfileValue>(named.includes(C3_PROFILE) ? [[C3_PROFILE, c3Value(ctx, c3Sessions)]] : []);
      kind3Pool({ key: FRESH_OFFSET, population: TYRE_POPULATION, named, own: offsets, prior, read, ctx, out, fixed });
      kind3Pool({ key: FRESH_SPREAD, population: TYRE_POPULATION, named, own: spreads, prior, read, ctx, out, fixed });
      return out;
    },
    fromValue: () => family.empty,
    observe: () => ({ values: {}, blocks: [] }),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// loss-curve

/** One stated loss: the fitted set's wear %, its stated loss (ms) and the statement's variance. */
type CurvePoint = { w: number; loss: number; v: number };

/** One session: the slicks it names and, per compound, its stated losses. */
type CurveSession = { ref: SessionRef; tyres: readonly ProfileId[]; points: Readonly<Record<ProfileId, readonly CurvePoint[]>> };

/**
 * One session's stated losses (no lap rule, R23): on each lap whose sets the game states, the fitted set of a slick the
 * association names and a new set (unused, not fitted) of its own compound; the stated loss = minus the new set's delta
 * against the fitted one, at the fitted set's wear %. New sets of other compounds are another statement (fresh-offset's).
 */
function measureCurve(slice: DeepReadonly<SessionSlice>): readonly CurveSession[] {
  if (!teaches(slice, CURVE_KEYS[0] as EntryKey)) return [];
  const points: Record<ProfileId, CurvePoint[]> = {};
  for (const l of currentLaps(slice.projection.laps as readonly LapRecord[])) {
    const sets = setsOf(l);
    if (sets === null) continue;
    const fitted = sets.find((x) => x.fitted);
    if (fitted === undefined) continue;
    const p = tyreProfileOf(slice, fitted.actualCompound);
    if (p === null || deferred(p, CURVE_KEYS[0] as EntryKey)) continue;
    const fresh = sets.filter((x) => isNewSet(x) && x.actualCompound === fitted.actualCompound);
    if (fresh.length === 0) continue;
    const delta = fresh.reduce((a, x) => a + x.lapDeltaMs, 0) / fresh.length;
    (points[p] ??= []).push({ w: fitted.wearPct, loss: -delta, v: ROUNDING_VAR_MS2 / fresh.length });
  }
  return [{ ref: refOfSlice(slice), tyres: namedTyres(slice), points }];
}

const K = CURVE_KEYS.length;

/** The rows of `curveBasis` by wear %, computed once per wear. */
const basisAt = (() => {
  const cache = new Map<number, readonly number[]>();
  return (w: number): readonly number[] => {
    let b = cache.get(w);
    if (b === undefined) {
      b = curveBasis(w);
      cache.set(w, b);
    }
    return b;
  };
})();

const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((s, x, i) => s + x * (b[i] as number), 0);

/**
 * One compound's curve over its sessions (Q9 A): `loss = (B(w) · knots) · e^{u_s}`, `u_s ~ N(0, spread²)` per session,
 * linearised at the current knots, `g = B · knots`: each session's statements covary by `spread² g gᵀ` (plus their own
 * rounding). Generalised least squares for the knots (Sherman–Morrison per session), the spread from each session's own
 * log factor (`ownSpread`), iterated to the fixed point. Knots no statement reaches stay out (no data of their own).
 */
function fitCurve(sessions: readonly { ref: SessionRef; points: readonly CurvePoint[] }[], priorSpread: number): { knots: (Own | null)[]; spread: Own | null } {
  const rows = sessions.map((s) => ({ ref: s.ref, pts: s.points.map((p) => ({ ...p, b: basisAt(p.w) })) }));
  // start: least squares
  let knots = new Array<number>(K).fill(0);
  {
    const a = Array.from({ length: K }, () => new Array<number>(K).fill(0));
    const r = new Array<number>(K).fill(0);
    for (const s of rows) for (const p of s.pts) for (let i = 0; i < K; i++) {
      r[i] = (r[i] as number) + (p.b[i] as number) * p.loss;
      for (let j = 0; j < K; j++) (a[i] as number[])[j] = ((a[i] as number[])[j] as number) + (p.b[i] as number) * (p.b[j] as number);
    }
    const inv = sweepInverse(a).inv;
    knots = inv.map((row) => dot(row, r));
  }
  let tau = priorSpread;
  let inv: number[][] = [];
  let free: boolean[] = [];
  const factors = (): { y: number; v: number }[] =>
    rows.flatMap((s) => {
      let sgg = 0;
      let sgl = 0;
      let svg = 0;
      for (const p of s.pts) {
        const g = dot(p.b, knots);
        sgg += g * g;
        sgl += g * p.loss;
        svg += p.v * g * g;
      }
      const f = sgl / sgg;
      return sgg > 0 && f > 0 ? [{ y: Math.log(f), v: svg / (sgg * sgg) / (f * f) }] : [];
    });
  for (let it = 0; it < FIT_ITERATIONS; it++) {
    const a = Array.from({ length: K }, () => new Array<number>(K).fill(0));
    const r = new Array<number>(K).fill(0);
    const t2 = tau * tau;
    for (const s of rows) {
      // Σ_s⁻¹ = D⁻¹ − c D⁻¹ g gᵀ D⁻¹, c = τ² / (1 + τ² gᵀ D⁻¹ g)
      let gdg = 0;
      const dgB = new Array<number>(K).fill(0);
      let dgL = 0;
      for (const p of s.pts) {
        const g = dot(p.b, knots);
        const dg = g / p.v;
        gdg += g * dg;
        dgL += dg * p.loss;
        for (let i = 0; i < K; i++) dgB[i] = (dgB[i] as number) + dg * (p.b[i] as number);
      }
      const c = t2 / (1 + t2 * gdg);
      for (const p of s.pts) {
        for (let i = 0; i < K; i++) {
          const bi = (p.b[i] as number) / p.v;
          if (bi === 0) continue;
          r[i] = (r[i] as number) + bi * p.loss;
          for (let j = 0; j < K; j++) (a[i] as number[])[j] = ((a[i] as number[])[j] as number) + bi * (p.b[j] as number);
        }
      }
      for (let i = 0; i < K; i++) {
        r[i] = (r[i] as number) - c * (dgB[i] as number) * dgL;
        for (let j = 0; j < K; j++) (a[i] as number[])[j] = ((a[i] as number[])[j] as number) - c * (dgB[i] as number) * (dgB[j] as number);
      }
    }
    const sw = sweepInverse(a);
    inv = sw.inv;
    free = sw.free;
    const next = inv.map((row) => dot(row, r));
    const sp = ownSpread(factors(), CURVE_SPREAD);
    let moved = Math.max(...next.map((x, i) => Math.abs(x - (knots[i] as number)) / Math.max(1, Math.abs(x))));
    knots = next;
    if (sp !== null) {
      moved = Math.max(moved, Math.abs(sp.value - tau));
      tau = sp.value;
    }
    if (moved <= 1e-12) break;
  }
  const refs = rows.map((s) => s.ref);
  const sp = ownSpread(factors(), CURVE_SPREAD);
  return {
    knots: knots.map((x, i) => (free[i] === true && ((inv[i] as number[])[i] as number) > 0 ? { value: x, se: Math.sqrt((inv[i] as number[])[i] as number), sessions: refs } : null)),
    spread: sp === null ? null : { value: sp.value, se: sp.se, sessions: refs },
  };
}

function lossCurveEstimator(): Estimator<readonly CurveSession[]> {
  const entries = entriesOf(IDS.lossCurve);
  const family = unweighted<CurveSession>();
  return {
    id: IDS.lossCurve,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    isolatedBy: "the game's stated loss of the fitted set (minus the lapDeltaTime of a new set of its own compound) against its wear %, a piecewise-linear table at 3 … 30 % (R80; no lap rule, R23)",
    reads: [],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice) => measureCurve(slice),
    ...family,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      const named = namedOf(s);
      const ownKnots = CURVE_KEYS.map(() => new Map<ProfileId, Own>());
      const ownSpreads = new Map<ProfileId, Own>();
      for (const p of sortedIds(s.flatMap((x) => Object.keys(x.points)))) {
        if (deferred(p, CURVE_KEYS[0] as EntryKey)) continue;
        const sessions = s.flatMap((x) => (x.points[p] === undefined || (x.points[p] as readonly CurvePoint[]).length === 0 ? [] : [{ ref: x.ref, points: x.points[p] as readonly CurvePoint[] }]));
        if (sessions.length === 0) continue;
        const fit = fitCurve(sessions, readOr(prior, p, CURVE_SPREAD).value);
        fit.knots.forEach((o, i) => {
          if (o !== null) (ownKnots[i] as Map<ProfileId, Own>).set(p, o);
        });
        if (fit.spread !== null) ownSpreads.set(p, fit.spread);
      }
      CURVE_KEYS.forEach((key, i) => kind3Pool({ key, population: TYRE_POPULATION, named, own: ownKnots[i] as Map<ProfileId, Own>, prior, read, ctx, out }));
      kind3Pool({ key: CURVE_SPREAD, population: TYRE_POPULATION, named, own: ownSpreads, prior, read, ctx, out });
      return out;
    },
    fromValue: () => family.empty,
    observe: () => ({ values: {}, blocks: [] }),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The within-race fit's reads

/** A compound's learned curve (its seven knots), null where a knot is missing. */
const curveRead =
  (read: ReadValue) =>
  (tyre: ProfileId): LossCurveMs | null => {
    const ys = CURVE_KEYS.map((k) => numberOf(read(tyre, k)));
    return ys.every((y): y is number => y !== undefined) ? (ys as unknown as LossCurveMs) : null;
  };

/** The key of a per-setting value a race with setting `rl` reads (R68): `<key>#<rl>`, the pooled key at an unknown setting. */
const atSetting = (key: EntryKey, rl: RaceSession['raceLength']): EntryKey => (rl === 'unknown' ? key : `${key}#${rl}`);

/** Age-weighted sessions: `discount` scales each race's weight (a driver value, R16, R26). */
const weighted = { ...raceFamily, discount: (s: RaceStat, f: number): RaceStat => (f === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * f }))) };

/** Unweighted races (tyre values, R16). */
const unweightedRaces = { ...raceFamily, discount: (s: RaceStat): RaceStat => s };

const POPULATION_OF: Readonly<Record<Role, ProfileId>> = { ai: AI_POPULATION, human: DRIVER_DEFAULTS };

// ---------------------------------------------------------------------------------------------------------------------
// field-lap-noise and driver-lap-noise (R84)

/** One race's observation of each driver role's lap scatter (ms), as `fitNoise` gives it. */
const noiseOf = (race: RaceSession, read: ReadValue) => fitNoise(race, curveRead(read));

/** The AI roles a race's field pools: a positive scatter on some laps. */
const aiRolesOf = <O extends NoiseValue>(obs: ReadonlyMap<string, O>): O[] => [...obs].filter(([who, o]) => who.startsWith('ai|') && o.value > 0 && o.laps > 0).map(([, o]) => o);

/** The field's scatter in one race (R84): the AI roles' log scatters, their lap-count-weighted mean, back in ms; undefined without an AI role. */
const fieldValueOf = (obs: ReadonlyMap<string, NoiseValue>): number | undefined => {
  const ai = aiRolesOf(obs);
  const n = ai.reduce((s, o) => s + o.laps, 0);
  if (ai.length === 0 || !(n > 0)) return undefined;
  let logMean = 0;
  for (const o of ai) logMean += (o.laps / n) * Math.log(o.value);
  return Math.exp(logMean);
};

/**
 * The field's scatter in one race (R84, review 3 N5): `fieldValueOf`, its variance and sensitivities by the delta method
 * (the roles' observations independent). Null without an AI role.
 */
const fieldOf = (obs: ReturnType<typeof noiseOf>): { value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> } | null => {
  const value = fieldValueOf(obs);
  if (value === undefined) return null;
  const ai = aiRolesOf(obs);
  const n = ai.reduce((s, o) => s + o.laps, 0);
  let logVar = 0;
  let df = 0;
  const dLog: Record<ValueRef, number> = {};
  for (const o of ai) {
    const w = o.laps / n;
    logVar += (w * w * o.variance) / (o.value * o.value);
    df += o.df;
    for (const [r, x] of Object.entries(o.sensitivities) as [ValueRef, number][]) dLog[r] = (dLog[r] ?? 0) + (w * x) / o.value;
  }
  const sensitivities: Record<ValueRef, number> = {};
  for (const [r, x] of Object.entries(dLog) as [ValueRef, number][]) sensitivities[r] = value * x;
  return { value, variance: value * value * logVar, df, sensitivities };
};

/** The field's lap noise a race reads (its session value in learning, R88), or undefined (C3: the race teaches no factor). */
const fieldRead = (read: ReadValue, race: RaceSession): number | undefined => {
  const v = numberOf(read(race.track, FIELD_LAP_NOISE, race.ref));
  return v !== undefined && v > 0 ? v : undefined;
};

/** A driver role's factor in one race: its scatter ÷ the field read, ∂ / ∂ the field −factor / field (R44). */
const factorOf = (o: { value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> }, field: number, track: ProfileId) => {
  const value = o.value / field;
  const sensitivities: Record<ValueRef, number> = {};
  for (const [r, x] of Object.entries(o.sensitivities) as [ValueRef, number][]) sensitivities[r] = x / field;
  sensitivities[refOf(track, FIELD_LAP_NOISE)] = -value / field;
  return { value, variance: o.variance / (field * field), df: o.df, sensitivities };
};

/** One observation on the level's scale (logs): `log x ± √(var / x²)`, ∂ log x / ∂ each read value. */
const logGroup = (o: { value: number; variance: number; sensitivities: Record<ValueRef, number> }, race: RaceSession): Group => {
  const dy: Record<ValueRef, number> = {};
  for (const [r, x] of Object.entries(o.sensitivities) as [ValueRef, number][]) dy[r] = x / o.value;
  return { y: Math.log(o.value), v: o.variance / (o.value * o.value), a: race.weight, round: race.round, ref: race.ref, dy };
};

/** One observation of a race at the values read: the keys of `sensitivities` name the values it read (their numbers the fit's own, `estimate`'s chain). */
type RaceObs = { value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> };

/** `read` with `profile`'s value of `key` moved by `by` (a read value's secant point). */
const movedRead =
  (read: ReadValue, profile: ProfileId, key: EntryKey, by: number): ReadValue =>
  (p, k, session) => {
    const v = read(p, k, session);
    if (p !== profile || k !== key || v === undefined || !v.value.known) return v;
    return { ...v, value: known(v.value.value + by, v.value.at) };
  };

/**
 * One race's observations `base` (at `read`) as `observe` gives them (math §8.1, R18): each one's sensitivity to a value
 * it read the one helper's secant over that value's own spread within its range (C43), the race's observations' values
 * again at the read's two points (`valuesAt`: one fit per point, warm-started from the base's, shared by every
 * observation reading it). A value `read` does not hold: the secant's limit, the fit's derivative. A secant one of whose
 * points gives no observation is none; a zero one is left out.
 */
const observedSecants = (base: ReadonlyMap<ValueRef, RaceObs>, valuesAt: (read: ReadValue) => ReadonlyMap<ValueRef, number>, read: ReadValue): Record<ValueRef, Observation> => {
  const refs = new Set<ValueRef>();
  for (const o of base.values()) for (const ref of Object.keys(o.sensitivities) as ValueRef[]) refs.add(ref);
  const sens = new Map<ValueRef, Record<ValueRef, number>>([...base.keys()].map((ref) => [ref, {}]));
  for (const ref of [...refs].sort()) {
    const at = ref.indexOf('|');
    const [profile, key] = [ref.slice(0, at), ref.slice(at + 1)];
    const rv = read(profile, key);
    const x = numberOf(rv);
    const fits = new Map<number, ReadonlyMap<ValueRef, number>>();
    const fitAt = (by: number): ReadonlyMap<ValueRef, number> => {
      let f = fits.get(by);
      if (f === undefined) {
        f = valuesAt(movedRead(read, profile, key, by));
        fits.set(by, f);
      }
      return f;
    };
    for (const [obsRef, o] of base) {
      if (!Object.hasOwn(o.sensitivities, ref)) continue;
      const d = rv === undefined || x === undefined ? (o.sensitivities[ref] as number) : secantOf((by) => fitAt(by).get(obsRef) ?? Number.NaN, x, rv.own, key, o.value, scaleOf(declarationOf(obsRef.slice(obsRef.indexOf('|') + 1) as EntryKey), o.value));
      if (d !== 0 && Number.isFinite(d)) (sens.get(obsRef) as Record<ValueRef, number>)[ref] = d;
    }
  }
  const out: Record<ValueRef, Observation> = {};
  for (const [obsRef, o] of base) out[obsRef] = { kind: 'normal', value: o.value, variance: o.variance, df: o.df, sensitivities: sens.get(obsRef) as Record<ValueRef, number> };
  return out;
};

const NOISE_FIT =
  "a race's dry clean laps outside warm-up windows in one fit (car and lap fixed effects, each compound's offset and free scale on the learned curve's stated loss at the lap's middle wear): each AI driver's residual scale by feasible GLS (each driver weighted by 1/σ², its σ² by REML, its variance from the REML information); a person's laps against that AI fit";

function fieldLapNoiseEstimator(): Estimator<RaceStat> {
  const entries = entriesOf(IDS.fieldLapNoise);
  return {
    id: IDS.fieldLapNoise,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    isolatedBy: `${NOISE_FIT}; the race's AI roles' log scatters pooled by their lap counts (R84)`,
    reads: [IDS.lossCurve],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice) => measureRace(slice, FIELD_LAP_NOISE, 'ai'),
    ...unweightedRaces,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      const data = new Map<ProfileId, Group[]>();
      for (const race of s) {
        if (!(race.weight > 0) || race.track === null) continue;
        const o = fieldOf(noiseOf(race, read));
        if (o === null) continue;
        data.set(race.track, [...(data.get(race.track) ?? []), logGroup(o, race)]);
      }
      const named = sortedIds(s.flatMap((r) => (r.track === null ? [] : [r.track])));
      kind1Stage({ key: FIELD_LAP_NOISE, population: TRACK_POPULATION, named, data, log: true, prior, read, ctx, out });
      return out;
    },
    fromValue: () => raceFamily.empty,
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      for (const race of s) {
        if (race.track === null) continue;
        const ref = refOf(race.track, FIELD_LAP_NOISE);
        const fit = noiseFit(race, curveRead(read));
        const o = fieldOf(fit.obs);
        const valuesAt = (r: ReadValue): Map<ValueRef, number> => {
          const v = fieldValueOf(fit.at(curveRead(r)));
          return new Map(v === undefined ? [] : [[ref, v]]);
        };
        Object.assign(values, observedSecants(new Map(o === null ? [] : [[ref, o]]), valuesAt, read));
      }
      return { values, blocks: [] };
    },
  };
}

function driverLapNoiseEstimator(): Estimator<RaceStat> {
  const entries = entriesOf(IDS.driverLapNoise);
  return {
    id: IDS.driverLapNoise,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    isolatedBy: `${NOISE_FIT}; each role's scatter ÷ the field's lap noise at the race's session value (R84, R88)`,
    reads: [IDS.lossCurve, IDS.fieldLapNoise],
    levelReads: [IDS.fieldLapNoise],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice) => measureRace(slice, DRIVER_LAP_NOISE, 'both'),
    ...weighted,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      // the AI stage, then the persons (the cut, R44, R60): the two share nothing
      for (const role of ['ai', 'human'] as const) {
        const data = new Map<ProfileId, Group[]>();
        for (const race of s) {
          if (!(race.weight > 0)) continue;
          const field = fieldRead(read, race);
          if (field === undefined) continue;
          const obs = noiseOf(race, read);
          for (const d of race.drivers) {
            if (d.role !== role) continue;
            const o = obs.get(`${role}|${d.profile}`);
            if (o === undefined || !(o.value > 0)) continue;
            data.set(d.profile, [...(data.get(d.profile) ?? []), logGroup(factorOf(o, field, race.track), race)]);
          }
        }
        const named = sortedIds(s.flatMap((r) => r.drivers.filter((d) => d.role === role).map((d) => d.profile)));
        kind1Stage({ key: DRIVER_LAP_NOISE, population: POPULATION_OF[role], named, data, log: true, prior, read, ctx, out, ...(role === 'ai' && { zero: AI_LAP_NOISE_ZERO.value }) });
      }
      return out;
    },
    fromValue: () => raceFamily.empty,
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      for (const race of s) {
        const field = fieldRead(read, race);
        if (field === undefined) continue;
        const fit = noiseFit(race, curveRead(read));
        const roleRef = (who: string): ValueRef => refOf(who.slice(who.indexOf('|') + 1), DRIVER_LAP_NOISE);
        const base = new Map<ValueRef, RaceObs>();
        for (const [who, o] of fit.obs) if (o.value > 0) base.set(roleRef(who), factorOf(o, field, race.track));
        // a point's factors: its scatters ÷ its field read (`factorOf`'s value)
        const valuesAt = (r: ReadValue): Map<ValueRef, number> => {
          const out = new Map<ValueRef, number>();
          const f = fieldRead(r, race);
          if (f === undefined) return out;
          for (const [who, o] of fit.at(curveRead(r))) if (o.value > 0) out.set(roleRef(who), o.value / f);
          return out;
        };
        Object.assign(values, observedSecants(base, valuesAt, read));
      }
      return { values, blocks: [] };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// loss-scale

/** What one race's scale fit reads: each compound's learned curve, each driver's learned lap noise, the learned fuel effect. */
const scaleReadsOf = (race: RaceSession, read: ReadValue): ScaleReads => {
  const gammaKey = atSetting(FUEL_EFFECT, race.raceLength);
  return {
    curve: curveRead(read),
    sigma: (driver) => driverLapNoiseMs(read, race.track, driver) ?? null,
    noise: (driver) => driverLapNoiseValueMs(read, race.track, driver) ?? null,
    gamma: numberOf(read(race.track, gammaKey)) ?? 0,
    gammaKey,
  };
};

/** One race's observation of each compound's scale, at the learned lap noise and fuel effect (`fitScales`). */
const scalesOf = (race: RaceSession, read: ReadValue) => fitScales(race, scaleReadsOf(race, read));

/** Each compound's races on the level's scale (logs): `log s ± √(var / s²)`, ∂ log s / ∂ each read value. */
function scaleGroups(s: RaceStat, read: ReadValue): Map<ProfileId, Group[]> {
  const data = new Map<ProfileId, Group[]>();
  for (const race of s) {
    for (const [tyre, o] of scalesOf(race, read)) {
      if (deferred(tyre, LOSS_SCALE) || !(o.value > 0)) continue;
      const dy: Record<ValueRef, number> = {};
      for (const [ref, x] of Object.entries(o.sensitivities) as [ValueRef, number][]) dy[ref] = x / o.value;
      data.set(tyre, [...(data.get(tyre) ?? []), { y: Math.log(o.value), v: o.variance / (o.value * o.value), a: race.weight, round: race.round, ref: race.ref, dy }]);
    }
  }
  return data;
}

/** A τ read as a log-normal prior: the profile's, else its population's, else declared (what the estimate starts from). */
const tauPriorOf = (read: ReadValue, profile: ProfileId, key: EntryKey) => {
  const own = read(profile, key);
  return logPrior(own !== undefined && numberOf(own) !== undefined ? readOr(read, profile, key) : readOr(read, TYRE_POPULATION, key));
};

const RACE_LENGTH_BETWEEN = `${LOSS_SCALE}.raceLengthBetween`;

function lossScaleEstimator(): Estimator<RaceStat> {
  const entries = entriesOf(IDS.lossScale);
  return {
    id: IDS.lossScale,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    isolatedBy:
      "a race's dry clean AI-driven laps outside warm-up windows, cars on different set ages in the same laps (research 27's method): one fit with car and lap fixed effects and each compound's offset, the learned fuel effect subtracted; each compound's free scale on the learned curve's stated loss at the lap's middle wear (Q4 A), Huber at the learned lap noise",
    reads: [IDS.fieldLapNoise, IDS.driverLapNoise, IDS.lossCurve],
    subtracts: [FUEL_EFFECT],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice) => measureRace(slice, LOSS_SCALE, 'ai'),
    ...unweightedRaces,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      kind1Stage({ key: LOSS_SCALE, population: TYRE_POPULATION, named: sortedIds(s.flatMap((r) => r.tyres)), data: scaleGroups(s, read), log: true, prior, read, ctx, out });
      // the settings' spread about the pooled scale: a root on the population, learned by M7a's setting pool (R68), never by the pooled estimate
      out[TYRE_POPULATION] = { ...out[TYRE_POPULATION], [RACE_LENGTH_BETWEEN]: declaredValue(RACE_LENGTH_BETWEEN) };
      return out;
    },
    fromValue: () => raceFamily.empty,
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      for (const race of s) {
        const fit = scaleFit(race, scaleReadsOf(race, read));
        const base = new Map<ValueRef, RaceObs>();
        for (const [tyre, o] of fit.obs) if (!deferred(tyre, LOSS_SCALE)) base.set(refOf(tyre, LOSS_SCALE), o);
        const valuesAt = (r: ReadValue): Map<ValueRef, number> => {
          const out = new Map<ValueRef, number>();
          for (const [tyre, s] of fit.at(scaleReadsOf(race, r))) if (!deferred(tyre, LOSS_SCALE)) out.set(refOf(tyre, LOSS_SCALE), s);
          return out;
        };
        Object.assign(values, observedSecants(base, valuesAt, read));
      }
      return { values, blocks: [] };
    },
    // R68: one setting group's data-only value per compound (flat prior, no parent), its τs given (else the read ones)
    estimateGroup: (s, read, taus, ctx) => {
      const values: Record<ValueRef, { value: number; se: number }> = {};
      for (const [tyre, groups] of scaleGroups(s, read)) {
        const ref = refOf(tyre, LOSS_SCALE);
        const given = taus[ref];
        const tau =
          given === undefined
            ? { round: tauPriorOf(read, tyre, `${LOSS_SCALE}.tauRound`), session: tauPriorOf(read, tyre, `${LOSS_SCALE}.tauSession`) }
            : { round: fromPosterior({ median: given.round, lo: given.round, hi: given.round }), session: fromPosterior({ median: given.session, lo: given.session, hi: given.session }) };
        const est = perSessionPooled(
          { estimate: (g: Group) => ({ value: g.y, se: Math.sqrt(g.v) }) },
          groups.map((g) => ({ s: g, weight: g.a, round: g.round })),
          { mean: 0, sd: Number.POSITIVE_INFINITY },
          tau,
          ctx.hyper.nu,
        );
        const value = Math.exp(est.value);
        values[ref] = { value, se: value * est.spread };
      }
      return { values, blocks: [], rates: {} };
    },
  };
}

/** The unit's estimators (C62a), in chain order: the curve and the lap noise before the scale. */
export const TYRE_PACE_ESTIMATORS: readonly Estimator<unknown>[] = [
  freshOffsetEstimator() as Estimator<unknown>,
  lossCurveEstimator() as Estimator<unknown>,
  fieldLapNoiseEstimator() as Estimator<unknown>,
  driverLapNoiseEstimator() as Estimator<unknown>,
  lossScaleEstimator() as Estimator<unknown>,
];

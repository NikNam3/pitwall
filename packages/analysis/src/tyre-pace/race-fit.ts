// The within-race fit `lap-noise` and `loss-scale` share (race model Plan 2 E3; R38, R44, R80, research 27's method;
// rulings Q4 A, Q5 A, test round 2 Q1 c): a race's dry, clean, AI-driven laps outside warm-up windows, cars on different
// set ages in the same laps,
//   y_{c,l} − γ · fuel_{c,l} = α_c + β_l + δ_k + s_k · L_k(wear at the lap's middle) + e,
// car (α) and lap (β) fixed effects, a compound offset (δ) and a free scale per compound (s) on the learned curve's
// stated loss (L1's `lossCurveAtMs`). `loss-scale` fits it by Huber's M-estimate (k = 1.345) at the learned lap noise of
// each driver (its cutoff and standard error, Q10 B): its observation is s_k; `lap-noise` fits it by feasible GLS with
// each driver's variance unknown (REML, test round 3 Q1; `noise-fit.ts`): its observation is each driver's scale.
// A person's laps never enter the fit (the cut, R44, R60).
//
// The lap effects form a diagonal block of the normal equations: they are eliminated per lap (Schur complement), so a
// pass costs O(laps) plus the small dense block of cars, compounds and scales.
import { ActualCompound, currentLaps, type EntryKey, type LapRecord, type ProfileId, type RaceLength, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';
import { erf } from '../shared/estimation/index.ts';
import { lossCurveAtMs, warmupWindow, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { cleanLap, dryLap, membershipSourceOf } from '../shared/slices/index.ts';
import { CURVE_KEYS, deferred, namedDrivers, namedTyres, refOf, refOfSlice, roleAt, teaches, tyreProfileOf, type Role } from './common.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The statistic (C31: raw laps, no read value)

/** One lap the fit can take: its car slot, lap number, time, fuel at its start, compound profile, wear at its middle, driver role. */
export type FitLap = { car: number; lap: number; ms: number; fuelKg: number; tyre: ProfileId; wearMid: number; driver: ProfileId; role: Role };

/** One race: its ref, round, age weight, track, the tyre and driver roles it names, its laps. */
export type RaceSession = {
  ref: SessionRef;
  round: string;
  weight: number;
  track: ProfileId;
  /** The race's race-length setting (R68): which copy of a per-setting value it reads. */
  raceLength: RaceLength | 'unknown';
  tyres: readonly ProfileId[];
  drivers: readonly { profile: ProfileId; role: Role }[];
  laps: readonly FitLap[];
};

export type RaceStat = readonly RaceSession[];

const meanCorner = (c: DeepReadonly<LapRecord>['wearAtStartPct']): number | null =>
  c.fl.known && c.fr.known && c.rl.known && c.rr.known ? (c.fl.value + c.fr.value + c.rl.value + c.rr.value) / 4 : null;

/**
 * One race's laps the fit can take (`teachesKey`: races only, Q5 A): clean (`cleanLap`: valid, no in- or out-lap, not
 * neutralised), outside the warm-up windows (`warmupWindow`), on a slick the association names, wear and fuel known
 * (values realism hid are skipped, C8), driven by a role that names a profile (`roles`: AI only, or both), dry
 * (`dryLap`). Every tyre and driver role the race names is kept, with data or none.
 */
export function measureRace(slice: DeepReadonly<SessionSlice>, teachesKey: string, roles: 'ai' | 'both'): RaceStat {
  if (!teaches(slice, teachesKey)) return [];
  const projection = slice.projection;
  const current = currentLaps(projection.laps as readonly LapRecord[]);
  // `dryLap` reads the laps only for cars on an inter or a wet: with none in the race it gets none, the same answer
  // without its pass over every lap per lap
  const anyWet = current.some((l) => l.actualCompound === ActualCompound.inter || l.actualCompound === ActualCompound.wet);
  // with one, the slice's membership source (its open car-driver spans too, C20, C26); without, a source of no laps,
  // not a copy of the projection: copying would read every list of it, C41
  const source = anyWet ? membershipSourceOf(slice) : ({ history: { laps: [] } } as unknown as ReturnType<typeof membershipSourceOf>);
  // each compound's slick profile, once per race (null: no role, or deferred)
  const slick = new Map<ActualCompound, ProfileId | null>();
  const slickOf = (c: ActualCompound): ProfileId | null => {
    if (!slick.has(c)) {
      const p = tyreProfileOf(slice, c);
      slick.set(c, p === null || deferred(p, CURVE_KEYS[0] as string) ? null : p);
    }
    return slick.get(c) as ProfileId | null;
  };
  const laps: FitLap[] = [];
  for (const l of current) {
    if (!cleanLap(l) || !l.fuelAtStartKg.known || !(l.lapTimeMs > 0)) continue;
    const tyre = slickOf(l.actualCompound);
    if (tyre === null) continue;
    const start = meanCorner(l.wearAtStartPct);
    const end = meanCorner(l.wearAtEndPct);
    if (start === null || end === null) continue;
    // without a car on an inter or a wet `dryLap` reads only the weather: the cheapest test first
    if (!anyWet && !dryLap(l, projection.weather, source)) continue;
    const who = roleAt(slice, l.carId, l.frame);
    if (who === null || (roles === 'ai' && who.role !== 'ai')) continue;
    if (warmupWindow(l, projection.stints)) continue;
    if (anyWet && !dryLap(l, projection.weather, source)) continue;
    laps.push({ car: l.carId, lap: l.lapNumber, ms: l.lapTimeMs, fuelKg: l.fuelAtStartKg.value, tyre, wearMid: (start + end) / 2, driver: who.profile, role: who.role });
  }
  const drivers = namedDrivers(slice).filter((d) => roles === 'both' || d.role === 'ai');
  return [{ ref: refOfSlice(slice), round: slice.round, weight: 1, track: slice.association.track, raceLength: slice.settings.raceLength, tyres: namedTyres(slice), drivers, laps }];
}

/** The statistic's algebra: concatenation; `subtract` removes the last sessions; `discount` scales each session's age weight. */
export const raceFamily = {
  empty: [] as RaceStat,
  combine: (a: RaceStat, b: RaceStat): RaceStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a: RaceStat, b: RaceStat): RaceStat => {
    if (b.length === 0) return a;
    if (b.length > a.length) throw new Error('tyre-pace: subtracting more sessions than the statistic holds');
    const head = a.slice(0, a.length - b.length);
    a.slice(a.length - b.length).forEach((s, i) => {
      if (JSON.stringify(s) !== JSON.stringify(b[i])) throw new Error('tyre-pace: subtracting a session that is not the last ones combined');
    });
    return head;
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// Huber's constants at the normal

export const HUBER_K = 1.345;

/** At the normal: `locVar` = E[ψ²] / E[ψ′]², the M-estimate's variance over the mean's. */
export const HUBER = (() => {
  const k = HUBER_K;
  const phi = Math.exp(-0.5 * k * k) / Math.sqrt(2 * Math.PI);
  const cdf = 0.5 * (1 + erf(k / Math.SQRT2));
  const inside = 2 * cdf - 1;
  const tail = 2 * (1 - cdf);
  const m2 = inside - 2 * k * phi;
  const psi2 = m2 + k * k * tail;
  return { locVar: psi2 / (inside * inside) };
})();

// ---------------------------------------------------------------------------------------------------------------------
// The design: lap effects (a diagonal block) and the rest (cars but the first, compounds but the first, the scales)

/** One lap's row: its lap effect's index, its other columns (index into the rest, value), its response, its noise scale. */
export type Row = { l: number; z: readonly (readonly [number, number])[]; y: number; sigma: number; lap: FitLap };

/**
 * The rows on flat arrays (what the normal equations read): per row its lap effect's index and its other columns
 * (indices into the rest, rising: car, compound offset, scale; row i's at `zj` / `zx` from `start[i]` to `start[i + 1]`).
 */
export type FlatRows = { nLaps: number; q: number; lap: Int32Array; start: Int32Array; zj: Int32Array; zx: Float64Array };

export type Design = {
  rows: Row[];
  nLaps: number;
  q: number;
  scaleIndex: ReadonlyMap<ProfileId, number>;
  tyreIndex: ReadonlyMap<ProfileId, number>;
  lapIndex: ReadonlyMap<number, number>;
  /** The rows on flat arrays, with each row's response and noise scale. */
  flat: FlatRows;
  y: Float64Array;
  sigma: Float64Array;
};

export const sortedUnique = <T>(xs: readonly T[]): T[] => [...new Set(xs)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** The design of `laps` with the stated loss `stated(lap)` and the noise scale `sigma(lap)` of each. */
export function designOf(laps: readonly FitLap[], stated: (l: FitLap) => number, sigma: (l: FitLap) => number, y: (l: FitLap) => number): Design {
  const lapNumbers = sortedUnique(laps.map((l) => l.lap));
  const cars = sortedUnique(laps.map((l) => l.car));
  const tyres = sortedUnique(laps.map((l) => l.tyre));
  const lapIndex = new Map(lapNumbers.map((n, i) => [n, i]));
  const carIndex = new Map(cars.slice(1).map((c, i) => [c, i]));
  const tyreIndex = new Map(tyres.slice(1).map((t, i) => [t, cars.length - 1 + i]));
  const scaleIndex = new Map(tyres.map((t, i) => [t, cars.length - 1 + tyres.length - 1 + i]));
  const q = cars.length - 1 + 2 * tyres.length - 1;
  const rows = laps.map((l): Row => {
    const z: [number, number][] = [];
    const c = carIndex.get(l.car);
    if (c !== undefined) z.push([c, 1]);
    const t = tyreIndex.get(l.tyre);
    if (t !== undefined) z.push([t, 1]);
    z.push([scaleIndex.get(l.tyre) as number, stated(l)]);
    return { l: lapIndex.get(l.lap) as number, z, y: y(l), sigma: sigma(l), lap: l };
  });
  const start = new Int32Array(rows.length + 1);
  rows.forEach((r, i) => (start[i + 1] = (start[i] as number) + r.z.length));
  const flat: FlatRows = {
    nLaps: lapNumbers.length,
    q,
    lap: Int32Array.from(rows, (r) => r.l),
    start,
    zj: Int32Array.from(rows.flatMap((r) => r.z.map(([j]) => j))),
    zx: Float64Array.from(rows.flatMap((r) => r.z.map(([, x]) => x))),
  };
  return { rows, nLaps: lapNumbers.length, q, scaleIndex, tyreIndex, lapIndex, flat, y: Float64Array.from(rows, (r) => r.y), sigma: Float64Array.from(rows, (r) => r.sigma) };
}

/**
 * The sweep inverse of a symmetric non-negative definite matrix; a direction without information (pivot ≤ tol) is
 * dropped (its row and column 0). `logDet` = the log of the product of the kept pivots (the determinant on the kept
 * directions). `scale`: the largest diagonal the pivots are judged against (default `m`'s own; a Schur complement's
 * sweep passes the whole matrix's, so its directions are kept or dropped as a sweep of the whole would).
 */
export function sweepInverse(m: number[][], scale0?: number): { inv: number[][]; free: boolean[]; logDet: number } {
  const n = m.length;
  const a = new Float64Array(n * n);
  m.forEach((r, i) => r.forEach((v, j) => (a[i * n + j] = v)));
  const { free, logDet } = sweepFlat(a, n, scale0);
  const inv = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => a[i * n + j] as number));
  return { inv, free, logDet };
}

/**
 * `sweepInverse` in place on a row-major n × n matrix `a`: `a` becomes the inverse on the kept directions (0 on the
 * dropped ones' rows and columns).
 */
export function sweepFlat(a: Float64Array, n: number, scale0?: number): { free: boolean[]; logDet: number } {
  const free = new Array<boolean>(n).fill(false);
  let scale = scale0 ?? 1e-300;
  if (scale0 === undefined) for (let i = 0; i < n; i++) scale = Math.max(scale, Math.abs(a[i * n + i] as number));
  let logDet = 0;
  for (let k = 0; k < n; k++) {
    const rk = k * n;
    const d = a[rk + k] as number;
    if (!(d > 1e-11 * scale)) continue;
    free[k] = true;
    logDet += Math.log(d);
    for (let i = 0; i < n; i++) {
      if (i === k) continue;
      const ri = i * n;
      const f = (a[ri + k] as number) / d;
      if (f === 0) continue;
      // every column, k's too (it becomes f below)
      for (let j = 0; j < n; j++) a[ri + j] = (a[ri + j] as number) - f * (a[rk + j] as number);
      a[ri + k] = f;
    }
    for (let j = 0; j < n; j++) a[rk + j] = (a[rk + j] as number) / d;
    a[rk + k] = -1 / d;
  }
  // the sweep leaves −A⁻¹ on the swept block
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) a[i * n + j] = free[i] && free[j] ? -(a[i * n + j] as number) : 0;
  return { free, logDet };
}

// ---------------------------------------------------------------------------------------------------------------------
// The normal equations with the lap effects eliminated (the Huber fit's and the REML fit's one implementation)

/** The normal matrix Xᵀ W X's sums: D_l (the lap block's diagonal), C (lap × rest, row-major), E's upper triangle (q × q, row-major). */
export type Gram = { dl: Float64Array; C: Float64Array; e: Float64Array };

const copyGram = (g: Gram): Gram => ({ dl: g.dl.slice(), C: g.C.slice(), e: g.e.slice() });

/** `from`'s sums copied into `to` (same sizes). */
const copyGramInto = (from: Gram, to: Gram): Gram => {
  to.dl.set(from.dl);
  to.C.set(from.C);
  to.e.set(from.e);
  return to;
};

/** Adds `sign` × w_i x_i x_iᵀ of the rows `rows` (default every row) of `f` to `g` (the sums are linear in the rows). */
export function addRows(g: Gram, f: FlatRows, w: Float64Array, sign: number, rows?: readonly number[]): void {
  const { q, lap, start, zj, zx } = f;
  const { dl, C, e } = g;
  const n = rows === undefined ? lap.length : rows.length;
  for (let r = 0; r < n; r++) {
    const i = rows === undefined ? r : (rows[r] as number);
    const wi = sign * (w[i] as number);
    if (wi === 0) continue;
    const l = lap[i] as number;
    const to = start[i + 1] as number;
    dl[l] = (dl[l] as number) + wi;
    // a row's columns rise (car, compound offset, scale): E's upper triangle
    for (let m = start[i] as number; m < to; m++) {
      const j = zj[m] as number;
      const x = wi * (zx[m] as number);
      C[l * q + j] = (C[l * q + j] as number) + x;
      for (let m2 = m; m2 < to; m2++) e[j * q + (zj[m2] as number)] = (e[j * q + (zj[m2] as number)] as number) + x * (zx[m2] as number);
    }
  }
}

/**
 * Replaces in `g` the rows `rows` of `from` at the weights `w0` by the same rows of `to` at `w1` (`from` and `to` share
 * their rows' columns, `zj`; their values `zx` may differ).
 */
export function replaceRows(g: Gram, from: FlatRows, w0: Float64Array, to: FlatRows, w1: Float64Array, rows: readonly number[]): void {
  const { q, lap, start, zj } = from;
  const x0 = from.zx;
  const x1 = to.zx;
  const { dl, C, e } = g;
  for (const i of rows) {
    const a = w0[i] as number;
    const b = w1[i] as number;
    const l = lap[i] as number;
    const to_ = start[i + 1] as number;
    dl[l] = (dl[l] as number) + b - a;
    for (let m = start[i] as number; m < to_; m++) {
      const j = zj[m] as number;
      const p = a * (x0[m] as number);
      const r = b * (x1[m] as number);
      C[l * q + j] = (C[l * q + j] as number) + r - p;
      for (let m2 = m; m2 < to_; m2++) {
        const k = j * q + (zj[m2] as number);
        e[k] = (e[k] as number) + r * (x1[m2] as number) - p * (x0[m2] as number);
      }
    }
  }
}

const emptyGram = (f: FlatRows): Gram => ({ dl: new Float64Array(f.nLaps), C: new Float64Array(f.nLaps * f.q), e: new Float64Array(f.q * f.q) });

/** Xᵀ W X of the rows `f` at the weights `w`. */
export function gramAt(f: FlatRows, w: Float64Array): Gram {
  const g = emptyGram(f);
  addRows(g, f, w, 1);
  return g;
}

/** The normal equations' buffers of `normalAt`. */
export type Normal = { gram: Gram; bl: Float64Array; br: Float64Array };

/** Buffers for `normalAt` on the rows `f`. */
export const normalBuffers = (f: FlatRows): Normal => ({ gram: emptyGram(f), bl: new Float64Array(f.nLaps), br: new Float64Array(f.q) });

/**
 * The normal equations of the rows `f` at the weights `w`: Xᵀ W X and Xᵀ W y (its lap part and its rest), in one pass.
 * `into`: the buffers written to (zeroed first; default new ones).
 */
export function normalAt(f: FlatRows, w: Float64Array, y: Float64Array, into?: Normal): Normal {
  const { q, lap, start, zj, zx } = f;
  const out = into ?? normalBuffers(f);
  if (into !== undefined) {
    into.gram.dl.fill(0);
    into.gram.C.fill(0);
    into.gram.e.fill(0);
    into.bl.fill(0);
    into.br.fill(0);
  }
  const { gram, bl, br } = out;
  const { dl, C, e } = gram;
  for (let i = 0; i < lap.length; i++) {
    const wi = w[i] as number;
    if (wi === 0) continue;
    const l = lap[i] as number;
    const yi = y[i] as number;
    const to = start[i + 1] as number;
    dl[l] = (dl[l] as number) + wi;
    bl[l] = (bl[l] as number) + wi * yi;
    // a row's columns rise (car, compound offset, scale): E's upper triangle
    const lq = l * q;
    for (let m = start[i] as number; m < to; m++) {
      const j = zj[m] as number;
      const jq = j * q;
      const x = wi * (zx[m] as number);
      C[lq + j] = (C[lq + j] as number) + x;
      br[j] = (br[j] as number) + x * yi;
      for (let m2 = m; m2 < to; m2++) {
        const k = jq + (zj[m2] as number);
        e[k] = (e[k] as number) + x * (zx[m2] as number);
      }
    }
  }
  return out;
}

/** Xᵀ b of the rows `f` (b per row): its lap part and its rest. */
export function rhsAt(f: FlatRows, b: Float64Array): { bl: Float64Array; br: Float64Array } {
  const bl = new Float64Array(f.nLaps);
  const br = new Float64Array(f.q);
  for (let i = 0; i < f.lap.length; i++) {
    const x = b[i] as number;
    if (x === 0) continue;
    bl[f.lap[i] as number] = (bl[f.lap[i] as number] as number) + x;
    for (let m = f.start[i] as number; m < (f.start[i + 1] as number); m++) br[f.zj[m] as number] = (br[f.zj[m] as number] as number) + x * (f.zx[m] as number);
  }
  return { bl, br };
}

/**
 * The normal equations with the lap effects eliminated: D_l, C, u_l = C_l / D_l (0 on a lap without weight), S⁻¹ of
 * S = E − Σ_l C_l C_lᵀ / D_l (row-major q × q; a direction without information dropped, `sweepFlat`), S's kept
 * directions and log Π_l D_l + log |S| (on the kept directions).
 */
export type Eliminated = { dl: Float64Array; C: Float64Array; u: Float64Array; sInv: Float64Array; free: boolean[]; logDet: number };

/**
 * `g`'s lap effects eliminated (its E becomes S⁻¹ in place). `scale`: the largest diagonal S's pivots are judged
 * against (default S's own; the REML fit passes the whole matrix's, so its directions are kept or dropped as a sweep of
 * the whole would). `into`: the buffer u is written to (nLaps × q; default a new one).
 */
export function eliminate(g: Gram, nLaps: number, q: number, scale?: number, into?: Float64Array): Eliminated {
  const { dl, C, e } = g;
  const u = into === undefined ? new Float64Array(nLaps * q) : into.fill(0);
  let logDet = 0;
  for (let l = 0; l < nLaps; l++) {
    const dll = dl[l] as number;
    if (!(dll > 0)) continue;
    const lq = l * q;
    logDet += Math.log(dll);
    for (let j = 0; j < q; j++) u[lq + j] = (C[lq + j] as number) / dll;
    // S is symmetric: its upper triangle, then mirrored
    for (let j = 0; j < q; j++) {
      const f = u[lq + j] as number;
      if (f === 0) continue;
      const jq = j * q;
      for (let k = j; k < q; k++) e[jq + k] = (e[jq + k] as number) - f * (C[lq + k] as number);
    }
  }
  for (let j = 0; j < q; j++) for (let k = j + 1; k < q; k++) e[k * q + j] = e[j * q + k] as number;
  const sw = sweepFlat(e, q, scale);
  return { dl, C, u, sInv: e, free: sw.free, logDet: logDet + sw.logDet };
}

/**
 * The solve of the eliminated normal equations for the right-hand side `(bl, br)`: θ, the lap effects first, then the
 * rest. `into`: the buffers θ (nLaps + q) and the rest's right-hand side (q) are written to (default new ones).
 */
export function solveEliminated(
  el: Eliminated,
  nLaps: number,
  q: number,
  bl: Float64Array,
  br: Float64Array,
  into?: { theta: Float64Array; rhs: Float64Array },
): Float64Array {
  // rest = S⁻¹ (b_r − Σ_l u_l b_l); β_l = (b_l − C_l · rest) / D_l
  const rhs = into === undefined ? br.slice() : into.rhs;
  if (into !== undefined) rhs.set(br);
  for (let l = 0; l < nLaps; l++) {
    const bll = bl[l] as number;
    if (bll === 0) continue;
    for (let j = 0; j < q; j++) rhs[j] = (rhs[j] as number) - (el.u[l * q + j] as number) * bll;
  }
  const theta = into === undefined ? new Float64Array(nLaps + q) : into.theta.fill(0);
  for (let j = 0; j < q; j++) {
    let s = 0;
    for (let k = 0; k < q; k++) s += (el.sInv[j * q + k] as number) * (rhs[k] as number);
    theta[nLaps + j] = s;
  }
  for (let l = 0; l < nLaps; l++) {
    const dll = el.dl[l] as number;
    if (!(dll > 0)) continue;
    let cr = 0;
    for (let j = 0; j < q; j++) cr += (el.C[l * q + j] as number) * (theta[nLaps + j] as number);
    theta[l] = ((bl[l] as number) - cr) / dll;
  }
  return theta;
}

/** x_i · θ of every row. */
export function fittedAt(f: FlatRows, theta: Float64Array): Float64Array {
  const out = new Float64Array(f.lap.length);
  for (let i = 0; i < f.lap.length; i++) {
    let s = theta[f.lap[i] as number] as number;
    for (let m = f.start[i] as number; m < (f.start[i + 1] as number); m++) s += (f.zx[m] as number) * (theta[f.nLaps + (f.zj[m] as number)] as number);
    out[i] = s;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Huber's M-estimate

const MAX_ITERATIONS = 500;
/** The fit has converged when no fitted lap time moves by more than this (ms). */
const FIT_TOLERANCE_MS = 1e-9;

const huberWeight = (u: number): number => (Math.abs(u) <= HUBER_K ? 1 : HUBER_K / Math.abs(u));

/** The weighted least-squares solve at weights `w`: θ and the eliminated equations. */
const wlsAt = (f: FlatRows, w: Float64Array, y: Float64Array): { theta: Float64Array; el: Eliminated } => {
  const { gram, bl, br } = normalAt(f, w, y);
  const el = eliminate(gram, f.nLaps, f.q);
  return { theta: solveEliminated(el, f.nLaps, f.q, bl, br), el };
};

/** Huber's M-estimate at the rows' fixed scales by IRLS to convergence: θ, the fitted lap times, the last solve's kept directions. */
function irls(f: FlatRows, y: Float64Array, sigma: Float64Array): { theta: Float64Array; fit: Float64Array; free: boolean[] } {
  const n = f.lap.length;
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 1 / ((sigma[i] as number) * (sigma[i] as number));
  let sol = wlsAt(f, w, y);
  let fit = fittedAt(f, sol.theta);
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    for (let i = 0; i < n; i++) {
      const si = sigma[i] as number;
      w[i] = huberWeight(((y[i] as number) - (fit[i] as number)) / si) / (si * si);
    }
    sol = wlsAt(f, w, y);
    const next = fittedAt(f, sol.theta);
    // converged when no fitted lap time moves (ms)
    let change = 0;
    for (let i = 0; i < n; i++) change = Math.max(change, Math.abs((next[i] as number) - (fit[i] as number)));
    fit = next;
    if (change <= FIT_TOLERANCE_MS) break;
  }
  return { theta: sol.theta, fit, free: sol.el.free };
}

/** Whether each row lies inside Huber's cutoff at the fitted times `fit`. */
const insideOf = (y: Float64Array, sigma: Float64Array, fit: Float64Array): Uint8Array => {
  const out = new Uint8Array(y.length);
  for (let i = 0; i < y.length; i++) out[i] = Math.abs(((y[i] as number) - (fit[i] as number)) / (sigma[i] as number)) <= HUBER_K ? 1 : 0;
  return out;
};

type Score = { inside: Uint8Array; bl: Float64Array; br: Float64Array };

/**
 * At θ: each row's side of the cutoff and the estimating equation g = Σ ψ(u_i) / σ_i x_i (its lap part and its rest),
 * written to `into`.
 */
function scoreAt(f: FlatRows, y: Float64Array, sigma: Float64Array, theta: Float64Array, into: Score): Score {
  const { nLaps, lap, start, zj, zx } = f;
  const n = y.length;
  const inside = into.inside.fill(0);
  const bl = into.bl.fill(0);
  const br = into.br.fill(0);
  for (let i = 0; i < n; i++) {
    const from = start[i] as number;
    const to = start[i + 1] as number;
    let fit = theta[lap[i] as number] as number;
    for (let m = from; m < to; m++) fit += (zx[m] as number) * (theta[nLaps + (zj[m] as number)] as number);
    const s = sigma[i] as number;
    const u = ((y[i] as number) - fit) / s;
    const p = (u > HUBER_K ? HUBER_K : u < -HUBER_K ? -HUBER_K : u) / s;
    if (Math.abs(u) <= HUBER_K) inside[i] = 1;
    if (p === 0) continue;
    bl[lap[i] as number] = (bl[lap[i] as number] as number) + p;
    for (let m = from; m < to; m++) br[zj[m] as number] = (br[zj[m] as number] as number) + p * (zx[m] as number);
  }
  return { inside, bl, br };
}

/**
 * A bound on the most a step δ moves a fitted lap time (max_i |x_i · δ| ≤ max_l |δ_l| + Σ_j max_i |x_ij| |δ_j|,
 * `colMax`): a fit stopped once it is within the tolerance has moved no fitted time by more.
 */
function stepBound(nLaps: number, delta: Float64Array, colMax: Float64Array): number {
  let laps = 0;
  for (let l = 0; l < nLaps; l++) laps = Math.max(laps, Math.abs(delta[l] as number));
  let bound = laps;
  for (let j = 0; j < colMax.length; j++) bound += (colMax[j] as number) * Math.abs(delta[nLaps + j] as number);
  return bound;
}

/** max_i |x_ij| of each rest column j (written to `into`, default a new buffer). */
function colMaxOf(f: FlatRows, into?: Float64Array): Float64Array {
  const out = into === undefined ? new Float64Array(f.q) : into.fill(0);
  for (let m = 0; m < f.zj.length; m++) out[f.zj[m] as number] = Math.max(out[f.zj[m] as number] as number, Math.abs(f.zx[m] as number));
  return out;
}

/** The weights ψ′ / σ²: 1 / σ² inside the cutoff, 0 outside (written to `into`, default a new buffer). */
const derivativeWeights = (sigma: Float64Array, inside: Uint8Array, into?: Float64Array): Float64Array => {
  const wd = into ?? new Float64Array(sigma.length);
  for (let i = 0; i < sigma.length; i++) wd[i] = inside[i] === 1 ? 1 / ((sigma[i] as number) * (sigma[i] as number)) : 0;
  return wd;
};


// ---------------------------------------------------------------------------------------------------------------------
// loss-scale's fit: each compound's scale at the learned lap noise, with its sensitivities

/**
 * The reads of one race: each compound's learned curve, each driver's learned lap noise (R84: field × factor, with its
 * sensitivities to the values it reads), the track's learned fuel effect.
 */
export type ScaleReads = {
  curve: (tyre: ProfileId) => LossCurveMs | null;
  sigma: (driver: ProfileId) => { value: number; sensitivities: Record<ValueRef, number> } | null;
  /** `sigma`'s value alone, where the reader has it without the sensitivities (what a secant's point reads); absent: `sigma`'s. */
  noise?: (driver: ProfileId) => number | null;
  gamma: number;
  gammaKey: EntryKey;
};

/** `ScaleReads` read once each, the noise's value alone included. */
type OnceReads = ScaleReads & { noise: (driver: ProfileId) => number | null };

/** One compound's scale in one race: its value, variance, degrees of freedom and `∂s / ∂` each read value. */
export type ScaleObs = { value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> };

/** The unit curve's basis at `wearPct`: `∂ lossCurveAtMs / ∂ knot_j` (the curve is linear in its knots). */
export const curveBasis = (wearPct: number): number[] =>
  CURVE_KEYS.map((_, j) => lossCurveAtMs(CURVE_KEYS.map((__, k) => (k === j ? 1 : 0)) as unknown as LossCurveMs, wearPct));

/**
 * The race's fit at the learned noise (`loss-scale`): per compound with an identified scale its value, its variance
 * (the M-estimate's at the read noise, `HUBER.locVar` × (Xᵀ W X)⁻¹ with W = 1/σ²) and its sensitivities by implicit
 * differentiation of Huber's estimating equation (math §8.1): to each knot of each compound's curve, to each driver's
 * lap noise, to the fuel effect.
 */
export const fitScales = (race: RaceSession, reads: ScaleReads): Map<ProfileId, ScaleObs> => scaleFit(race, reads).obs;

/** A race's scale fit (`fitScales`) and its fit at moved reads (`at`, a secant's point): each compound's scale. */
export type ScaleFit = { obs: Map<ProfileId, ScaleObs>; at: (reads: ScaleReads) => Map<ProfileId, number> };

/** `reads` with each compound's curve and each driver's noise read once. */
const readsOnce = (reads: ScaleReads): OnceReads => {
  const curves = new Map<ProfileId, LossCurveMs | null>();
  const sigmas = new Map<ProfileId, ReturnType<ScaleReads['sigma']>>();
  const noises = new Map<ProfileId, number | null>();
  const sigma = (driver: ProfileId): ReturnType<ScaleReads['sigma']> => {
    if (!sigmas.has(driver)) sigmas.set(driver, reads.sigma(driver));
    return sigmas.get(driver) as ReturnType<ScaleReads['sigma']>;
  };
  return {
    ...reads,
    curve: (tyre) => {
      if (!curves.has(tyre)) curves.set(tyre, reads.curve(tyre));
      return curves.get(tyre) as LossCurveMs | null;
    },
    sigma,
    noise: (driver) => {
      if (!noises.has(driver)) noises.set(driver, reads.noise === undefined ? (sigma(driver)?.value ?? null) : reads.noise(driver));
      return noises.get(driver) as number | null;
    },
  };
};

/** The race's laps the fit takes at `reads`: AI-driven, on a compound with a curve, by a driver with a lap noise. */
const lapsAt = (race: RaceSession, reads: OnceReads): FitLap[] => race.laps.filter((l) => l.role === 'ai' && reads.curve(l.tyre) !== null && reads.noise(l.driver) !== null);

type Solved = { laps: FitLap[]; d: Design; theta: Float64Array; fit: Float64Array; free: boolean[]; bw: Eliminated };

/** The fit at `reads`: its laps, design, Huber solution (θ, fitted times, kept directions), the eliminated equations at W = 1/σ². */
function solveScales(race: RaceSession, reads: OnceReads): Solved | null {
  const laps = lapsAt(race, reads);
  if (laps.length === 0) return null;
  const d = designOf(
    laps,
    (l) => lossCurveAtMs(reads.curve(l.tyre) as LossCurveMs, l.wearMid),
    (l) => reads.noise(l.driver) as number,
    (l) => l.ms - reads.gamma * l.fuelKg,
  );
  const { theta, fit, free } = irls(d.flat, d.y, d.sigma);
  const w = derivativeWeights(d.sigma, new Uint8Array(laps.length).fill(1));
  return { laps, d, theta, fit, free, bw: eliminate(gramAt(d.flat, w), d.nLaps, d.q) };
}

/** Each compound with an identified scale: its value and variance (the M-estimate's at the read noise, `HUBER.locVar` × (Xᵀ W X)⁻¹, W = 1/σ²). */
function scalesOf({ d, theta, bw }: Solved): Map<ProfileId, { value: number; variance: number }> {
  const out = new Map<ProfileId, { value: number; variance: number }>();
  for (const [tyre, j] of d.scaleIndex) {
    const s = theta[d.nLaps + j] as number;
    const v = HUBER.locVar * ((bw.sInv[j * d.q + j] as number) || 0);
    if (v > 0 && Number.isFinite(s)) out.set(tyre, { value: s, variance: v });
  }
  return out;
}

/** Each compound's scale of a cold fit (no sensitivities): a secant's point whose warm start does not hold. */
function coldScales(race: RaceSession, reads: ScaleReads): Map<ProfileId, number> {
  const r = solveScales(race, readsOnce(reads));
  return r === null ? new Map() : new Map([...scalesOf(r)].map(([tyre, o]) => [tyre, o.value]));
}

/**
 * `fitScales` with the fit at moved reads (`at`, a secant's point; math §8.1, R18), warm-started from the base's
 * solution (`warmScales`).
 */
export function scaleFit(race: RaceSession, read: ScaleReads): ScaleFit {
  const reads = readsOnce(read);
  const out = new Map<ProfileId, ScaleObs>();
  const solved = solveScales(race, reads);
  if (solved === null) return { obs: out, at: (r) => coldScales(race, r) };
  const { laps, d, theta, fit } = solved;
  const f = d.flat;
  const n = d.rows.length;
  const p = n - (d.nLaps + d.q);
  for (const [tyre, o] of scalesOf(solved)) out.set(tyre, { ...o, df: Math.max(1, p), sensitivities: {} });
  // the derivative's matrix: Huber's ψ′ / σ² (inside the cutoff)
  const inside = insideOf(d.y, d.sigma, fit);
  const wd = derivativeWeights(d.sigma, inside);
  const gram = gramAt(f, wd);
  const bd = eliminate(copyGram(gram), d.nLaps, d.q);
  const ai = race.laps.filter((l) => l.role === 'ai');
  const rowsBy = (key: (l: FitLap) => ProfileId): Map<ProfileId, number[]> => {
    const m = new Map<ProfileId, number[]>();
    d.rows.forEach((r, i) => {
      const k = key(r.lap);
      if (!m.has(k)) m.set(k, []);
      (m.get(k) as number[]).push(i);
    });
    return m;
  };
  const base: Base = {
    race,
    reads,
    solved,
    inside,
    wd,
    gram,
    bd,
    colMax: colMaxOf(f),
    compounds: [...out.keys()],
    aiTyres: sortedUnique(ai.map((l) => l.tyre)),
    aiDrivers: sortedUnique(ai.map((l) => l.driver)),
    rowsOfTyre: rowsBy((l) => l.tyre),
    rowsOfDriver: rowsBy((l) => l.driver),
    basis: d.rows.map((r) => curveBasis(r.lap.wearMid)),
    dKnot: new Map(),
    dSigma: new Map(),
    dGamma: null,
  };
  const at = (r: ScaleReads): Map<ProfileId, number> => warmScales(base, r);
  if (out.size === 0) return { obs: out, at };
  const resid = new Float64Array(n);
  for (let i = 0; i < n; i++) resid[i] = (d.y[i] as number) - (fit[i] as number);
  const psiOver = (i: number): number => Math.max(-HUBER_K, Math.min(HUBER_K, (resid[i] as number) / (d.sigma[i] as number))) / (d.sigma[i] as number);
  // dθ for a perturbation of the estimating equation g = Σ ψ(u_i)/σ_i x_i: ∂g/∂p = Xᵀ b (+ `extra` on the rest)
  const dThetaOf = (b: Float64Array, extra?: Float64Array): Float64Array => {
    const g = rhsAt(f, b);
    if (extra !== undefined) for (let j = 0; j < d.q; j++) g.br[j] = (g.br[j] as number) + (extra[j] as number);
    return solveEliminated(bd, d.nLaps, d.q, g.bl, g.br);
  };
  // `by`: each read value `ref` the perturbed input moves with, and how much (a driver's σ = field × factor, R84); the
  // sensitivities add up (the field is every driver's)
  const addSens = (by: Readonly<Record<ValueRef, number>>, dt: Float64Array): void => {
    for (const [tyre, j] of d.scaleIndex) {
      const o = out.get(tyre);
      if (o === undefined) continue;
      for (const [ref, k] of Object.entries(by) as [ValueRef, number][]) {
        const x = (dt[d.nLaps + j] as number) * k;
        if (x !== 0 && Number.isFinite(x)) o.sensitivities[ref] = (o.sensitivities[ref] ?? 0) + x;
      }
    }
  };
  // ∂g/∂(knot j of compound k): −ψ′/σ² s_k B_j x_i + ψ(u_i)/σ_i B_j e_{s_k}, over compound k's laps
  const { basis } = base;
  for (const [tyre, sj] of d.scaleIndex) {
    const sk = theta[d.nLaps + sj] as number;
    CURVE_KEYS.forEach((key, kj) => {
      const b = new Float64Array(n);
      const extra = new Float64Array(d.q);
      let any = false;
      d.rows.forEach((r, i) => {
        if (r.lap.tyre !== tyre) return;
        const bj = (basis[i] as number[])[kj] as number;
        if (bj === 0) return;
        any = true;
        b[i] = -(wd[i] as number) * sk * bj;
        extra[sj] = (extra[sj] as number) + psiOver(i) * bj;
      });
      if (!any) return;
      const dt = dThetaOf(b, extra);
      if (!base.dKnot.has(tyre)) base.dKnot.set(tyre, []);
      (base.dKnot.get(tyre) as Float64Array[])[kj] = dt;
      addSens({ [refOf(tyre, key)]: 1 }, dt);
    });
  }
  // ∂g/∂σ_d: inside −2 r/σ³, outside −k sign(r)/σ², over driver d's laps; σ_d's own reads by the chain rule
  for (const driver of sortedUnique(laps.map((l) => l.driver))) {
    const b = new Float64Array(n);
    d.rows.forEach((r, i) => {
      if (r.lap.driver !== driver) return;
      const res = resid[i] as number;
      const s = d.sigma[i] as number;
      b[i] = inside[i] === 1 ? (-2 * res) / s ** 3 : (-HUBER_K * Math.sign(res)) / (s * s);
    });
    const dt = dThetaOf(b);
    base.dSigma.set(driver, dt);
    addSens((reads.sigma(driver) as { sensitivities: Record<ValueRef, number> }).sensitivities, dt);
  }
  // ∂g/∂γ: −ψ′/σ² fuel_i x_i
  const b = new Float64Array(n);
  d.rows.forEach((r, i) => (b[i] = -(wd[i] as number) * r.lap.fuelKg));
  base.dGamma = dThetaOf(b);
  addSens({ [refOf(race.track, reads.gammaKey)]: 1 }, base.dGamma);
  return { obs: out, at };
}

/**
 * What a secant's point starts from: the base fit's reads and solution, its rows' sides of the cutoff, its derivative
 * matrix (its weights, its sums, eliminated), its compounds; dθ per unit move of each knot (per compound, by knot
 * index), each driver's noise, the fuel effect.
 */
type Base = {
  race: RaceSession;
  reads: OnceReads;
  solved: Solved;
  inside: Uint8Array;
  wd: Float64Array;
  gram: Gram;
  bd: Eliminated;
  /** max_i |x_ij| of each rest column (`stepBound`). */
  colMax: Float64Array;
  compounds: readonly ProfileId[];
  /** The compounds and drivers of the race's AI laps (which of its laps enter), each fitted compound's and driver's rows. */
  aiTyres: readonly ProfileId[];
  aiDrivers: readonly ProfileId[];
  rowsOfTyre: ReadonlyMap<ProfileId, readonly number[]>;
  rowsOfDriver: ReadonlyMap<ProfileId, readonly number[]>;
  /** Each row's curve basis (`curveBasis` at its wear): the stated loss is linear in the knots. */
  basis: readonly (readonly number[])[];
  dKnot: Map<ProfileId, Float64Array[]>;
  dSigma: Map<ProfileId, Float64Array>;
  dGamma: Float64Array | null;
  /** The points' buffers, made by the first point. */
  work?: Work;
};

/**
 * A secant point's buffers, shared by every point of one base (one point at a time): θ, the moved rows' marks, the
 * moved design values, noise and responses, the column maxima, the sides (two: the derivative's and the score's), the
 * score, the derivative's weights, sums and eliminated u, the solve's.
 */
type Work = {
  theta: Float64Array;
  marked: Uint8Array;
  zx: Float64Array;
  sigma: Float64Array;
  y: Float64Array;
  colMax: Float64Array;
  sides: readonly [Uint8Array, Uint8Array];
  bl: Float64Array;
  br: Float64Array;
  wd: Float64Array;
  gram: Gram;
  u: Float64Array;
  solve: { theta: Float64Array; rhs: Float64Array };
};

const workOf = (f: FlatRows): Work => {
  const n = f.lap.length;
  return {
    theta: new Float64Array(f.nLaps + f.q),
    marked: new Uint8Array(n),
    zx: new Float64Array(f.zx.length),
    sigma: new Float64Array(n),
    y: new Float64Array(n),
    colMax: new Float64Array(f.q),
    sides: [new Uint8Array(n), new Uint8Array(n)],
    bl: new Float64Array(f.nLaps),
    br: new Float64Array(f.q),
    wd: new Float64Array(n),
    gram: emptyGram(f),
    u: new Float64Array(f.nLaps * f.q),
    solve: { theta: new Float64Array(f.nLaps + f.q), rhs: new Float64Array(f.q) },
  };
};

const sameCurve = (a: LossCurveMs, b: LossCurveMs): boolean => a.every((x, k) => x === b[k]);

const sameSides = (a: Uint8Array, b: Uint8Array): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/**
 * The fit at `read` (a secant's point), warm-started from the base's solution: the moved compounds' rows at their
 * stated loss under the moved curve, the moved drivers' rows at their moved noise, the responses at the moved fuel
 * effect; then Newton on Huber's estimating equation g(θ) = Σ ψ(u_i) / σ_i x_i from the base's θ moved by its
 * derivatives in the moved inputs (the base's implicit differentiation; g is piecewise linear: Newton is exact once
 * the rows' sides of the cutoff are right), its derivative matrix the base's while the
 * design, the noise and the sides are, to the base fit's tolerance (no fitted lap time moved by more). The point keeps
 * the base's compounds. Cold where the laps that enter change, the derivative matrix leaves a lap without weight or
 * keeps other directions than the base fit, or the steps do not shrink.
 */
function warmScales(base: Base, read: ScaleReads): Map<ProfileId, number> {
  const reads = readsOnce(read);
  const { race, solved } = base;
  const { d } = solved;
  const f0 = d.flat;
  // the same laps enter: an AI lap enters by its compound's curve and its driver's noise
  if (base.aiTyres.some((t) => (reads.curve(t) === null) !== (base.reads.curve(t) === null))) return coldScales(race, read);
  if (base.aiDrivers.some((dr) => (reads.noise(dr) === null) !== (base.reads.noise(dr) === null))) return coldScales(race, read);
  base.work ??= workOf(f0);
  const work = base.work;
  // the predictor: the base's θ moved by its derivatives in each moved input
  const { theta } = work;
  theta.set(solved.theta);
  const predict = (dt: Float64Array | null | undefined, by: number): void => {
    if (dt !== null && dt !== undefined) for (let k = 0; k < theta.length; k++) theta[k] = (theta[k] as number) + by * (dt[k] as number);
  };
  // the rows whose design or noise the point moves (the derivative's sums move by theirs alone)
  const movedRows: number[] = [];
  const marked = work.marked.fill(0);
  const mark = (rows: readonly number[]): void => {
    for (const i of rows) {
      if (marked[i] !== 0) continue;
      marked[i] = 1;
      movedRows.push(i);
    }
  };
  // a row's scale column is its last; the stated loss moves by each moved knot's move times the row's basis
  let zx = f0.zx;
  for (const [tyre, rows] of base.rowsOfTyre) {
    const curve = reads.curve(tyre) as LossCurveMs;
    const was = base.reads.curve(tyre) as LossCurveMs;
    if (sameCurve(curve, was)) continue;
    if (zx === f0.zx) (zx = work.zx).set(f0.zx);
    const dKnot = base.dKnot.get(tyre);
    curve.forEach((x, kj) => {
      const by = x - (was[kj] as number);
      if (by === 0) return;
      for (const i of rows) {
        const m = (f0.start[i + 1] as number) - 1;
        zx[m] = (zx[m] as number) + by * ((base.basis[i] as number[])[kj] as number);
      }
      predict(dKnot?.[kj], by);
    });
    mark(rows);
  }
  let sigma = d.sigma;
  for (const [driver, rows] of base.rowsOfDriver) {
    const s = reads.noise(driver) as number;
    const was = base.reads.noise(driver) as number;
    if (s === was) continue;
    if (sigma === d.sigma) (sigma = work.sigma).set(d.sigma);
    for (const i of rows) sigma[i] = s;
    predict(base.dSigma.get(driver), s - was);
    mark(rows);
  }
  let y = d.y;
  if (reads.gamma !== base.reads.gamma) {
    y = work.y;
    for (let i = 0; i < y.length; i++) y[i] = (d.rows[i] as Row).lap.ms - reads.gamma * (d.rows[i] as Row).lap.fuelKg;
    predict(base.dGamma, reads.gamma - base.reads.gamma);
  }
  const f: FlatRows = zx === f0.zx ? f0 : { ...f0, zx };
  /**
   * The derivative matrix at the sides `inside`: the base's sums moved by the rows that differ from the base's (moved
   * or on the other side of the cutoff) while they are fewer than half, else summed anew; eliminated.
   */
  const derivative = (inside: Uint8Array): Eliminated => {
    const rows = [...movedRows];
    for (let i = 0; i < inside.length; i++) if (inside[i] !== base.inside[i] && marked[i] === 0) rows.push(i);
    if (rows.length === 0) return base.bd;    const wd = derivativeWeights(sigma, inside, work.wd);
    const gram = copyGramInto(base.gram, work.gram);
    if (2 * rows.length < d.rows.length) replaceRows(gram, f0, base.wd, f, wd, rows);
    else {
      gram.dl.fill(0);
      gram.C.fill(0);
      gram.e.fill(0);
      addRows(gram, f, wd, 1);
    }
    return eliminate(gram, d.nLaps, d.q, undefined, work.u);
  };
  const colMax = f === f0 ? base.colMax : colMaxOf(f, work.colMax);
  let el: Eliminated | null = null;
  // the sides the derivative matrix is at, and the score's (two buffers, swapped)
  let sides: Uint8Array | null = null;
  let score: Score = { inside: work.sides[0], bl: work.bl, br: work.br };
  let previous = Number.POSITIVE_INFINITY;
  for (let step = 0; ; step++) {
    if (step === MAX_ITERATIONS) return coldScales(race, read);
    const g = scoreAt(f, y, sigma, theta, score);
    if (el === null || sides === null || !sameSides(g.inside, sides)) {
      el = derivative(g.inside);
      sides = g.inside;
      score = { ...score, inside: sides === work.sides[0] ? work.sides[1] : work.sides[0] };
      if (el.dl.some((x) => !(x > 0)) || el.free.some((x, j) => x !== solved.free[j])) return coldScales(race, read);
    }
    // Newton: θ ← θ + H⁻¹ g(θ), H = Σ ψ′/σ² x xᵀ
    const dTheta = solveEliminated(el, d.nLaps, d.q, g.bl, g.br, work.solve);
    const change = stepBound(d.nLaps, dTheta, colMax);
    if (!(change < previous)) return coldScales(race, read);
    for (let k = 0; k < theta.length; k++) theta[k] = (theta[k] as number) + (dTheta[k] as number);
    // the base fit's tolerance: no fitted lap time moved by more
    if (change <= FIT_TOLERANCE_MS) break;
    previous = change;
  }
  const out = new Map<ProfileId, number>();
  for (const tyre of base.compounds) {
    const s = theta[d.nLaps + (d.scaleIndex.get(tyre) as number)] as number;
    if (Number.isFinite(s)) out.set(tyre, s);
  }
  return out;
}

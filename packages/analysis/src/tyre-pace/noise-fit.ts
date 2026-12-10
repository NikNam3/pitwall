// `lap-noise`'s fit (race model Plan 2 E3; Q10 B; test round 2 Q1 c, test round 3 Q1): the within-race fit of
// `race-fit.ts` (car and lap fixed effects, each compound's offset and free scale on the learned curve's stated loss)
// over a race's AI laps, by feasible GLS with each AI driver's variance v_d unknown: the fit at weights 1/v_d, the v's
// by REML (its degrees-of-freedom correction), each v's variance from the REML information, each driver's
// sensitivity to each knot of the read curves by implicit differentiation of the REML equations (math §8.1; R44).
// A person's laps never enter the fit (the cut, R44, R60): a person's scatter is measured around the AI fit.
//
// Notation: X the design (lap effects, then the rest), W = diag(1/v_d(i)), A = Xᵀ W X, θ = A⁻¹ Xᵀ W y, r = y − X θ,
// h_i = w_i x_iᵀ A⁻¹ x_i, per driver n_d laps, t_d = Σ_d h_i, df_d = n_d − t_d, ss_d = Σ_d r_i²,
// K_ij = x_iᵀ A⁻¹ x_j, T_de = Σ_{i∈d, j∈e} w_i w_j K_ij² (= tr(A⁻¹ M_d A⁻¹ M_e), M_d = X_dᵀ W_d X_d).
// The REML log-likelihood ℓ(v) = −½ (Σ_d n_d log v_d + log |A| + rᵀ W r); in log v its score is ½ (ss_d / v_d − df_d),
// its expected information ½ (δ_de (n_d − 2 t_d) + T_de). At its maximum v_d = ss_d / df_d (REML's df correction).
import type { ProfileId, ValueRef } from '@pitwall/domain';
import { invert } from '../shared/estimation/matrix.ts';
import { lossCurveAtMs, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { CURVE_KEYS, refOf } from './common.ts';
import { curveBasis, designOf, sortedUnique, sweepInverse, type Design, type FitLap, type RaceSession } from './race-fit.ts';

/**
 * One driver role's scatter in one race: its value (ms), variance, residual degrees of freedom, `∂ value / ∂` each knot
 * of the read curves, and the laps it rests on (R84: the field pools the AI roles' log scatters by them).
 */
export type NoiseObs = { value: number; variance: number; df: number; laps: number; sensitivities: Record<ValueRef, number> };

/** A row's non-zero columns in the full parameter vector (indices, values). */
type Cols = { readonly j: Int32Array; readonly x: Float64Array };

const colsOf = (pairs: readonly (readonly [number, number])[]): Cols => ({ j: Int32Array.from(pairs, ([j]) => j), x: Float64Array.from(pairs, ([, x]) => x) });

/** Everything the REML equations need at the variances `v` (by driver index). */
type Parts = {
  v: readonly number[];
  w: Float64Array;
  theta: Float64Array;
  resid: Float64Array;
  Ainv: number[][];
  /** A⁻¹ x_i of every row. */
  AinvX: Float64Array[];
  ss: number[];
  t: number[];
  df: number[];
  logLik: number;
};

const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] as number) * (b[i] as number);
  return s;
};

const dotCols = (c: Cols, g: ArrayLike<number>): number => {
  let s = 0;
  for (let m = 0; m < c.j.length; m++) s += (c.x[m] as number) * (g[c.j[m] as number] as number);
  return s;
};

/** One REML fit's frame: the design over its AI laps, each row's columns and driver index, each driver's rows. */
type Frame = { d: Design; centre: number; N: number; cols: Cols[]; who: number[]; rowsOf: number[][]; n: number[] };

function frameOf(ai: readonly FitLap[], stated: (l: FitLap) => number, drivers: readonly ProfileId[]): Frame {
  // the lap times about their mean (the lap effects take it): residuals of ~100 ms out of ~90 s lose no digits
  const centre = ai.reduce((s, l) => s + l.ms, 0) / ai.length;
  const d = designOf(ai, stated, () => 1, (l) => l.ms - centre);
  const index = new Map(drivers.map((dr, a) => [dr, a]));
  const cols = d.rows.map((r): Cols => colsOf([[r.l, 1], ...r.z.map(([j, x]) => [d.nLaps + j, x] as const)]));
  const who = d.rows.map((r) => index.get(r.lap.driver) as number);
  const rowsOf = drivers.map((): number[] => []);
  who.forEach((a, i) => (rowsOf[a] as number[]).push(i));
  return { d, centre, N: d.nLaps + d.q, cols, who, rowsOf, n: rowsOf.map((rs) => rs.length) };
}

function partsAt(f: Frame, v: readonly number[]): Parts {
  const { d, N, cols, who } = f;
  const w = Float64Array.from(who, (a) => 1 / (v[a] as number));
  const A = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  const b = new Float64Array(N);
  d.rows.forEach((r, i) => {
    const wi = w[i] as number;
    const c = cols[i] as Cols;
    for (let m = 0; m < c.j.length; m++) {
      const j = c.j[m] as number;
      const x = c.x[m] as number;
      b[j] = (b[j] as number) + wi * x * r.y;
      const aj = A[j] as number[];
      for (let m2 = 0; m2 < c.j.length; m2++) aj[c.j[m2] as number] = (aj[c.j[m2] as number] as number) + wi * x * (c.x[m2] as number);
    }
  });
  const sw = sweepInverse(A);
  const Ainv = sw.inv;
  const theta = Float64Array.from(Ainv, (row) => dot(row, b));
  const AinvX = cols.map((c) => {
    const g = new Float64Array(N);
    for (let m = 0; m < c.j.length; m++) {
      const col = Ainv[c.j[m] as number] as number[];
      const x = c.x[m] as number;
      for (let k = 0; k < N; k++) g[k] = (g[k] as number) + x * (col[k] as number);
    }
    return g;
  });
  const D = v.length;
  const ss = new Array<number>(D).fill(0);
  const t = new Array<number>(D).fill(0);
  const resid = new Float64Array(d.rows.length);
  let wrr = 0;
  d.rows.forEach((r, i) => {
    const e = r.y - dotCols(cols[i] as Cols, theta);
    resid[i] = e;
    const a = who[i] as number;
    ss[a] = (ss[a] as number) + e * e;
    t[a] = (t[a] as number) + (w[i] as number) * dotCols(cols[i] as Cols, AinvX[i] as Float64Array);
    wrr += (w[i] as number) * e * e;
  });
  const df = f.n.map((n, a) => n - (t[a] as number));
  let logV = 0;
  f.n.forEach((n, a) => (logV += n * Math.log(v[a] as number)));
  return { v, w, theta, resid, Ainv, AinvX, ss, t, df, logLik: -0.5 * (logV + sw.logDet + wrr) };
}

/** T_de = tr(B_d B_e), B_d = A⁻¹ M_d = Σ_{i∈d} w_i (A⁻¹ x_i) x_iᵀ (row-major N × N). */
function traceProducts(f: Frame, p: Parts): number[][] {
  const { N } = f;
  const B = f.rowsOf.map((rs) => {
    const b = new Float64Array(N * N);
    for (const i of rs) {
      const g = p.AinvX[i] as Float64Array;
      const wi = p.w[i] as number;
      const cs = f.cols[i] as Cols;
      for (let m = 0; m < cs.j.length; m++) {
        const k = cs.j[m] as number;
        const c = wi * (cs.x[m] as number);
        for (let j = 0; j < N; j++) b[j * N + k] = (b[j * N + k] as number) + c * (g[j] as number);
      }
    }
    return b;
  });
  const D = B.length;
  const T = Array.from({ length: D }, () => new Array<number>(D).fill(0));
  for (let a = 0; a < D; a++) {
    const ba = B[a] as Float64Array;
    for (let e = a; e < D; e++) {
      const be = B[e] as Float64Array;
      let s = 0;
      for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) s += (ba[j * N + k] as number) * (be[k * N + j] as number);
      (T[a] as number[])[e] = s;
      (T[e] as number[])[a] = s;
    }
  }
  return T;
}

/** The REML expected information in log v: ½ (δ_de (n_d − 2 t_d) + T_de). */
const informationOf = (f: Frame, p: Parts, T: readonly (readonly number[])[]): number[][] =>
  T.map((row, a) => row.map((x, e) => 0.5 * ((a === e ? (f.n[a] as number) - 2 * (p.t[a] as number) : 0) + x)));

/** Σ_{i∈d} r_i A⁻¹ x_i (= A⁻¹ c_d, c_d = X_dᵀ r_d) of each driver. */
const ainvC = (f: Frame, p: Parts): Float64Array[] =>
  f.rowsOf.map((rs) => {
    const out = new Float64Array(f.N);
    for (const i of rs) {
      const g = p.AinvX[i] as Float64Array;
      const ri = p.resid[i] as number;
      for (let k = 0; k < f.N; k++) out[k] = (out[k] as number) + ri * (g[k] as number);
    }
    return out;
  });

/** c_d · u = Σ_{i∈d} r_i x_i · u. */
const cDot = (f: Frame, p: Parts, a: number, u: ArrayLike<number>): number => {
  let s = 0;
  for (const i of f.rowsOf[a] as number[]) s += (p.resid[i] as number) * dotCols(f.cols[i] as Cols, u);
  return s;
};

/**
 * The Jacobian in v of the REML equations G_d(v) = ss_d − v_d n_d + v_d t_d (= 0 at the maximum):
 * ∂G_d / ∂v_e = 2 c_d · A⁻¹ c_e / v_e² − δ_de n_d + (v_d / v_e) T_de.
 */
function jacobianOf(f: Frame, p: Parts, T: readonly (readonly number[])[], Ac: readonly Float64Array[]): number[][] {
  // c_d = Σ_{i∈d} r_i x_i
  const c = f.rowsOf.map((rs) => {
    const out = new Float64Array(f.N);
    for (const i of rs) {
      const cs = f.cols[i] as Cols;
      const ri = p.resid[i] as number;
      for (let m = 0; m < cs.j.length; m++) out[cs.j[m] as number] = (out[cs.j[m] as number] as number) + ri * (cs.x[m] as number);
    }
    return out;
  });
  return T.map((row, a) => row.map((x, e) => (2 * dot(c[a] as Float64Array, Ac[e] as Float64Array)) / (p.v[e] as number) ** 2 - (a === e ? (f.n[a] as number) : 0) + ((p.v[a] as number) / (p.v[e] as number)) * x));
}

const MAX_STEPS = 200;
/** Fisher scoring hands back to Newton once no log v moves by more than this. */
const NEWTON_FROM = 1e-2;
/** Fisher scoring has converged once no log v moves by more than this (rounding leaves about 1e-12). */
const TOLERANCE = 1e-11;
/** Newton has converged once no v moves by more than this share (its error then about the square, at rounding). */
const NEWTON_DONE = 1e-7;

type Solved = { f: Frame; p: Parts; T: number[][] };

/**
 * REML from least squares: Newton on G where its step keeps ℓ rising, else Fisher scoring in log v with step halving
 * on ℓ until Newton can take over again. Returns the drivers left with less than one residual degree of freedom: by
 * the design (one lap and its car effect), or at the maximum (a driver the lap effects fit ever closer, its variance
 * heading to 0).
 */
function remlFit(ai: readonly FitLap[], stated: (l: FitLap) => number, drivers: readonly ProfileId[]): Solved | { unidentified: ProfileId[] } | null {
  const f = frameOf(ai, stated, drivers);
  const D = drivers.length;
  // least squares, then each v at its share of the residual sum (the REML step from v = 1)
  let p = partsAt(f, new Array<number>(D).fill(1));
  const byDesign = drivers.filter((_, a) => (p.df[a] as number) < 1);
  if (byDesign.length > 0) return { unidentified: byDesign };
  const start = p.ss.map((s, a) => s / (p.df[a] as number));
  if (!start.every((x) => x > 0 && Number.isFinite(x))) return null;
  p = partsAt(f, start);
  let T = traceProducts(f, p);
  let newton = true;
  for (let step = 0; step < MAX_STEPS; step++) {
    let next: Parts | null = null;
    let moved = 0;
    if (newton) {
      const G = p.v.map((v, a) => (p.ss[a] as number) - v * (p.df[a] as number));
      const Jinv = invert(jacobianOf(f, p, T, ainvC(f, p)));
      const v = p.v.map((x, a) => x - dot(Jinv[a] as number[], G));
      const trial = v.every((x) => x > 0 && Number.isFinite(x)) ? partsAt(f, v) : null;
      // Newton keeps the ascent (up to rounding), else Fisher scoring takes over again
      if (trial !== null && trial.logLik >= p.logLik - 1e-9 * Math.abs(p.logLik)) {
        moved = Math.max(...v.map((x, a) => Math.abs(x / (p.v[a] as number) - 1)));
        next = trial;
      } else newton = false;
    }
    if (!newton) {
      const score = p.v.map((v, a) => 0.5 * ((p.ss[a] as number) / v - (p.df[a] as number)));
      const dir = invert(informationOf(f, p, T)).map((row) => dot(row, score));
      for (let lambda = 1; lambda > 1e-6; lambda /= 2) {
        const trial = partsAt(f, p.v.map((x, a) => x * Math.exp(lambda * (dir[a] as number))));
        if (trial.logLik >= p.logLik) {
          next = trial;
          moved = Math.max(...dir.map((x) => Math.abs(lambda * x)));
          break;
        }
      }
      if (next === null) break;
      if (moved <= NEWTON_FROM) newton = true;
    }
    p = next as Parts;
    // a driver below one residual degree of freedom whose variance the ascent still lowers (the lap effects fitting its
    // laps ever closer) keeps less than one at the maximum: it is unidentified in this race
    const sinking = drivers.filter((_, a) => (p.df[a] as number) < 1 && (p.ss[a] as number) / (p.v[a] as number) < (p.df[a] as number));
    if (sinking.length > 0) return { unidentified: sinking };
    T = traceProducts(f, p);
    // Newton converges quadratically: after a step of δ the error is about δ², at the rounding floor below 1e-7
    if (newton ? moved <= NEWTON_DONE : moved <= TOLERANCE) break;
  }
  const unidentified = drivers.filter((_, a) => (p.df[a] as number) < 1);
  if (unidentified.length > 0) return { unidentified };
  return { f, p, T };
}

/**
 * Each AI driver's σ_d = √v_d with its variance from the REML information (by the delta method) and its sensitivity to
 * each knot of each compound's read curve; a driver left with less than one residual degree of freedom observes nothing
 * in this race, and the fit is made again without its laps (ruling Q1 a). A person's laps against the AI fit: its car's
 * level its own mean, σ² = Σ (x − x̄)² / (n − 1), the AI fit held fixed.
 */
export function fitNoise(race: RaceSession, curve: (tyre: ProfileId) => LossCurveMs | null): Map<string, NoiseObs> {
  const out = new Map<string, NoiseObs>();
  const stated = (l: FitLap): number => lossCurveAtMs(curve(l.tyre) as LossCurveMs, l.wearMid);
  let ai = race.laps.filter((l) => l.role === 'ai' && curve(l.tyre) !== null);
  let solved: Solved | null = null;
  let drivers: ProfileId[] = [];
  while (ai.length > 0) {
    drivers = sortedUnique(ai.map((l) => l.driver));
    const r = remlFit(ai, stated, drivers);
    if (r === null) break;
    if ('unidentified' in r) {
      const dropped = new Set(r.unidentified);
      ai = ai.filter((l) => !dropped.has(l.driver));
      continue;
    }
    solved = r;
    break;
  }
  if (solved === null) return out;
  const { f, p, T } = solved;
  const { d, N, cols, rowsOf } = f;
  const vs = p.v;
  const varLogV = invert(informationOf(f, p, T));
  const Ac = ainvC(f, p);
  const Jinv = invert(jacobianOf(f, p, T, Ac));
  const sens = drivers.map((): Record<ValueRef, number> => ({}));
  /** Per (compound, knot) the total ∂θ / ∂ knot, the v's moving with it (the persons' sensitivities read it). */
  const thetaP = new Map<ValueRef, Float64Array>();
  const basisOf = d.rows.map((r) => curveBasis(r.lap.wearMid));
  for (const [tyre, sj] of d.scaleIndex) {
    const s = d.nLaps + sj;
    const thetaS = p.theta[s] as number;
    const gs = p.Ainv[s] as number[];
    const rowsK = d.rows.flatMap((r, i) => (r.lap.tyre === tyre ? [i] : []));
    CURVE_KEYS.forEach((key, kj) => {
      const xdot = (i: number): number => (basisOf[i] as number[])[kj] as number;
      if (rowsK.every((i) => xdot(i) === 0)) return;
      // at fixed v: u = Σ w ẋ A⁻¹ x over the compound's rows; θ̇ = A⁻¹ e_s (ẋᵀ W r) − θ_s u
      const u = new Float64Array(N);
      let xWr = 0;
      for (const i of rowsK) {
        const a = (p.w[i] as number) * xdot(i);
        if (a === 0) continue;
        xWr += a * (p.resid[i] as number);
        const g = p.AinvX[i] as Float64Array;
        for (let k = 0; k < N; k++) u[k] = (u[k] as number) + a * (g[k] as number);
      }
      const thetaDot = new Float64Array(N);
      for (let k = 0; k < N; k++) thetaDot[k] = (gs[k] as number) * xWr - thetaS * (u[k] as number);
      // ∂G_d / ∂ knot = 2 (−θ_s Σ_d r ẋ − c_d · θ̇) + 2 Σ_d (ẋ_i − x_i · u)(x_i · g_s)
      const g = rowsOf.map((rs, a) => {
        let rx = 0;
        let tr = 0;
        for (const i of rs) {
          const xi = cols[i] as Cols;
          const xd = d.rows[i]?.lap.tyre === tyre ? xdot(i) : 0;
          rx += (p.resid[i] as number) * xd;
          tr += (xd - dotCols(xi, u)) * dotCols(xi, gs);
        }
        return 2 * (-thetaS * rx - cDot(f, p, a, thetaDot)) + 2 * tr;
      });
      const dv = Jinv.map((row) => -dot(row, g));
      // ∂θ / ∂v_e = −A⁻¹ c_e / v_e²
      const total = new Float64Array(thetaDot);
      dv.forEach((x, e) => {
        const ac = Ac[e] as Float64Array;
        const c = x / (vs[e] as number) ** 2;
        for (let k = 0; k < N; k++) total[k] = (total[k] as number) - c * (ac[k] as number);
      });
      const ref = refOf(tyre, key);
      thetaP.set(ref, total);
      dv.forEach((x, a) => {
        const ds = x / (2 * Math.sqrt(vs[a] as number));
        if (ds !== 0 && Number.isFinite(ds)) (sens[a] as Record<ValueRef, number>)[ref] = ds;
      });
    });
  }
  drivers.forEach((dr, a) => {
    const v = vs[a] as number;
    const value = Math.sqrt(v);
    // var(σ) = var(log v) · v / 4
    const variance = (((varLogV[a] as number[])[a] as number) * v) / 4;
    if (value > 0 && variance > 0 && Number.isFinite(variance)) out.set(`ai|${dr}`, { value, variance, df: p.df[a] as number, laps: f.n[a] as number, sensitivities: sens[a] as Record<ValueRef, number> });
  });
  for (const [k, o] of personsNoise(race, curve, f, p, thetaP)) out.set(k, o);
  return out;
}

/** The persons' scatter around the AI fit `p` (its lap effects, compound offsets and scales), each car's level its own mean. */
function personsNoise(race: RaceSession, curve: (tyre: ProfileId) => LossCurveMs | null, f: Frame, p: Parts, thetaP: ReadonlyMap<ValueRef, Float64Array>): Map<string, NoiseObs> {
  const out = new Map<string, NoiseObs>();
  const { d } = f;
  const people = sortedUnique(race.laps.filter((l) => l.role === 'human').map((l) => l.driver));
  for (const person of people) {
    const xs: { x: number; cols: Cols; tyre: ProfileId; basis: number[]; thetaS: number }[] = [];
    for (const l of race.laps) {
      const c = curve(l.tyre);
      if (l.role !== 'human' || l.driver !== person || c === null) continue;
      const li = d.lapIndex.get(l.lap);
      const sj = d.scaleIndex.get(l.tyre);
      if (li === undefined || sj === undefined) continue;
      const tj = d.tyreIndex.get(l.tyre);
      const pc = colsOf([[li, 1], ...(tj === undefined ? [] : [[d.nLaps + tj, 1] as const]), [d.nLaps + sj, lossCurveAtMs(c, l.wearMid)]]);
      xs.push({ x: l.ms - f.centre - dotCols(pc, p.theta), cols: pc, tyre: l.tyre, basis: curveBasis(l.wearMid), thetaS: p.theta[d.nLaps + sj] as number });
    }
    const m = xs.length - 1;
    if (m < 1) continue;
    const mean = xs.reduce((acc, o) => acc + o.x, 0) / xs.length;
    const value = Math.sqrt(xs.reduce((acc, o) => acc + (o.x - mean) ** 2, 0) / m);
    if (!(value > 0)) continue;
    const sensitivities: Record<ValueRef, number> = {};
    for (const [ref, dTheta] of thetaP) {
      const tyre = ref.slice(0, ref.indexOf('|'));
      const kj = CURVE_KEYS.indexOf(ref.slice(ref.indexOf('|') + 1) as (typeof CURVE_KEYS)[number]);
      // ∂x_i = −x̃_i · ∂θ − θ_s ∂L(wear) on its compound's laps
      let s = 0;
      for (const o of xs) s += (o.x - mean) * (-dotCols(o.cols, dTheta) - (o.tyre === tyre ? o.thetaS * (o.basis[kj] as number) : 0));
      const ds = s / (m * value);
      if (ds !== 0 && Number.isFinite(ds)) sensitivities[ref] = ds;
    }
    out.set(`human|${person}`, { value, variance: (value * value) / (2 * m), df: m, laps: xs.length, sensitivities });
  }
  return out;
}

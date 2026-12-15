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
//
// The lap effects form a diagonal block of A (each row one lap): the REML equations' values (θ, r, h_i, log |A|) come
// from its Schur complement (`liteAt`, on `race-fit.ts`'s elimination, the Huber fit's too), and so do the
// information's and the Jacobian's (`traceProducts`, `ainvC`); A⁻¹ itself only where the base fit's sensitivities read it.
//
// A secant's point (math §8.1, R18; IMR): the race's fit again at moved curves (`noiseFit`'s `at`), warm-started from
// the base fit's solution: its drivers, its v's moved by their derivatives in the moved knots (the base's implicit
// differentiation), then the REML equations solved by the base's Jacobian held fixed (a chord iteration, linearly
// convergent as Fisher scoring, so to Fisher scoring's tolerance); where the base's fits left drivers out, each of those
// fits is first run again from least squares at the point (the same laps and design, the stated loss moved), as a cold
// fit decides which drivers it leaves out; a point whose fit leaves that solution's shape (other drivers left out, a
// driver below one residual degree of freedom, a chord that does not contract) is fitted cold.
import type { ProfileId, ValueRef } from '@pitwall/domain';
import { invert } from '../shared/estimation/matrix.ts';
import { lossCurveAtMs, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { CURVE_KEYS, refOf } from './common.ts';
import { curveBasis, designOf, eliminate, normalAt, normalBuffers, solveEliminated, sortedUnique, type Design, type FitLap, type FlatRows, type Normal, type RaceSession } from './race-fit.ts';

/**
 * One driver role's scatter in one race: its value (ms), variance, residual degrees of freedom, `∂ value / ∂` each knot
 * of the read curves, and the laps it rests on (R84: the field pools the AI roles' log scatters by them).
 */
export type NoiseObs = { value: number; variance: number; df: number; laps: number; sensitivities: Record<ValueRef, number> };

/** One driver role's scatter at a secant's point: its value (ms) and the laps it rests on (the field's weights). */
export type NoiseValue = { value: number; laps: number };

/** The read curves: a compound's learned curve (its seven knots), null where a knot is missing. */
export type CurveRead = (tyre: ProfileId) => LossCurveMs | null;

/** A race's base fit and its fit at moved curves (a secant's point), warm-started from the base's solution. */
export type NoiseFit = { obs: Map<string, NoiseObs>; at: (curve: CurveRead) => Map<string, NoiseValue> };

/** A row's non-zero columns (indices, values). */
type Cols = { readonly j: Int32Array; readonly x: Float64Array };

const colsOf = (pairs: readonly (readonly [number, number])[]): Cols => ({ j: Int32Array.from(pairs, ([j]) => j), x: Float64Array.from(pairs, ([, x]) => x) });

/** The rows as the REML equations read them: the design's flat rows, each row's response and driver's index; per driver its laps. */
type Rows = FlatRows & { y: Float64Array; who: Int32Array; n: readonly number[] };

/**
 * One REML fit's frame: its rows (row i's columns in the full parameter vector: its lap effect, then the rest from
 * `nLaps`), the design over its AI laps, each driver's rows.
 */
type Frame = Rows & { d: Design; centre: number; N: number; rowsOf: number[][] };

/**
 * The REML equations' values at the variances `v` (by driver index), the lap effects eliminated per lap: D_l the lap's
 * weight, u_l = C_l / D_l its coupling to the rest, S = E − Σ_l D_l u_l u_lᵀ, a_l = S⁻¹ u_l; x_iᵀ A⁻¹ x_i =
 * 1 / D_l + (z_i − u_l)ᵀ S⁻¹ (z_i − u_l) and log |A| = Σ_l log D_l + log |S|.
 */
type Lite = {
  v: readonly number[];
  w: Float64Array;
  theta: Float64Array;
  resid: Float64Array;
  ss: number[];
  t: number[];
  df: number[];
  logLik: number;
  dl: Float64Array;
  u: Float64Array;
  a: Float64Array;
  /** S⁻¹, row-major q × q. */
  sInv: Float64Array;
};

/** `Lite` with A⁻¹: what the base fit's sensitivities read. */
type Parts = Lite & { Ainv: number[][] };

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

/** x_i · g[off + ·] of row i (its columns in the full parameter vector). */
const rowDot = (r: FlatRows, i: number, g: ArrayLike<number>, off = 0): number => {
  let s = g[off + (r.lap[i] as number)] as number;
  for (let m = r.start[i] as number; m < (r.start[i + 1] as number); m++) s += (r.zx[m] as number) * (g[off + r.nLaps + (r.zj[m] as number)] as number);
  return s;
};

function frameOf(ai: readonly FitLap[], stated: (l: FitLap) => number, drivers: readonly ProfileId[]): Frame {
  // the lap times about their mean (the lap effects take it): residuals of ~100 ms out of ~90 s lose no digits
  const centre = ai.reduce((s, l) => s + l.ms, 0) / ai.length;
  const d = designOf(ai, stated, () => 1, (l) => l.ms - centre);
  const index = new Map(drivers.map((dr, a) => [dr, a]));
  const who = Int32Array.from(d.rows, (r) => index.get(r.lap.driver) as number);
  const rowsOf = drivers.map((): number[] => []);
  who.forEach((a, i) => (rowsOf[a] as number[]).push(i));
  return {
    ...d.flat,
    d,
    centre,
    N: d.nLaps + d.q,
    y: d.y,
    who,
    rowsOf,
    n: rowsOf.map((rs) => rs.length),
  };
}

/**
 * `f` at the curves `curve` (a secant's point), the compounds `moved` its curves moved: each of their rows' scale column
 * (its last, `designOf`'s order) at its lap's stated loss under `curve`, as `frameOf` states it; the design's own rows
 * keep the base's.
 */
function frameAt(f: Frame, curve: CurveRead, moved: ReadonlySet<ProfileId>): Frame {
  const zx = Float64Array.from(f.zx);
  f.d.rows.forEach(({ lap }, i) => {
    if (moved.has(lap.tyre)) zx[(f.start[i + 1] as number) - 1] = lossCurveAtMs(curve(lap.tyre) as LossCurveMs, lap.wearMid);
  });
  return { ...f, zx };
}

/** a_l = S⁻¹ u_l and u_l · a_l of every lap (`sInv` row-major q × q); `into`: the buffers written to (default new ones). */
function lapSolves(sInv: Float64Array, u: Float64Array, nLaps: number, q: number, into?: { a: Float64Array; ua: Float64Array }): { a: Float64Array; ua: Float64Array } {
  const a = into?.a ?? new Float64Array(nLaps * q);
  const ua = into?.ua ?? new Float64Array(nLaps);
  for (let l = 0; l < nLaps; l++) {
    const lq = l * q;
    let s2 = 0;
    for (let j = 0; j < q; j++) {
      const jq = j * q;
      let s = 0;
      for (let k = 0; k < q; k++) s += (sInv[jq + k] as number) * (u[lq + k] as number);
      a[lq + j] = s;
      s2 += (u[lq + j] as number) * s;
    }
    ua[l] = s2;
  }
  return { a, ua };
}

/**
 * `liteAt`'s buffers on one frame's rows (a secant's point's fit evaluates the REML equations a few times on one
 * frame): a `Lite` it returns lives in them until its next call.
 */
type LiteWork = { w: Float64Array; normal: Normal; u: Float64Array; solve: { theta: Float64Array; rhs: Float64Array }; laps: { a: Float64Array; ua: Float64Array }; resid: Float64Array };

const liteWork = (r: Rows): LiteWork => ({
  w: new Float64Array(r.lap.length),
  normal: normalBuffers(r),
  u: new Float64Array(r.nLaps * r.q),
  solve: { theta: new Float64Array(r.nLaps + r.q), rhs: new Float64Array(r.q) },
  laps: { a: new Float64Array(r.nLaps * r.q), ua: new Float64Array(r.nLaps) },
  resid: new Float64Array(r.lap.length),
});

/** The REML equations' values at `v` (`Lite`); `wk`: the buffers written to (default new ones). */
function liteAt(r: Rows, v: readonly number[], wk?: LiteWork): Lite {
  const { nLaps, q, lap, start, zj, zx, y, who } = r;
  const rows = lap.length;
  const w = wk?.w ?? new Float64Array(rows);
  for (let i = 0; i < rows; i++) w[i] = 1 / (v[who[i] as number] as number);
  const { gram, bl, br } = normalAt(r, w, y, wk?.normal);
  // the pivots are judged against the whole of A's largest diagonal, as a sweep of the whole would
  let scale = 1e-300;
  for (let l = 0; l < nLaps; l++) scale = Math.max(scale, Math.abs(gram.dl[l] as number));
  for (let j = 0; j < q; j++) scale = Math.max(scale, Math.abs(gram.e[j * q + j] as number));
  const el = eliminate(gram, nLaps, q, scale, wk?.u);
  const { dl, u, sInv } = el;
  const theta = solveEliminated(el, nLaps, q, bl, br, wk?.solve);
  const { a, ua } = lapSolves(sInv, u, nLaps, q, wk?.laps);
  const D = v.length;
  const ss = new Array<number>(D).fill(0);
  const t = new Array<number>(D).fill(0);
  const resid = wk?.resid ?? new Float64Array(rows);
  let wrr = 0;
  for (let i = 0; i < rows; i++) {
    const l = lap[i] as number;
    const lq = l * q;
    const from = start[i] as number;
    const to = start[i + 1] as number;
    let fit = theta[l] as number;
    let zSz = 0;
    let za = 0;
    for (let m = from; m < to; m++) {
      const j = zj[m] as number;
      const jq = j * q;
      const x = zx[m] as number;
      fit += x * (theta[nLaps + j] as number);
      za += x * (a[lq + j] as number);
      // S⁻¹ symmetric: the diagonal once, each pair twice
      let s = 0.5 * x * (sInv[jq + j] as number);
      for (let m2 = m + 1; m2 < to; m2++) s += (zx[m2] as number) * (sInv[jq + (zj[m2] as number)] as number);
      zSz += 2 * x * s;
    }
    const e = (y[i] as number) - fit;
    resid[i] = e;
    const wi = w[i] as number;
    const d = who[i] as number;
    ss[d] = (ss[d] as number) + e * e;
    t[d] = (t[d] as number) + wi * (1 / (dl[l] as number) + zSz - 2 * za + (ua[l] as number));
    wrr += wi * e * e;
  }
  const df = r.n.map((n, d) => n - (t[d] as number));
  let logV = 0;
  r.n.forEach((n, d) => (logV += n * Math.log(v[d] as number)));
  return { v, w, theta, resid, ss, t, df, logLik: -0.5 * (logV + el.logDet + wrr), dl, u, a, sInv };
}

/** A⁻¹ from the eliminated blocks: lap–lap δ / D_l + u_l · a_l', lap–rest −a_l, rest–rest S⁻¹. */
function withInverse(f: Frame, p: Lite): Parts {
  const { nLaps, q, N } = f;
  const Ainv = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  for (let l = 0; l < nLaps; l++) {
    const row = Ainv[l] as number[];
    for (let l2 = 0; l2 < nLaps; l2++) {
      let s = l === l2 ? 1 / (p.dl[l] as number) : 0;
      for (let j = 0; j < q; j++) s += (p.u[l * q + j] as number) * (p.a[l2 * q + j] as number);
      row[l2] = s;
    }
    for (let j = 0; j < q; j++) {
      row[nLaps + j] = -(p.a[l * q + j] as number);
      (Ainv[nLaps + j] as number[])[l] = -(p.a[l * q + j] as number);
    }
  }
  for (let j = 0; j < q; j++) {
    const row = Ainv[nLaps + j] as number[];
    for (let k = 0; k < q; k++) row[nLaps + k] = p.sInv[j * q + k] as number;
  }
  return { ...p, Ainv };
}

/** A⁻¹ x_i of every row (row i's at i · N; A⁻¹ symmetric: its row c is its column c). */
function ainvX(f: Frame, p: Parts): Float64Array {
  const { nLaps, N, lap, start, zj, zx } = f;
  const out = new Float64Array(lap.length * N);
  for (let i = 0; i < lap.length; i++) {
    const o = i * N;
    const first = p.Ainv[lap[i] as number] as number[];
    for (let k = 0; k < N; k++) out[o + k] = first[k] as number;
    for (let m = start[i] as number; m < (start[i + 1] as number); m++) {
      const col = p.Ainv[nLaps + (zj[m] as number)] as number[];
      const x = zx[m] as number;
      for (let k = 0; k < N; k++) out[o + k] = (out[o + k] as number) + x * (col[k] as number);
    }
  }
  return out;
}

/**
 * T_de = tr(A⁻¹ M_d A⁻¹ M_e) = Σ_{i∈d, j∈e} w_i w_j K_ij², K_ij = x_iᵀ A⁻¹ x_j, on the eliminated blocks: with
 * ζ_i = z_i − u_l (row i's rest, l its lap) and ψ_i = S⁻¹ ζ_i, K_ij = δ_{l_i l_j} / D_l + ζ_iᵀ ψ_j; so
 * T_de = tr(G_d G_e), G_d = S⁻¹ Σ_{i∈d} w_i ζ_i ζ_iᵀ = Σ_{i∈d} w_i ψ_i ζ_iᵀ (q × q), plus, over the pairs on one lap,
 * w_i w_j (1 / D_l² + 2 ζ_iᵀ ψ_j / D_l).
 */
function traceProducts(f: Frame, p: Lite): number[][] {
  const { nLaps, q, lap, start, zj, zx, rowsOf, who } = f;
  const rows = lap.length;
  const zeta = new Float64Array(rows * q);
  const psi = new Float64Array(rows * q);
  // S⁻¹ symmetric: its row j is its column j
  for (let i = 0; i < rows; i++) {
    const o = i * q;
    const lq = (lap[i] as number) * q;
    for (let k = 0; k < q; k++) {
      zeta[o + k] = -(p.u[lq + k] as number);
      psi[o + k] = -(p.a[lq + k] as number);
    }
    for (let m = start[i] as number; m < (start[i + 1] as number); m++) {
      const j = zj[m] as number;
      const x = zx[m] as number;
      zeta[o + j] = (zeta[o + j] as number) + x;
      const jq = j * q;
      for (let k = 0; k < q; k++) psi[o + k] = (psi[o + k] as number) + x * (p.sInv[jq + k] as number);
    }
  }
  const qq = q * q;
  const D = rowsOf.length;
  // G_d row-major at d · q², and its transpose
  const G = new Float64Array(D * qq);
  const Gt = new Float64Array(D * qq);
  rowsOf.forEach((rs, a) => {
    const o = a * qq;
    for (const i of rs) {
      const wi = p.w[i] as number;
      const iq = i * q;
      for (let j = 0; j < q; j++) {
        const c = wi * (psi[iq + j] as number);
        if (c === 0) continue;
        const oj = o + j * q;
        for (let k = 0; k < q; k++) G[oj + k] = (G[oj + k] as number) + c * (zeta[iq + k] as number);
      }
    }
    for (let j = 0; j < q; j++) for (let k = 0; k < q; k++) Gt[o + k * q + j] = G[o + j * q + k] as number;
  });
  const T = Array.from({ length: D }, () => new Array<number>(D).fill(0));
  for (let a = 0; a < D; a++) {
    const oa = a * qq;
    for (let e = a; e < D; e++) {
      const oe = e * qq;
      let s = 0;
      for (let k = 0; k < qq; k++) s += (G[oa + k] as number) * (Gt[oe + k] as number);
      (T[a] as number[])[e] = s;
      (T[e] as number[])[a] = s;
    }
  }
  // the pairs on one lap (each ordered pair once: i < j added both ways, i = j once)
  const onLap: number[][] = Array.from({ length: nLaps }, () => []);
  for (let i = 0; i < rows; i++) (onLap[lap[i] as number] as number[]).push(i);
  onLap.forEach((rs, l) => {
    const invD = 1 / (p.dl[l] as number);
    for (let x = 0; x < rs.length; x++) {
      const i = rs[x] as number;
      const iq = i * q;
      const di = who[i] as number;
      for (let y = x; y < rs.length; y++) {
        const j = rs[y] as number;
        const jq = j * q;
        let k2 = 0;
        for (let k = 0; k < q; k++) k2 += (zeta[iq + k] as number) * (psi[jq + k] as number);
        const add = (p.w[i] as number) * (p.w[j] as number) * (invD * invD + 2 * k2 * invD);
        const dj = who[j] as number;
        const ti = T[di] as number[];
        ti[dj] = (ti[dj] as number) + add;
        if (y !== x) {
          const tj = T[dj] as number[];
          tj[di] = (tj[di] as number) + add;
        }
      }
    }
  });
  return T;
}

/** The REML expected information in log v: ½ (δ_de (n_d − 2 t_d) + T_de). */
const informationOf = (f: Frame, p: Lite, T: readonly (readonly number[])[]): number[][] =>
  T.map((row, a) => row.map((x, e) => 0.5 * ((a === e ? (f.n[a] as number) - 2 * (p.t[a] as number) : 0) + x)));

/** c_d = X_dᵀ r_d = Σ_{i∈d} r_i x_i of each driver. */
const cOf = (f: Frame, p: Lite): Float64Array[] =>
  f.rowsOf.map((rs) => {
    const out = new Float64Array(f.N);
    for (const i of rs) {
      const ri = p.resid[i] as number;
      const l = f.lap[i] as number;
      out[l] = (out[l] as number) + ri;
      for (let m = f.start[i] as number; m < (f.start[i + 1] as number); m++) {
        const k = f.nLaps + (f.zj[m] as number);
        out[k] = (out[k] as number) + ri * (f.zx[m] as number);
      }
    }
    return out;
  });

/**
 * A⁻¹ c_d of each driver (`c` its c_d) on the eliminated blocks: the rest S⁻¹ (c_r − Σ_l u_l c_l), each lap's
 * c_l / D_l − u_l · rest.
 */
function ainvC(f: Frame, p: Lite, c: readonly Float64Array[]): Float64Array[] {
  const { nLaps, q } = f;
  const r = new Float64Array(q);
  return c.map((cd) => {
    for (let j = 0; j < q; j++) r[j] = cd[nLaps + j] as number;
    for (let l = 0; l < nLaps; l++) {
      const cl = cd[l] as number;
      if (cl === 0) continue;
      for (let j = 0; j < q; j++) r[j] = (r[j] as number) - (p.u[l * q + j] as number) * cl;
    }
    const out = new Float64Array(f.N);
    for (let j = 0; j < q; j++) {
      let s = 0;
      for (let k = 0; k < q; k++) s += (p.sInv[j * q + k] as number) * (r[k] as number);
      out[nLaps + j] = s;
    }
    for (let l = 0; l < nLaps; l++) {
      const dll = p.dl[l] as number;
      if (!(dll > 0)) continue;
      let ur = 0;
      for (let j = 0; j < q; j++) ur += (p.u[l * q + j] as number) * (out[nLaps + j] as number);
      out[l] = (cd[l] as number) / dll - ur;
    }
    return out;
  });
}

/** c_d · u = Σ_{i∈d} r_i x_i · u. */
const cDot = (f: Frame, p: Lite, a: number, u: ArrayLike<number>): number => {
  let s = 0;
  for (const i of f.rowsOf[a] as number[]) s += (p.resid[i] as number) * rowDot(f, i, u);
  return s;
};

/**
 * The Jacobian in v of the REML equations G_d(v) = ss_d − v_d n_d + v_d t_d (= 0 at the maximum):
 * ∂G_d / ∂v_e = 2 c_d · A⁻¹ c_e / v_e² − δ_de n_d + (v_d / v_e) T_de.
 */
function jacobianOf(f: Frame, p: Lite, T: readonly (readonly number[])[], c: readonly Float64Array[], Ac: readonly Float64Array[]): number[][] {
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

/** The drivers below one residual degree of freedom whose variance the ascent still lowers (the lap effects fitting their laps ever closer). */
const sinkingOf = (p: Lite): number[] => p.df.flatMap((df, a) => (df < 1 && (p.ss[a] as number) / (p.v[a] as number) < df ? [a] : []));

/**
 * REML from least squares: Newton on G where its step keeps ℓ rising, else Fisher scoring in log v with step halving
 * on ℓ until Newton can take over again. Returns the drivers left with less than one residual degree of freedom: by
 * the design (one lap and its car effect), or at the maximum (a driver the lap effects fit ever closer, its variance
 * heading to 0).
 */
function remlFit(f: Frame, drivers: readonly ProfileId[]): Solved | { unidentified: ProfileId[] } | null {
  const D = drivers.length;
  // least squares, then each v at its share of the residual sum (the REML step from v = 1)
  const ls = liteAt(f, new Array<number>(D).fill(1));
  const byDesign = drivers.filter((_, a) => (ls.df[a] as number) < 1);
  if (byDesign.length > 0) return { unidentified: byDesign };
  const start = ls.ss.map((s, a) => s / (ls.df[a] as number));
  if (!start.every((x) => x > 0 && Number.isFinite(x))) return null;
  let p = liteAt(f, start);
  let T = traceProducts(f, p);
  let newton = true;
  for (let step = 0; step < MAX_STEPS; step++) {
    let next: Lite | null = null;
    let moved = 0;
    if (newton) {
      const G = p.v.map((v, a) => (p.ss[a] as number) - v * (p.df[a] as number));
      const c = cOf(f, p);
      const Jinv = invert(jacobianOf(f, p, T, c, ainvC(f, p, c)));
      const v = p.v.map((x, a) => x - dot(Jinv[a] as number[], G));
      const trial = v.every((x) => x > 0 && Number.isFinite(x)) ? liteAt(f, v) : null;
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
        const trial = liteAt(
          f,
          p.v.map((x, a) => x * Math.exp(lambda * (dir[a] as number))),
        );
        if (trial.logLik >= p.logLik) {
          next = trial;
          moved = Math.max(...dir.map((x) => Math.abs(lambda * x)));
          break;
        }
      }
      if (next === null) break;
      if (moved <= NEWTON_FROM) newton = true;
    }
    const accepted = next as Lite;
    // a driver below one residual degree of freedom whose variance the ascent still lowers (the lap effects fitting its
    // laps ever closer) keeps less than one at the maximum: it is unidentified in this race
    const sinking = sinkingOf(accepted).map((a) => drivers[a] as ProfileId);
    if (sinking.length > 0) return { unidentified: sinking };
    p = accepted;
    T = traceProducts(f, p);
    // Newton converges quadratically: after a step of δ the error is about δ², at the rounding floor below 1e-7
    if (newton ? moved <= NEWTON_DONE : moved <= TOLERANCE) break;
  }
  const unidentified = drivers.filter((_, a) => (p.df[a] as number) < 1);
  if (unidentified.length > 0) return { unidentified };
  return { f, p: withInverse(f, p), T };
}

/** A fit that left drivers out: its frame, its drivers, the ones it left out (in driver order). */
type Drop = { f: Frame; drivers: readonly ProfileId[]; dropped: readonly ProfileId[] };

/** A race's fit: its last fit, that fit's drivers and each fit before it (each left drivers out); null: none. */
type Solution = { solved: Solved; drivers: ProfileId[]; drops: Drop[] } | null;

/**
 * The race's REML fit over its AI laps with a curve, refitted without the drivers it leaves unidentified (ruling Q1 a).
 */
const solveNoise = (race: RaceSession, curve: CurveRead): Solution =>
  solveFrom(
    race.laps.filter((l) => l.role === 'ai' && curve(l.tyre) !== null),
    curve,
  );

/** `solveNoise` from the laps `ai` on; `first`: the first fit already run (its frame and result). */
function solveFrom(ai: readonly FitLap[], curve: CurveRead, first?: { f: Frame; r: ReturnType<typeof remlFit> }): Solution {
  const stated = (l: FitLap): number => lossCurveAtMs(curve(l.tyre) as LossCurveMs, l.wearMid);
  let laps = ai;
  let given = first;
  const drops: Drop[] = [];
  while (laps.length > 0) {
    const drivers = sortedUnique(laps.map((l) => l.driver));
    const f = given === undefined ? frameOf(laps, stated, drivers) : given.f;
    const r = given === undefined ? remlFit(f, drivers) : given.r;
    given = undefined;
    if (r === null) return null;
    if (!('unidentified' in r)) return { solved: r, drivers, drops };
    drops.push({ f, drivers, dropped: r.unidentified });
    const dropped = new Set(r.unidentified);
    laps = laps.filter((l) => !dropped.has(l.driver));
  }
  return null;
}

/**
 * The base's fits that left drivers out (`drops`) run again at the curves `curve`, in order, each on its frame at
 * `curve` (`frameAt`: the same laps, drivers and design, the stated loss moved): `same` where each leaves out the drivers
 * the base's did; else the cold fit at `curve`, gone on from the first that leaves out others (the ones before it the
 * base's, so its laps those of the cold fit's own).
 */
function replayDrops(drops: readonly Drop[], curve: CurveRead, moved: ReadonlySet<ProfileId>): 'same' | Solution {
  for (const { f, drivers, dropped } of drops) {
    const at = frameAt(f, curve, moved);
    const r = remlFit(at, drivers);
    if (r !== null && 'unidentified' in r && r.unidentified.length === dropped.length && r.unidentified.every((dr, k) => dr === dropped[k])) continue;
    return solveFrom(
      f.d.rows.map((row) => row.lap),
      curve,
      { f: at, r },
    );
  }
  return 'same';
}

/** σ_d = √v_d of each AI driver whose variance from the REML information is a number (`varLogV` its inverse), keyed `ai|<driver>`. */
const aiNoise = (drivers: readonly ProfileId[], f: Frame, p: Lite, varLogV: readonly (readonly number[])[]): Map<string, { value: number; variance: number; df: number; laps: number }> => {
  const out = new Map<string, { value: number; variance: number; df: number; laps: number }>();
  drivers.forEach((dr, a) => {
    const v = p.v[a] as number;
    const value = Math.sqrt(v);
    // var(σ) = var(log v) · v / 4
    const variance = (((varLogV[a] as number[])[a] as number) * v) / 4;
    if (value > 0 && variance > 0 && Number.isFinite(variance)) out.set(`ai|${dr}`, { value, variance, df: p.df[a] as number, laps: f.n[a] as number });
  });
  return out;
};

/** Every role's scatter of a cold fit (no sensitivities): a secant's point whose warm start does not hold. */
function coldValues(race: RaceSession, curve: CurveRead, solution: Solution = solveNoise(race, curve)): Map<string, NoiseValue> {
  const out = new Map<string, NoiseValue>();
  const r = solution;
  if (r === null) return out;
  const { f, p, T } = r.solved;
  for (const [k, o] of aiNoise(r.drivers, f, p, invert(informationOf(f, p, T)))) out.set(k, { value: o.value, laps: o.laps });
  for (const [person, s] of personsScatter(race, curve, f, p.theta)) out.set(`human|${person}`, { value: s.value, laps: s.xs.length });
  return out;
}

/**
 * The race's fit (`fitNoise`) and its fit at moved curves (`at`, a secant's point; math §8.1, R18): each AI driver's
 * σ_d = √v_d with its variance from the REML information (by the delta method) and its sensitivity to each knot of
 * each compound's read curve; a driver left with less than one residual degree of freedom observes nothing in this
 * race, and the fit is made again without its laps (ruling Q1 a). A person's laps against the AI fit: its car's level
 * its own mean, σ² = Σ (x − x̄)² / (n − 1), the AI fit held fixed.
 */
export function noiseFit(race: RaceSession, read: CurveRead): NoiseFit {
  const curve = onceEach(read);
  const out = new Map<string, NoiseObs>();
  const solvedAll = solveNoise(race, curve);
  if (solvedAll === null) return { obs: out, at: (c) => coldValues(race, c) };
  const { drivers } = solvedAll;
  const { f, p, T } = solvedAll.solved;
  const { d, N, rowsOf } = f;
  const vs = p.v;
  const varLogV = invert(informationOf(f, p, T));
  const c = cOf(f, p);
  const Ac = ainvC(f, p, c);
  const Jinv = invert(jacobianOf(f, p, T, c, Ac));
  const AinvX = ainvX(f, p);
  const sens = drivers.map((): Record<ValueRef, number> => ({}));
  /** Per (compound, knot) the total ∂θ / ∂ knot, the v's moving with it (the persons' sensitivities read it). */
  const thetaP = new Map<ValueRef, Float64Array>();
  /** Per (compound, knot index) ∂v / ∂ knot: a secant's point starts from it. */
  const dvOf = new Map<string, number[]>();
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
        const o = i * N;
        for (let k = 0; k < N; k++) u[k] = (u[k] as number) + a * (AinvX[o + k] as number);
      }
      const thetaDot = new Float64Array(N);
      for (let k = 0; k < N; k++) thetaDot[k] = (gs[k] as number) * xWr - thetaS * (u[k] as number);
      // ∂G_d / ∂ knot = 2 (−θ_s Σ_d r ẋ − c_d · θ̇) + 2 Σ_d (ẋ_i − x_i · u)(x_i · g_s)
      const g = rowsOf.map((rs, a) => {
        let rx = 0;
        let tr = 0;
        for (const i of rs) {
          const xd = d.rows[i]?.lap.tyre === tyre ? xdot(i) : 0;
          rx += (p.resid[i] as number) * xd;
          tr += (xd - rowDot(f, i, u)) * rowDot(f, i, gs);
        }
        return 2 * (-thetaS * rx - cDot(f, p, a, thetaDot)) + 2 * tr;
      });
      const dv = Jinv.map((row) => -dot(row, g));
      dvOf.set(`${tyre}|${kj}`, dv);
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
  const ai = aiNoise(drivers, f, p, varLogV);
  drivers.forEach((dr, a) => {
    const o = ai.get(`ai|${dr}`);
    if (o !== undefined) out.set(`ai|${dr}`, { ...o, sensitivities: sens[a] as Record<ValueRef, number> });
  });
  for (const [k, o] of personsNoise(race, curve, f, p, thetaP)) out.set(k, o);
  const base = new Map([...out].map(([k, o]) => [k, { value: o.value, laps: o.laps }]));
  const tyresOf = (role: string): ProfileId[] => sortedUnique(race.laps.filter((l) => l.role === role).map((l) => l.tyre));
  const warm: Warm = { curve, drivers, f, p, Jinv, dvOf, base, drops: solvedAll.drops, aiTyres: tyresOf('ai'), humanTyres: tyresOf('human'), last: null };
  return { obs: out, at: (c) => warmValues(race, warm, c) };
}

/** A point's chord iteration's buffers: `liteAt`'s, J⁻¹ (row-major D × D), and its vectors (D each). */
type ChordWork = LiteWork & { H: Float64Array; G: Float64Array; vb: Float64Array; Gb: Float64Array; Hy: Float64Array; sH: Float64Array };

const chordWork = (r: Rows): ChordWork => {
  const D = r.n.length;
  const vec = (): Float64Array => new Float64Array(D);
  return { ...liteWork(r), H: new Float64Array(D * D), G: vec(), vb: vec(), Gb: vec(), Hy: vec(), sH: vec() };
};

/**
 * The REML equations G(v) = ss − v · df = 0 on the rows `rows` from `v0`: v ← v − H G(v), H the base's J⁻¹ (`Jinv`) with
 * Broyden's update at each step (H += (s − H y) sᵀ H / (sᵀ H y), s = Δv, y = ΔG; none where sᵀ H y is no non-zero number),
 * to Fisher scoring's tolerance. The solution and its values; null where a v leaves the positive numbers, a driver sinks
 * below one residual degree of freedom, a step does not contract, or it takes `MAX_STEPS`.
 */
function chordSolve(rows: Rows, v0: readonly number[], Jinv: readonly (readonly number[])[], wk: ChordWork): { v: number[]; at: Lite } | null {
  const D = v0.length;
  const { H, G, vb, Gb, Hy, sH } = wk;
  for (let a = 0; a < D; a++) for (let e = 0; e < D; e++) H[a * D + e] = (Jinv[a] as number[])[e] as number;
  let v = [...v0];
  let previous = Number.POSITIVE_INFINITY;
  for (let step = 0; step < MAX_STEPS; step++) {
    for (const x of v) if (!(x > 0 && Number.isFinite(x))) return null;
    const at = liteAt(rows, v, wk);
    for (let a = 0; a < D; a++) {
      const df = at.df[a] as number;
      const va = v[a] as number;
      // `sinkingOf`
      if (df < 1 && (at.ss[a] as number) / va < df) return null;
      G[a] = (at.ss[a] as number) - va * df;
    }
    if (step > 0) {
      // s = v − vb in vb, y = G − Gb in Gb
      for (let a = 0; a < D; a++) {
        vb[a] = (v[a] as number) - (vb[a] as number);
        Gb[a] = (G[a] as number) - (Gb[a] as number);
      }
      let denom = 0;
      for (let a = 0; a < D; a++) {
        let hy = 0;
        let sh = 0;
        for (let e = 0; e < D; e++) {
          hy += (H[a * D + e] as number) * (Gb[e] as number);
          sh += (vb[e] as number) * (H[e * D + a] as number);
        }
        Hy[a] = hy;
        sH[a] = sh;
      }
      for (let a = 0; a < D; a++) denom += (vb[a] as number) * (Hy[a] as number);
      if (denom !== 0 && Number.isFinite(denom)) {
        for (let a = 0; a < D; a++) {
          const c = ((vb[a] as number) - (Hy[a] as number)) / denom;
          for (let e = 0; e < D; e++) H[a * D + e] = (H[a * D + e] as number) + c * (sH[e] as number);
        }
      }
    }
    const next = new Array<number>(D);
    let change = 0;
    for (let a = 0; a < D; a++) {
      let s = 0;
      for (let e = 0; e < D; e++) s += (H[a * D + e] as number) * (G[e] as number);
      const va = v[a] as number;
      next[a] = va - s;
      change = Math.max(change, Math.abs((va - s) / va - 1));
      vb[a] = va;
      Gb[a] = G[a] as number;
    }
    if (!(change < previous)) return null;
    v = next;
    // at least linear convergence, as Fisher scoring's: its tolerance
    if (change <= TOLERANCE) return { v, at };
    previous = change;
  }
  return null;
}

/** The base fit's own observations (`noiseFit`'s): the curves read, each driver role's scatter at the base's solution. */
export const fitNoise = (race: RaceSession, curve: CurveRead): Map<string, NoiseObs> => noiseFit(race, curve).obs;

/**
 * What a secant's point starts from: the base fit's curves, drivers, frame, solution, Jacobian's inverse and ∂v / ∂ knot,
 * its values and the fits before it that left drivers out; `last`: the last point's one moved knot (key
 * `<tyre>|<knot index>`), its move and its solution.
 */
type Warm = {
  curve: CurveRead;
  drivers: readonly ProfileId[];
  f: Frame;
  p: Lite;
  Jinv: number[][];
  dvOf: ReadonlyMap<string, number[]>;
  base: ReadonlyMap<string, NoiseValue>;
  drops: readonly Drop[];
  /** The compounds of the race's AI laps, and of its persons' laps. */
  aiTyres: readonly ProfileId[];
  humanTyres: readonly ProfileId[];
  last: { key: string; by: number; v: readonly number[] } | null;
  /** The points' chord buffers (the frame's sizes; made at the first point that fits). */
  work?: ChordWork;
};

/** `curve` read once per compound. */
const onceEach = (curve: CurveRead): CurveRead => {
  const seen = new Map<ProfileId, LossCurveMs | null>();
  return (tyre) => {
    let c = seen.get(tyre);
    if (c === undefined) {
      c = curve(tyre);
      seen.set(tyre, c);
    }
    return c;
  };
};

const sameCurve = (a: LossCurveMs | null, b: LossCurveMs | null): boolean => (a === null || b === null ? a === b : a.every((x, k) => x === b[k]));

/**
 * The fit at the curves `curve` (a secant's point), warm-started from the base's solution: the base's drivers, the
 * changed compounds' rows at their stated loss under the moved curve, the v's moved by ∂v / ∂ knot times each knot's
 * move (one knot moved as the last point moved it: with the curvature that point's solution gives), then the REML
 * equations G(v) = 0 by `chordSolve` (the base's J⁻¹ with Broyden's updates) to Fisher scoring's tolerance. A base whose
 * fits left drivers out: each of those fits run again at `curve` first (`replayDrops`), the cold fit gone on from there
 * where they leave other drivers out. Cold where the laps that enter change, a driver sinks below one residual degree of
 * freedom, or the chord does not contract.
 */
function warmValues(race: RaceSession, w: Warm, read: CurveRead): Map<string, NoiseValue> {
  const curve = onceEach(read);
  const { f, p } = w;
  const { d } = f;
  // the same laps enter: every AI lap on a compound with a curve
  if (w.aiTyres.some((tyre) => (curve(tyre) === null) !== (w.curve(tyre) === null))) return coldValues(race, curve);
  // the compounds whose curves moved
  const changed = new Set([...w.aiTyres, ...w.humanTyres].filter((tyre) => !sameCurve(curve(tyre), w.curve(tyre))));
  // the fits that left drivers out (the first one's laps every AI lap with a curve): the same drivers out, or the cold fit
  if (w.drops.length > 0 && w.aiTyres.some((tyre) => changed.has(tyre))) {
    const replayed = replayDrops(w.drops, curve, changed);
    if (replayed !== 'same') return coldValues(race, curve, replayed);
  }
  const moved = [...d.scaleIndex.keys()].filter((tyre) => changed.has(tyre));
  // the persons read every compound's curve (their own laps' stated loss) and the AI fit's θ
  const personsMoved = w.humanTyres.some((tyre) => changed.has(tyre));
  if (moved.length === 0 && !personsMoved) return new Map(w.base);
  let v: number[] = [...p.v];
  let at: Lite = p;
  if (moved.length > 0) {
    const rows: Rows = frameAt(f, curve, changed);
    // the predictor: the base's v moved by its derivatives in the moved knots; one knot moved as the last point moved
    // it (the secant's other point): its curvature from that point's solution too
    const knots: { key: string; by: number }[] = [];
    for (const tyre of moved) {
      const now = curve(tyre) as LossCurveMs;
      const was = w.curve(tyre) as LossCurveMs;
      for (let kj = 0; kj < now.length; kj++) {
        const by = (now[kj] as number) - (was[kj] as number);
        if (by !== 0) knots.push({ key: `${tyre}|${kj}`, by });
      }
    }
    for (const { key, by } of knots) {
      const dv = w.dvOf.get(key);
      if (dv !== undefined) v = v.map((x, a) => x + by * (dv[a] as number));
    }
    const one = knots.length === 1 ? (knots[0] as { key: string; by: number }) : null;
    const last = w.last;
    if (one !== null && last !== null && last.key === one.key && last.by !== one.by) {
      const dv = w.dvOf.get(one.key);
      const r = one.by / last.by;
      // v(δ) = v̂ + a δ + b δ²: b δ² = (v(δ') − v̂ − a δ') (δ / δ')²
      if (dv !== undefined) v = v.map((x, a) => x + ((last.v[a] as number) - (p.v[a] as number) - last.by * (dv[a] as number)) * r * r);
    }
    const solved = chordSolve(rows, v, w.Jinv, (w.work ??= chordWork(rows)));
    if (solved === null || solved.at.df.some((x) => x < 1)) return coldValues(race, curve);
    ({ v, at } = solved);
    w.last = one === null ? null : { key: one.key, by: one.by, v };
  }
  // the base's AI drivers (those its information gave a variance)
  const out = new Map<string, NoiseValue>();
  w.drivers.forEach((dr, a) => {
    const o = w.base.get(`ai|${dr}`);
    const value = Math.sqrt(v[a] as number);
    if (o !== undefined && value > 0) out.set(`ai|${dr}`, { value, laps: o.laps });
  });
  for (const [person, s] of personsScatter(race, curve, f, at.theta)) out.set(`human|${person}`, { value: s.value, laps: s.xs.length });
  return out;
}

/** One person's laps against the AI fit `theta`: each lap's residual with its columns, compound, curve basis and compound scale; their mean and scatter. */
type PersonScatter = { xs: { x: number; cols: Cols; tyre: ProfileId; basis: number[]; thetaS: number }[]; mean: number; m: number; value: number };

/** The persons' scatter around the AI fit `theta` (its lap effects, compound offsets and scales), each car's level its own mean. */
function personsScatter(race: RaceSession, curve: CurveRead, f: Frame, theta: Float64Array): Map<ProfileId, PersonScatter> {
  const out = new Map<ProfileId, PersonScatter>();
  const { d } = f;
  const people = sortedUnique(race.laps.filter((l) => l.role === 'human').map((l) => l.driver));
  for (const person of people) {
    const xs: PersonScatter['xs'] = [];
    for (const l of race.laps) {
      const c = curve(l.tyre);
      if (l.role !== 'human' || l.driver !== person || c === null) continue;
      const li = d.lapIndex.get(l.lap);
      const sj = d.scaleIndex.get(l.tyre);
      if (li === undefined || sj === undefined) continue;
      const tj = d.tyreIndex.get(l.tyre);
      const pc = colsOf([[li, 1], ...(tj === undefined ? [] : [[d.nLaps + tj, 1] as const]), [d.nLaps + sj, lossCurveAtMs(c, l.wearMid)]]);
      xs.push({ x: l.ms - f.centre - dotCols(pc, theta), cols: pc, tyre: l.tyre, basis: curveBasis(l.wearMid), thetaS: theta[d.nLaps + sj] as number });
    }
    const m = xs.length - 1;
    if (m < 1) continue;
    const mean = xs.reduce((acc, o) => acc + o.x, 0) / xs.length;
    const value = Math.sqrt(xs.reduce((acc, o) => acc + (o.x - mean) ** 2, 0) / m);
    if (value > 0) out.set(person, { xs, mean, m, value });
  }
  return out;
}

/** The persons' scatter around the AI fit `p` with its variance and sensitivities (`thetaP`: ∂θ / ∂ each knot). */
function personsNoise(race: RaceSession, curve: CurveRead, f: Frame, p: Parts, thetaP: ReadonlyMap<ValueRef, Float64Array>): Map<string, NoiseObs> {
  const out = new Map<string, NoiseObs>();
  for (const [person, { xs, mean, m, value }] of personsScatter(race, curve, f, p.theta)) {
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

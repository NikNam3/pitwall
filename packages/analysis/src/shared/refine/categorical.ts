// R87's joint odds refinement (run5 revision §2.4, review 3 N7; math §3, §8.1, §8.2): a categorical observation (a
// session's events, each drawn from one of K levels by log-odds against the last, the reference) refines a profile's
// K − 1 odds jointly, by numeric integration over their Student-t levels against the events' multinomial likelihood,
// as a product rule over the odds (R43's quadrature in two dimensions), never coordinate-wise.
//
// Per odds j: θ_j,s = v_j + u_j,round + u_j,session (math §3.2), v_j the learned value ± its term's start variance, each
// level Student-t (its recorded ν). Event e of session s: P(level i) = softmax(θ_s + offsets_e)_i with the reference's
// log-odds 0; its observation `posteriors[e]` is its likelihood of each level up to a factor, so the session's
// likelihood is Π_e Σ_i posteriors[e][i] · P(level i).
// - The round level ρ: the learned value with its term variance and τ_round (Student-t), each other session's likelihood
//   with its own session level (normal, τ_session per odds) integrated out;
// - this session's θ: the round level widened by τ_session (its predictive variance τ² · ν / (ν − 2)), times this
//   session's own likelihood; without other sessions the product of each odds' Student-t (round and session level in
//   one scale); 'new' (the next session): no own events, the round widened.
// The sensitivities to the level values the posteriors read (`pit-stop.levelMs.*`, `.levelJitterMs`) pass by secants
// (math §8.1): the caller names each secant's points (`Shift`), each a full integral of the sessions shifted there.
//
// The integrals (simulator switch Task O): each figure is a ratio of sums over a tensor grid of trapezoid nodes, a
// uniform core mapped by sinh beyond it so each Student-t's tails are integrated in full, out to where the variance
// beyond is a `TAIL_SHARE` of the t's (never truncated at a number of posterior sds). The grid is placed on the
// unshifted posterior (placing grids recentred until they resolve it) and serves every secant's shifted sessions too.
// With one other session the round level needs no blur: ρ and that session's level integrate out per odds through the
// t's normal scale mixture (ρ | λ ~ N(v, s²/λ), λ ~ Γ(ν/2, ν/2)), so the round's moments are sums over that session's
// θ. One event's likelihood is linear in its posterior row, so its figures (every secant's included) are its row times
// each level's sums on the grid, which the pass's joints of equal levels and offsets share (`LevelSums`).
import type { CategoricalObservation } from '@pitwall/engine/readers';

/** One odds' learned value and levels on the log-odds scale. */
export type JointLevel = { value: number; termVar: number; tauRound: number; tauSession: number; nu: number };

/** One session's categorical observation. */
export type CategoricalSession = { session: string; obs: CategoricalObservation };

type V2 = [number, number];
type M2 = [V2, V2];
/** A 2-D posterior's mean and covariance. */
export type Joint2 = { mean: V2; cov: M2 };

/** The joint odds' figures: their round level and the target session's θ. */
export type JointFigures = { round: Joint2; session: Joint2 };

/** A secant's point (math §8.1): every session's event posteriors moved by `by` × their sensitivity to `ref`, floored at 0. */
export type Shift = { ref: string; by: number };

/**
 * A placed grid's uniform core spans its prior's and its centre's ± `CORE_HALF` scales, its step at most `CORE_SHARE` of
 * the narrower scale and at most `LOGIT_STEP` on the log-odds scale (the softmax's transitions are a log-odds unit wide;
 * a few events leave the posterior wide); beyond, its step grows by cosh at `TAIL_H` a node. It resolves a posterior
 * whose mean ± `BULK` sds lies within its centre's core and whose sd is at least its step / `RESOLVE`.
 */
const CORE_SHARE = 0.7;
const LOGIT_STEP = 2.5;
const CORE_HALF = 4;
const TAIL_H = 0.7;
const BULK = 2;
const RESOLVE = 0.8;
/** The share of a Student-t's variance its tail beyond the grid's reach may leave out. */
const TAIL_SHARE = 1e-4;
/** At most this many events: the likelihood as a product of probabilities; more: summed in logs (no underflow). */
const LINEAR_EVENTS = 32;
/** The several-sessions grid: its uniform core's step as a share of the narrowest scale it must resolve, its half-width in posterior sds (plus `CORE_TAU` session sds). */
const CORE_STEP = 0.4;
const CORE_SDS = 8;
const CORE_TAU = 6;
/** Placing passes at most. */
const PLACINGS = 8;
/** The scale mixture's window around a node's peak in y = log λ, in the mixture's sds. */
const Y_SDS = 6;
/** A log-odds beyond ± this saturates the softmax (no overflow of its exponentials). */
const EXP_CAP = 700;

const tFactor = (nu: number): number => (Number.isFinite(nu) && nu > 2 ? nu / (nu - 2) : 1);

/** How far, in its scales, a Student-t's tail reaches before the variance beyond is `TAIL_SHARE` of its own. */
const tailReach = (nu: number): number => (!Number.isFinite(nu) ? 12 : nu <= 2 ? 1e4 : Math.min(1e4, Math.max(12, TAIL_SHARE ** (-1 / (nu - 2)))));

/** The Student-t's density at `z` scales from its centre, up to a constant (ν = ∞: the normal). */
const tDensity = (z: number, nu: number): number => (Number.isFinite(nu) ? (1 + (z * z) / nu) ** (-(nu + 1) / 2) : Math.exp(-0.5 * z * z));

// ---------------------------------------------------------------------------------------------------------------------
// Grids

/** One axis's nodes and trapezoid weights; `c` the centre the moments are taken about. */
type Axis = { x: Float64Array; w: Float64Array; c: number };
type Grid = [Axis, Axis];

/**
 * A uniform core over [lo, hi] at most `step` apart, then sinh tails (the core's step growing by cosh at `TAIL_H` a
 * node) out to `c ± reach`; moments about `c`.
 */
const coreAxis = (c: number, lo: number, hi: number, step: number, reach: number): Axis => {
  const n = Math.max(2, Math.ceil((hi - lo) / step));
  const h = (hi - lo) / n;
  const tail = (beyond: number): number => Math.max(1, Math.ceil(Math.asinh((TAIL_H * Math.max(0, beyond)) / h) / TAIL_H));
  const left = tail(lo - (c - reach));
  const right = tail(c + reach - hi);
  const x = new Float64Array(left + n + 1 + right);
  const w = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const k = i - left;
    const u = k < 0 ? -k : k > n ? k - n : 0;
    const out = (h * Math.sinh(TAIL_H * u)) / TAIL_H;
    x[i] = k < 0 ? lo - out : k > n ? hi + out : lo + k * h;
    w[i] = h * Math.cosh(TAIL_H * u);
  }
  return { x, w, c };
};

// ---------------------------------------------------------------------------------------------------------------------
// Observations and their likelihood on a grid

/** An observation's events grouped: each distinct (posteriors, offsets, sensitivities) row once with its count, flat. */
type Compiled = { rows: number; w: Float64Array; o: Float64Array; count: Float64Array; d: ReadonlyMap<string, Float64Array>; events: number };

function compile(obs: CategoricalObservation): Compiled {
  if (obs.levels !== 3) throw new Error(`jointOdds: ${obs.levels} levels; the product rule here is two-dimensional (three levels)`);
  const refs = Object.keys(obs.sensitivities).sort();
  const sens = refs.map((r) => obs.sensitivities[r as keyof typeof obs.sensitivities] as readonly (readonly number[] | undefined)[]);
  const at = (row: readonly number[] | undefined, i: number): number => (row?.[i] as number | undefined) ?? 0;
  if (obs.posteriors.length === 1) {
    // one event: its own row, nothing to group
    const w = obs.posteriors[0];
    const o = obs.offsets[0];
    return {
      rows: 1,
      w: Float64Array.of(at(w, 0), at(w, 1), at(w, 2)),
      o: Float64Array.of(at(o, 0), at(o, 1)),
      count: Float64Array.of(1),
      d: new Map(refs.map((r, k) => [r, Float64Array.of(at(sens[k]?.[0], 0), at(sens[k]?.[0], 1), at(sens[k]?.[0], 2))])),
      events: 1,
    };
  }
  const index = new Map<string, number>();
  const ws: number[] = [];
  const os: number[] = [];
  const ds: number[][] = refs.map(() => []);
  const counts: number[] = [];
  for (let e = 0; e < obs.posteriors.length; e++) {
    const w = obs.posteriors[e] as readonly number[];
    const o = (obs.offsets[e] as readonly number[] | undefined) ?? [];
    const wRow = [0, 1, 2].map((i) => (w[i] as number | undefined) ?? 0);
    const oRow = [0, 1].map((j) => (o[j] as number | undefined) ?? 0);
    const dRows = sens.map((s) => [0, 1, 2].map((i) => (s[e]?.[i] as number | undefined) ?? 0));
    const key = `${wRow.join(',')}|${oRow.join(',')}|${dRows.map((r) => r.join(',')).join('|')}`;
    const at = index.get(key);
    if (at !== undefined) counts[at] = (counts[at] as number) + 1;
    else {
      index.set(key, counts.length);
      counts.push(1);
      ws.push(...wRow);
      os.push(...oRow);
      dRows.forEach((r, k) => (ds[k] as number[]).push(...r));
    }
  }
  return {
    rows: counts.length,
    w: Float64Array.from(ws),
    o: Float64Array.from(os),
    count: Float64Array.from(counts),
    d: new Map(refs.map((r, k) => [r, Float64Array.from(ds[k] as number[])])),
    events: obs.posteriors.length,
  };
}

/** The posteriors of `c`'s rows at a shift (the unshifted ones for none). */
const rowsAt = (c: Compiled, shift: Shift | null): Float64Array => {
  const d = shift === null ? undefined : c.d.get(shift.ref);
  if (shift === null || d === undefined) return c.w;
  const out = new Float64Array(c.w.length);
  for (let k = 0; k < out.length; k++) out[k] = Math.max(0, (c.w[k] as number) + shift.by * (d[k] as number));
  return out;
};

/**
 * Whether a shift leaves some event of `sessions` with an all-zero posterior row (simulator switch Task O Q2, ruled b):
 * that shifted session then has no likelihood anywhere, so no fit is possible at that secant's point.
 */
export const emptiesRow = (cache: JointCache, sessions: readonly CategoricalSession[], shifts: readonly Shift[]): boolean =>
  shifts.some((shift) =>
    sessions.some((s) => {
      const c = compiledIn(cache, s.obs);
      if (!c.d.has(shift.ref)) return false;
      const w = rowsAt(c, shift);
      for (let r = 0; r < c.rows; r++) if (!((w[3 * r] as number) + (w[3 * r + 1] as number) + (w[3 * r + 2] as number) > 0)) return true;
      return false;
    }),
  );

/** `exp` of each node of `a` plus `o`, the exponent capped (the softmax saturates long before). */
const expsOf = (a: Axis, o: number): Float64Array => {
  const out = new Float64Array(a.x.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.exp(Math.min(EXP_CAP, Math.max(-EXP_CAP, (a.x[i] as number) + o)));
  return out;
};

/** One distinct offset pair's softmax on a grid: each axis's exponentials and each node's inverse denominator. */
type Softmax = { e0: Float64Array; e1: Float64Array; inv: Float64Array };

/**
 * The likelihood of `obs` (several observations: their product) on grid `g`, asked per shift (null: unshifted): at every
 * node (axis 0 outer), up to a constant of its own, the product of the events' probabilities up to `LINEAR_EVENTS`
 * events, else summed in logs and scaled to a maximum of 1. Its softmax tables serve every shift asked of it.
 */
function likelihoodOn(g: Grid, obs: readonly Compiled[]): (shift: Shift | null) => Float64Array {
  const [a, b] = g;
  const n0 = a.x.length;
  const n1 = b.x.length;
  const linear = obs.reduce((s, c) => s + c.events, 0) <= LINEAR_EVENTS;
  const byOffsets = new Map<string, Softmax>();
  const softmaxOf = (o0: number, o1: number): Softmax => {
    const key = `${o0},${o1}`;
    let s = byOffsets.get(key);
    if (s === undefined) {
      const e0 = expsOf(a, o0);
      const e1 = expsOf(b, o1);
      const inv = new Float64Array(n0 * n1);
      for (let i = 0; i < n0; i++) {
        const x = (e0[i] as number) + 1;
        for (let j = 0; j < n1; j++) inv[i * n1 + j] = 1 / (x + (e1[j] as number));
      }
      s = { e0, e1, inv };
      byOffsets.set(key, s);
    }
    return s;
  };
  const tables = obs.map((c) => Array.from({ length: c.rows }, (_, r) => softmaxOf(c.o[2 * r] as number, c.o[2 * r + 1] as number)));
  return (shift) => {
    const l = new Float64Array(n0 * n1).fill(linear ? 1 : 0);
    obs.forEach((c, ci) => {
      const w = rowsAt(c, shift);
      for (let r = 0; r < c.rows; r++) {
        const { e0, e1, inv } = (tables[ci] as Softmax[])[r] as Softmax;
        const count = c.count[r] as number;
        const p0 = w[3 * r] as number;
        const p1 = w[3 * r + 1] as number;
        const p2 = w[3 * r + 2] as number;
        for (let i = 0; i < n0; i++) {
          const base = p0 * (e0[i] as number) + p2;
          const row = i * n1;
          for (let j = 0; j < n1; j++) {
            const f = (base + p1 * (e1[j] as number)) * (inv[row + j] as number);
            if (!linear) l[row + j] = (l[row + j] as number) + count * Math.log(f);
            else if (count === 1) l[row + j] = (l[row + j] as number) * f;
            else l[row + j] = (l[row + j] as number) * f ** count;
          }
        }
      }
    });
    if (!linear) {
      let max = Number.NEGATIVE_INFINITY;
      for (let k = 0; k < l.length; k++) if ((l[k] as number) > max) max = l[k] as number;
      for (let k = 0; k < l.length; k++) l[k] = Math.exp((l[k] as number) - max);
    }
    return l;
  };
}

/** The likelihood of `obs` on `g` per shift (index 0 unshifted). */
const likelihoods = (g: Grid, obs: readonly Compiled[], shifts: readonly (Shift | null)[]): Float64Array[] => shifts.map(likelihoodOn(g, obs));

// ---------------------------------------------------------------------------------------------------------------------
// Moments

/** One axis's moment weights: each node's density weight `q`, `q · E[y − c | node]`, `q · E[(y − c)² | node]` (y the quantity whose moments are taken). */
type Weights = { q: Float64Array; a: Float64Array; b: Float64Array; c: number };

/** An axis's weights of its own coordinate under the per-node density `dens` (trapezoid weight times it). */
const coordinateWeights = (ax: Axis, dens: (x: number) => number): Weights => {
  const n = ax.x.length;
  const q = new Float64Array(n);
  const a = new Float64Array(n);
  const b = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const y = (ax.x[i] as number) - ax.c;
    const p = (ax.w[i] as number) * dens(ax.x[i] as number);
    q[i] = p;
    a[i] = p * y;
    b[i] = p * y * y;
  }
  return { q, a, b, c: ax.c };
};

/** The moments of a 2-D density `l` (axis 0 outer) times the separable weights `w0`, `w1`. */
function momentsOf(l: Float64Array, w0: Weights, w1: Weights): Joint2 {
  const n0 = w0.q.length;
  const n1 = w1.q.length;
  let z = 0;
  let m0 = 0;
  let m1 = 0;
  let s00 = 0;
  let s11 = 0;
  let s01 = 0;
  for (let i = 0; i < n0; i++) {
    let t0 = 0;
    let t1 = 0;
    let t2 = 0;
    const row = i * n1;
    for (let j = 0; j < n1; j++) {
      const p = l[row + j] as number;
      t0 += p * (w1.q[j] as number);
      t1 += p * (w1.a[j] as number);
      t2 += p * (w1.b[j] as number);
    }
    const q = w0.q[i] as number;
    const a = w0.a[i] as number;
    z += q * t0;
    m0 += a * t0;
    m1 += q * t1;
    s00 += (w0.b[i] as number) * t0;
    s11 += q * t2;
    s01 += a * t1;
  }
  return fromSums(z, m0, m1, s00, s11, s01, w0.c, w1.c);
}

/** A 2-D posterior from its weighted sums about (c0, c1): total, first and second moments. */
const fromSums = (z: number, m0: number, m1: number, s00: number, s11: number, s01: number, c0: number, c1: number): Joint2 => {
  const e0 = m0 / z;
  const e1 = m1 / z;
  const c01 = s01 / z - e0 * e1;
  return {
    mean: [c0 + e0, c1 + e1],
    cov: [
      [s00 / z - e0 * e0, c01],
      [c01, s11 / z - e1 * e1],
    ],
  };
};

/**
 * One event's likelihood is linear in its posterior row: Σ_i w_i P_i at every node, P_i the softmax's probability of
 * level i. So its moments are those of each level's P_i, combined by the row (`fromLevelSums`): the grid's work once per
 * (grid, offsets), every secant's shifted row by a few products.
 */
type LevelSums = { place: Float64Array; out: Float64Array; c0: number; c1: number };

/** Level l's six sums in `to` at axis-0 node weights (q, a, b) from its axis-1 sums (tq, ta, tb), as `momentsOf` combines them. */
const addLevel = (to: Float64Array, l: number, q: number, a: number, b: number, tq: number, ta: number, tb: number): void => {
  const k = 6 * l;
  to[k] = (to[k] as number) + q * tq;
  to[k + 1] = (to[k + 1] as number) + a * tq;
  to[k + 2] = (to[k + 2] as number) + q * ta;
  to[k + 3] = (to[k + 3] as number) + b * tq;
  to[k + 4] = (to[k + 4] as number) + q * tb;
  to[k + 5] = (to[k + 5] as number) + a * ta;
};

/**
 * Per level i (6 apiece): Σ P_i · w0 ⊗ w1 for total, first and second moments (as `momentsOf`), P_i on `g` at offsets
 * (o0, o1), for the place and the out weights; one sweep where the two share their density weights `q` (or are one).
 */
function levelSumsOf(g: Grid, place: readonly [Weights, Weights], out: readonly [Weights, Weights], o0: number, o1: number): { place: Float64Array; out: Float64Array } {
  const [p0, p1] = place;
  const [r0, r1] = out;
  const same = out === place;
  if (!same && (r0.q !== p0.q || r1.q !== p1.q)) return { place: levelSumsOf(g, place, place, o0, o1).place, out: levelSumsOf(g, out, out, o0, o1).place };
  const e0 = expsOf(g[0], o0);
  const e1 = expsOf(g[1], o1);
  const n0 = p0.q.length;
  const n1 = p1.q.length;
  const sp = new Float64Array(18);
  const so = same ? sp : new Float64Array(18);
  for (let i = 0; i < n0; i++) {
    const ei = e0[i] as number;
    const x0 = ei + 1;
    // Σ_j over axis 1 of P_2 = 1 / (e0 + e1 + 1) and P_1 = e1 · P_2 times each weight; P_0 = e0 · P_2
    let q1 = 0;
    let a1 = 0;
    let b1 = 0;
    let q2 = 0;
    let a2 = 0;
    let b2 = 0;
    let ra1 = 0;
    let rb1 = 0;
    let ra2 = 0;
    let rb2 = 0;
    for (let j = 0; j < n1; j++) {
      const ej = e1[j] as number;
      const inv = 1 / (x0 + ej);
      const wq = (p1.q[j] as number) * inv;
      const wa = (p1.a[j] as number) * inv;
      const wb = (p1.b[j] as number) * inv;
      const va = (r1.a[j] as number) * inv;
      const vb = (r1.b[j] as number) * inv;
      q2 += wq;
      a2 += wa;
      b2 += wb;
      ra2 += va;
      rb2 += vb;
      q1 += wq * ej;
      a1 += wa * ej;
      b1 += wb * ej;
      ra1 += va * ej;
      rb1 += vb * ej;
    }
    const q = p0.q[i] as number;
    const a = p0.a[i] as number;
    const b = p0.b[i] as number;
    addLevel(sp, 0, q, a, b, q2 * ei, a2 * ei, b2 * ei);
    addLevel(sp, 1, q, a, b, q1, a1, b1);
    addLevel(sp, 2, q, a, b, q2, a2, b2);
    if (same) continue;
    const ra = r0.a[i] as number;
    const rb = r0.b[i] as number;
    addLevel(so, 0, q, ra, rb, q2 * ei, ra2 * ei, rb2 * ei);
    addLevel(so, 1, q, ra, rb, q1, ra1, rb1);
    addLevel(so, 2, q, ra, rb, q2, ra2, rb2);
  }
  return { place: sp, out: so };
}

/** The moments of one event's likelihood with posterior row `w`, from its level sums. */
const fromLevelSums = (s: Float64Array, w: Float64Array, c0: number, c1: number): Joint2 => {
  const [w0, w1, w2] = [w[0] as number, w[1] as number, w[2] as number];
  const f = (k: number): number => w0 * (s[k] as number) + w1 * (s[6 + k] as number) + w2 * (s[12 + k] as number);
  return fromSums(f(0), f(1), f(2), f(3), f(4), f(5), c0, c1);
};

const sdsOf = (j: Joint2): V2 => [Math.sqrt(Math.max(j.cov[0][0], 0)), Math.sqrt(Math.max(j.cov[1][1], 0))];

/**
 * A posterior on a placed grid: where it starts (centre, scale per axis), each axis's reach from a centre, its per-axis
 * weights on a grid (`place`: of the grid's own coordinate, for placing it; `out`: of the figures it gives), and a tilt of
 * each shift's likelihood by a prior not separable over the axes (`v`: the shift's index).
 */
type Problem = {
  /** What fixes its start, scale, reach and weights (its kind and levels): two problems of one key share a grid's level sums. */
  key: string;
  start: V2;
  scale: V2;
  reach: (c: V2) => V2;
  weights: (g: Grid) => { place: [Weights, Weights]; out: [Weights, Weights] };
  tilt?: (g: Grid, l: Float64Array, v: number) => Float64Array;
};

/**
 * `p`'s figures per shift (index 0 unshifted, null) on one grid placed on its unshifted posterior: the grid at `p.start`
 * first, recentred on its moments (its scale their sds, at most 8 × narrower a pass) until it resolves the posterior
 * (`replaced`); every shift on that grid. One event without a tilt: by its level sums (`LevelSums`), shared within the
 * pass by every problem of the same key, grid and offsets.
 */
function fitted(cache: JointCache, p: Problem, obs: readonly Compiled[], shifts: readonly (Shift | null)[]): Joint2[] {
  if (p.tilt === undefined && obs.length === 1 && (obs[0] as Compiled).events === 1) return fittedOne(cache, p, obs[0] as Compiled, shifts);
  let c: V2 = p.start;
  let s: V2 = p.scale;
  for (let k = 0; ; k++) {
    const g = gridOf(p, c, s);
    const lik = likelihoodOn(g, obs);
    const w = p.weights(g);
    const tilted = (l: Float64Array, v: number): Float64Array => (p.tilt === undefined ? l : p.tilt(g, l, v));
    const base = tilted(lik(null), 0);
    const next = k >= PLACINGS ? null : replaced(p, momentsOf(base, w.place[0], w.place[1]), c, s);
    if (next === null) return [momentsOf(base, w.out[0], w.out[1]), ...shifts.slice(1).map((sh, v) => momentsOf(tilted(lik(sh), v + 1), w.out[0], w.out[1]))];
    [c, s] = next;
  }
}

/** `fitted` of one event without a tilt: by its level sums on the grid (`LevelSums`), each figure its row's products. */
function fittedOne(cache: JointCache, p: Problem, ev: Compiled, shifts: readonly (Shift | null)[]): Joint2[] {
  let c: V2 = p.start;
  let s: V2 = p.scale;
  for (let k = 0; ; k++) {
    const sums = levelSumsIn(cache, p, k === 0 ? null : [c, s], ev.o[0] as number, ev.o[1] as number);
    const next = k >= PLACINGS ? null : replaced(p, fromLevelSums(sums.place, ev.w, sums.c0, sums.c1), c, s);
    if (next === null) return shifts.map((sh) => fromLevelSums(sums.out, rowsAt(ev, sh), sums.c0, sums.c1));
    [c, s] = next;
  }
}

/** A placed grid's core step on an axis at scale `s` of a prior of scale `prior` (`CORE_SHARE`, `LOGIT_STEP`). */
const coreStep = (s: number, prior: number): number => Math.min(CORE_SHARE * Math.min(s, prior), LOGIT_STEP);

/**
 * `p`'s grid at centre `c`, scale `s`: per axis a uniform core over the prior's ± `CORE_HALF` scales and the centre's
 * ± `CORE_HALF` scales, its step resolving the narrower (`coreStep`); sinh tails to its reach.
 */
const gridOf = (p: Problem, c: V2, s: V2): Grid => {
  const r = p.reach(c);
  const axis = (j: 0 | 1): Axis => {
    const lo = Math.min(p.start[j] - CORE_HALF * p.scale[j], c[j] - CORE_HALF * s[j]);
    const hi = Math.max(p.start[j] + CORE_HALF * p.scale[j], c[j] + CORE_HALF * s[j]);
    return coreAxis(c[j], lo, hi, coreStep(s[j], p.scale[j]), r[j]);
  };
  return [axis(0), axis(1)];
};

/**
 * The next grid's centre and scale for a posterior `m` on `p`'s grid at `c`, `s`; null where that grid resolves it (its
 * mean ± `BULK` sds within the centre's core, the core step at most `RESOLVE` of its sd).
 */
const replaced = (p: Problem, m: Joint2, c: V2, s: V2): [V2, V2] | null => {
  const sd = sdsOf(m);
  const resolves = (j: 0 | 1): boolean => Math.abs(m.mean[j] - c[j]) + BULK * sd[j] <= CORE_HALF * s[j] && coreStep(s[j], p.scale[j]) <= RESOLVE * sd[j];
  if (resolves(0) && resolves(1)) return null;
  return [[...m.mean], [Math.max(sd[0], s[0] / 8), Math.max(sd[1], s[1] / 8)]];
};

/** The level sums of `p`'s grid at `at` (centre and scale; null: its start), offsets (o0, o1), once per pass. */
const levelSumsIn = (cache: JointCache, p: Problem, at: readonly [V2, V2] | null, o0: number, o1: number): LevelSums => {
  const key = at === null ? `${p.key}|${o0},${o1}` : `${p.key}|${o0},${o1}|${at[0][0]},${at[0][1]},${at[1][0]},${at[1][1]}`;
  let sums = cache.sums.get(key);
  if (sums === undefined) {
    const g = at === null ? gridOf(p, p.start, p.scale) : gridOf(p, at[0], at[1]);
    const w = p.weights(g);
    sums = { ...levelSumsOf(g, w.place, w.out, o0, o1), c0: g[0].c, c1: g[1].c };
    cache.sums.set(key, sums);
  }
  return sums;
};

// ---------------------------------------------------------------------------------------------------------------------
// The figures

/** One odds' figures on the log-odds scale: learned value, the round level's scale, τ_session, ν. */
type Odds = { v: number; sdRound: number; tauS: number; nu: number };

/** The round level's prior moments (no other session): the learned value, the round scale's square. */
const roundPrior = (o: readonly [Odds, Odds]): Joint2 => ({
  mean: [o[0].v, o[1].v],
  cov: [
    [o[0].sdRound ** 2, 0],
    [0, o[1].sdRound ** 2],
  ],
});

/** The round moments widened by the session level (the next session's θ, and this session's prior). */
const widened = (o: readonly [Odds, Odds], r: Joint2): Joint2 => ({
  mean: r.mean,
  cov: [
    [r.cov[0][0] + o[0].tauS ** 2 * tFactor(o[0].nu), r.cov[0][1]],
    [r.cov[1][0], r.cov[1][1] + o[1].tauS ** 2 * tFactor(o[1].nu)],
  ],
});

/**
 * One axis of the round level with one other session, on that session's θ nodes (ρ = θ − u, u ~ N(0, τ²)): the density
 * of θ (the Student-t ρ blurred by u) and the moments of ρ given θ, through the t's normal scale mixture over
 * y = log λ: a trapezoid lattice at the mixture's sd in y, each node summing the window around its own peak in y
 * (± `Y_SDS` sds, the Γ density's upper tail cut where it falls below e^−36 of its mode).
 */
function roundWeights(ax: Axis, o: Odds): { theta: Weights; rho: Weights } {
  const s2 = o.sdRound * o.sdRound;
  const t2 = o.tauS * o.tauS;
  const normal = !Number.isFinite(o.nu);
  const half = o.nu / 2;
  const sd = normal ? 1 : 1 / Math.sqrt(half + 0.5);
  // a node's peak in y (ignoring τ, which only raises it): where the t's scale reaches its distance from v
  const peak = (dd: number): number => Math.log((half + 0.5) / (half + dd / (2 * s2)));
  const reachSq = Math.max(((ax.x[0] as number) - o.v) ** 2, ((ax.x[ax.x.length - 1] as number) - o.v) ** 2);
  let hi = Math.log(2 + 36 / half);
  for (let k = 0; k < 20; k++) hi -= (half * (Math.exp(hi) - 1 - hi) - 36) / (half * (Math.exp(hi) - 1));
  const lo = normal ? 0 : peak(reachSq) - Y_SDS * sd;
  const step = sd;
  const nk = normal ? 1 : Math.max(1, Math.ceil((hi - lo) / step) + 1);
  const ys = Array.from({ length: nk }, (_, k) => lo + k * step);
  // Γ(ν/2, ν/2)'s density of y up to a constant, 1 at its mode y = 0; λ ≡ 1 for the normal
  const gs = ys.map((y) => (normal ? 1 : Math.exp(half * (y + 1 - Math.exp(y))) * step));
  const coef = new Float64Array(nk);
  const halfInvVar = new Float64Array(nk);
  const shrink = new Float64Array(nk);
  const condVar = new Float64Array(nk);
  for (let k = 0; k < nk; k++) {
    const sr = s2 * Math.exp(-(ys[k] as number));
    const v = sr + t2;
    coef[k] = (gs[k] as number) / Math.sqrt(v);
    halfInvVar[k] = 0.5 / v;
    shrink[k] = sr / v;
    condVar[k] = (sr * t2) / v;
  }
  const n = ax.x.length;
  const theta: Weights = { q: new Float64Array(n), a: new Float64Array(n), b: new Float64Array(n), c: ax.c };
  const rho: Weights = { q: theta.q, a: new Float64Array(n), b: new Float64Array(n), c: ax.c };
  for (let i = 0; i < n; i++) {
    const x = ax.x[i] as number;
    const d = x - o.v;
    const dd = d * d;
    let q = 0;
    let a = 0;
    let b = 0;
    const centre = normal ? 0 : peak(dd);
    const from = normal ? 0 : Math.max(0, Math.floor((centre - Y_SDS * sd - lo) / step));
    const to = normal ? 1 : Math.min(nk, Math.ceil((centre + Y_SDS * sd - lo) / step) + 1);
    for (let k = from; k < to; k++) {
      const p = (coef[k] as number) * Math.exp(-dd * (halfInvVar[k] as number));
      const m = o.v + (shrink[k] as number) * d - ax.c;
      q += p;
      a += p * m;
      b += p * (m * m + (condVar[k] as number));
    }
    const w = ax.w[i] as number;
    const y = x - ax.c;
    theta.q[i] = w * q;
    theta.a[i] = w * q * y;
    theta.b[i] = w * q * y * y;
    rho.a[i] = w * a;
    rho.b[i] = w * b;
  }
  return { theta, rho };
}

/** The round level with exactly one other session, per shift: sums over that session's θ (the mixture's weights per axis). */
function roundOfOne(cache: JointCache, o: readonly [Odds, Odds], other: Compiled, shifts: readonly (Shift | null)[]): Joint2[] {
  const scale = (j: 0 | 1): number => Math.hypot(o[j].sdRound, o[j].tauS);
  const reach = (c: V2): V2 => [0, 1].map((j) => Math.abs((c[j] as number) - o[j as 0 | 1].v) + tailReach(o[j as 0 | 1].nu) * o[j as 0 | 1].sdRound + 10 * o[j as 0 | 1].tauS) as V2;
  const weights = (g: Grid) => {
    const [w0, w1] = [roundWeights(g[0], o[0]), roundWeights(g[1], o[1])];
    return { place: [w0.theta, w1.theta] as [Weights, Weights], out: [w0.rho, w1.rho] as [Weights, Weights] };
  };
  return fitted(cache, { key: `one|${oddsKey(o)}`, start: [o[0].v, o[1].v], scale: [scale(0), scale(1)], reach, weights }, [other], shifts);
}

/** `l` blurred by the normal kernel of sd `tau[j]` along each axis, each node's kernel normalised over the nodes it reaches (exact for a constant). */
function blurred(g: Grid, l: Float64Array, tau: V2): Float64Array {
  const [a, b] = g;
  const n0 = a.x.length;
  const n1 = b.x.length;
  const kernel = (ax: Axis, t: number, i: number): { from: number; k: Float64Array } => {
    const xi = ax.x[i] as number;
    let from = i;
    while (from > 0 && xi - (ax.x[from - 1] as number) <= 9 * t) from--;
    let to = i;
    while (to < ax.x.length - 1 && (ax.x[to + 1] as number) - xi <= 9 * t) to++;
    const k = new Float64Array(to - from + 1);
    let sum = 0;
    for (let q = from; q <= to; q++) {
      const v = Math.exp(-0.5 * (((ax.x[q] as number) - xi) / t) ** 2) * (ax.w[q] as number);
      k[q - from] = v;
      sum += v;
    }
    for (let q = 0; q < k.length; q++) k[q] = (k[q] as number) / sum;
    return { from, k };
  };
  const tmp = new Float64Array(n0 * n1);
  for (let i = 0; i < n0; i++) {
    const { from, k } = kernel(a, tau[0], i);
    for (let q = 0; q < k.length; q++) {
      const kq = k[q] as number;
      const src = (from + q) * n1;
      for (let j = 0; j < n1; j++) tmp[i * n1 + j] = (tmp[i * n1 + j] as number) + kq * (l[src + j] as number);
    }
  }
  const out = new Float64Array(n0 * n1);
  const kb = Array.from({ length: n1 }, (_, j) => kernel(b, tau[1], j));
  for (let i = 0; i < n0; i++) {
    for (let j = 0; j < n1; j++) {
      const { from, k } = kb[j] as { from: number; k: Float64Array };
      let s = 0;
      for (let q = 0; q < k.length; q++) s += (k[q] as number) * (tmp[i * n1 + from + q] as number);
      out[i * n1 + j] = s;
    }
  }
  return out;
}

/**
 * The round level with several other sessions, per shift: on a grid of ρ with a uniform core fine enough for the
 * posterior, each session's level and its likelihood, the Student-t prior times each session's likelihood blurred by its
 * level; placed by passes recentred on the unshifted posterior.
 */
function roundOfMany(o: readonly [Odds, Odds], others: readonly Compiled[], shifts: readonly (Shift | null)[]): Joint2[] {
  const tau: V2 = [o[0].tauS, o[1].tauS];
  const priorWeights = (g: Grid): [Weights, Weights] => [0, 1].map((j) => coordinateWeights(g[j as 0 | 1], (x) => tDensity((x - o[j as 0 | 1].v) / o[j as 0 | 1].sdRound, o[j as 0 | 1].nu))) as [Weights, Weights];
  const onGrid = (g: Grid, which: readonly (Shift | null)[]): { round: Joint2[]; widths: V2 } => {
    const per = others.map((c) => likelihoods(g, [c], which).map((l) => blurred(g, l, tau)));
    const [w0, w1] = priorWeights(g);
    const round = which.map((_, v) => {
      const l = new Float64Array(w0.q.length * w1.q.length).fill(1);
      for (const s of per) {
        const m = s[v] as Float64Array;
        let max = 0;
        for (let k = 0; k < l.length; k++) {
          l[k] = (l[k] as number) * (m[k] as number);
          if ((l[k] as number) > max) max = l[k] as number;
        }
        for (let k = 0; k < l.length; k++) l[k] = (l[k] as number) / max;
      }
      return momentsOf(l, w0, w1);
    });
    // each session's own θ width (its likelihood times the round widened by its level), for the next grid's step
    const r = round[0] as Joint2;
    const coord = (j: 0 | 1) => coordinateWeights(g[j], (x) => Math.exp(-((x - r.mean[j]) ** 2) / (2 * (r.cov[j][j] + (tau[j] as number) ** 2))));
    const [c0, c1] = [coord(0), coord(1)];
    const widths = others.reduce<V2>((acc, c) => {
      const sd = sdsOf(momentsOf(likelihoods(g, [c], [null])[0] as Float64Array, c0, c1));
      return [Math.min(acc[0], sd[0]), Math.min(acc[1], sd[1])];
    }, [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]);
    return { round, widths };
  };
  const gridAt = (c: V2, sd: V2, widths: V2): Grid =>
    [0, 1].map((j) => {
      const k = j as 0 | 1;
      const step = CORE_STEP * Math.min(sd[k], tau[k], widths[k]);
      const reach = Math.abs(c[k] - o[k].v) + tailReach(o[k].nu) * o[k].sdRound + CORE_TAU * tau[k];
      const half = CORE_SDS * sd[k] + CORE_TAU * tau[k];
      return coreAxis(c[k], c[k] - half, c[k] + half, step, reach);
    }) as Grid;
  let c: V2 = [o[0].v, o[1].v];
  let sd: V2 = [o[0].sdRound, o[1].sdRound];
  let widths: V2 = [...sd];
  for (let k = 0; k < PLACINGS; k++) {
    const got = onGrid(gridAt(c, sd, widths), [null]);
    const m = got.round[0] as Joint2;
    const next = sdsOf(m);
    const settled = [0, 1].every((j) => Math.abs((m.mean[j] as number) - (c[j] as number)) <= 0.25 * (next[j] as number) && Math.abs((next[j] as number) / (sd[j] as number) - 1) <= 0.25 && (got.widths[j] as number) >= 0.8 * (widths[j] as number));
    c = [...m.mean];
    sd = next;
    widths = got.widths;
    if (settled) break;
  }
  return onGrid(gridAt(c, sd, widths), shifts).round;
}

/** The target session's θ with no other session, per shift: each odds' Student-t (round and session level in one scale) times its own likelihood. */
function sessionAlone(cache: JointCache, o: readonly [Odds, Odds], own: readonly Compiled[], shifts: readonly (Shift | null)[]): Joint2[] {
  const scale = (j: 0 | 1): number => Math.sqrt(o[j].sdRound ** 2 + o[j].tauS ** 2 * tFactor(o[j].nu));
  const reach = (c: V2): V2 => [0, 1].map((j) => Math.abs((c[j] as number) - o[j as 0 | 1].v) + tailReach(o[j as 0 | 1].nu) * scale(j as 0 | 1)) as V2;
  const weights = (g: Grid) => {
    const w = [0, 1].map((j) => coordinateWeights(g[j as 0 | 1], (x) => tDensity((x - o[j as 0 | 1].v) / scale(j as 0 | 1), o[j as 0 | 1].nu))) as [Weights, Weights];
    return { place: w, out: w };
  };
  return fitted(cache, { key: `alone|${oddsKey(o)}`, start: [o[0].v, o[1].v], scale: [scale(0), scale(1)], reach, weights }, own, shifts);
}

/** The bivariate normal's log density of (x0, x1) around `p.mean` with covariance `p.cov` (up to a constant). */
const logBivariate = (x0: number, x1: number, p: Joint2): number => {
  const [[a, b], [, d]] = p.cov;
  const det = a * d - b * b;
  const u = x0 - p.mean[0];
  const v = x1 - p.mean[1];
  return -0.5 * ((d * u * u - 2 * b * u * v + a * v * v) / det);
};

/** `l` times the normal `p` at every node (axis 0 outer), scaled to a maximum of 1. */
const timesNormal = (g: Grid, l: Float64Array, p: Joint2): Float64Array => {
  const [a, b] = g;
  const n1 = b.x.length;
  const out = new Float64Array(l.length);
  for (let i = 0; i < a.x.length; i++) for (let j = 0; j < n1; j++) out[i * n1 + j] = (l[i * n1 + j] as number) * Math.exp(logBivariate(a.x[i] as number, b.x[j] as number, p));
  return out;
};

/** The target session's θ after other sessions, per shift: the normal of that shift's round moments widened, times its own likelihood. */
function sessionAfter(cache: JointCache, o: readonly [Odds, Odds], own: readonly Compiled[], priors: readonly Joint2[], shifts: readonly (Shift | null)[]): Joint2[] {
  const first = priors[0] as Joint2;
  const sd = sdsOf(first);
  const reach = (c: V2): V2 => [0, 1].map((j) => Math.abs((c[j] as number) - (first.mean[j] as number)) + tailReach(Number.POSITIVE_INFINITY) * (sd[j] as number)) as V2;
  const weights = (g: Grid) => {
    const w: [Weights, Weights] = [coordinateWeights(g[0], () => 1), coordinateWeights(g[1], () => 1)];
    return { place: w, out: w };
  };
  const tilt = (g: Grid, l: Float64Array, v: number): Float64Array => timesNormal(g, l, priors[v] as Joint2);
  return fitted(cache, { key: `after|${first.mean[0]},${first.mean[1]},${sd[0]},${sd[1]}`, start: [...first.mean], scale: sd, reach, weights, tilt }, own, shifts);
}

/** Two odds' figures as a key: equal keys, equal priors and weights. */
const oddsKey = ([a, b]: readonly [Odds, Odds]): string => `${a.v},${a.sdRound},${a.tauS},${a.nu},${b.v},${b.sdRound},${b.tauS},${b.nu}`;

/**
 * The joint odds' figures at `target` (a session's name; 'new': the next session, no own events) and their round level,
 * for the unshifted sessions (index 0) and each of `shifts` (index k + 1): means and covariance on the log-odds scale.
 * `sessions`: every session's categorical observation of these odds; `cache`: the pass's memo.
 */
export const jointOddsIn = (cache: JointCache, levels: readonly JointLevel[], sessions: readonly CategoricalSession[], target: string | 'new', shifts: readonly Shift[] = []): JointFigures[] => {
  const [l0, l1] = levels;
  if (levels.length !== 2 || l0 === undefined || l1 === undefined) throw new Error(`jointOdds: ${levels.length} odds; the product rule here is two-dimensional (three levels)`);
  const odds = (l: JointLevel): Odds => ({ v: l.value, sdRound: Math.sqrt(l.termVar + l.tauRound * l.tauRound), tauS: l.tauSession, nu: l.nu });
  const o: [Odds, Odds] = [odds(l0), odds(l1)];
  const all: (Shift | null)[] = [null, ...shifts];
  const compiled = (s: CategoricalSession): Compiled => compiledIn(cache, s.obs);
  const others = sessions.filter((s) => s.session !== target).map(compiled);
  const own = target === 'new' ? [] : sessions.filter((s) => s.session === target).map(compiled);
  const rounds = others.length === 0 ? all.map(() => roundPrior(o)) : others.length === 1 ? roundOfOne(cache, o, others[0] as Compiled, all) : roundOfMany(o, others, all);
  const priors = rounds.map((r) => widened(o, r));
  if (own.length === 0) return rounds.map((round, v) => ({ round, session: priors[v] as Joint2 }));
  const thetas = others.length === 0 ? sessionAlone(cache, o, own, all) : sessionAfter(cache, o, own, priors, all);
  return rounds.map((round, v) => ({ round, session: thetas[v] as Joint2 }));
};

/**
 * One pass's memo of the joint integration (pure caching: joints of equal levels and offsets share a grid's level sums).
 * Created per pass and dropped with it; nothing in it outlives the pass (C31, C32).
 */
export type JointCache = {
  /** Each observation's id within the pass. */
  readonly ids: Map<CategoricalObservation, number>;
  /** Each observation's events grouped. */
  readonly compiled: Map<CategoricalObservation, Compiled>;
  /** A grid's level sums by its problem's key, centre, scale and offsets. */
  readonly sums: Map<string, LevelSums>;
};

export const jointCache = (): JointCache => ({ ids: new Map(), compiled: new Map(), sums: new Map() });

/** An observation's id within the pass (a key part for memos of the pass). */
export const observationId = (cache: JointCache, obs: CategoricalObservation): number => {
  let id = cache.ids.get(obs);
  if (id === undefined) {
    id = cache.ids.size;
    cache.ids.set(obs, id);
  }
  return id;
};

const compiledIn = (cache: JointCache, obs: CategoricalObservation): Compiled => {
  let c = cache.compiled.get(obs);
  if (c === undefined) {
    c = compile(obs);
    cache.compiled.set(obs, c);
  }
  return c;
};

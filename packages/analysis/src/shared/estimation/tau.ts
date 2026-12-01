// The between-group spread τ with few groups (race-model math §4.3): a one-dimensional grid posterior, never
// DerSimonian–Laird.
import { pairLogLik } from './pair.ts';
import { hermiteNodes, mixtureNodes } from './quadrature.ts';
import type { TauPrior } from './types.ts';

/** One group's own estimate `y` with its sampling variance `v` (v > 0). */
export type TauGroup = { y: number; v: number };
/** One group with its age weight `a` in (0, 1] (math §9.6, R26; a round's: its sessions' mean, as `pooled`'s ā). */
export type WeightedTauGroup = TauGroup & { a: number };
/** The posterior of τ: its median and its central 95 % interval (`lo` = 2.5 %, `hi` = 97.5 % quantile); all > 0. */
export type TauPosterior = { median: number; lo: number; hi: number };

/** The grid covers the prior's log τ ± this many of its sds (the prior's density there is e^-32 of its peak). */
const GRID_SDS = 8;

/**
 * The posterior of a τ on a grid of `gridN` points even in log τ over the prior's log τ ± 8 sds: `logLik(log τ)` times
 * the log-normal `prior`; its median and central 95 % interval by the trapezoid rule.
 */
export const gridPosterior = (logLik: (logTau: number) => number, prior: TauPrior, gridN: number): TauPosterior => {
  const n = Math.max(3, Math.floor(gridN));
  const from = prior.logMean - GRID_SDS * prior.logSd;
  const step = (2 * GRID_SDS * prior.logSd) / (n - 1);
  const logPost: number[] = [];
  let max = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < n; k++) {
    const lt = from + k * step;
    const z = (lt - prior.logMean) / prior.logSd;
    const ll = logLik(lt);
    const lp = -0.5 * z * z + (Number.isNaN(ll) ? Number.NEGATIVE_INFINITY : ll);
    logPost.push(lp);
    if (lp > max) max = lp;
  }
  return gridQuantiles(
    from,
    step,
    logPost.map((lp) => Math.exp(lp - max)),
  );
};

/**
 * A τ's median and central 95 % interval from its density `weights` (unnormalised) on an even log-τ grid starting at
 * `from`: the CDF by the trapezoid rule, each quantile interpolated linearly in log τ.
 */
export const gridQuantiles = (from: number, step: number, weights: ArrayLike<number>): TauPosterior => {
  const n = weights.length;
  const cdf: number[] = [0];
  for (let k = 1; k < n; k++) cdf.push((cdf[k - 1] as number) + (((weights[k - 1] as number) + (weights[k] as number)) / 2) * step);
  const total = cdf[n - 1] as number;
  const quantile = (q: number): number => {
    const target = q * total;
    let k = 1;
    while (k < n - 1 && (cdf[k] as number) < target) k++;
    const c0 = cdf[k - 1] as number;
    const c1 = cdf[k] as number;
    const t = c1 > c0 ? (target - c0) / (c1 - c0) : 0;
    return Math.exp(from + (k - 1 + t) * step);
  };
  return { median: quantile(0.5), lo: quantile(0.025), hi: quantile(0.975) };
};

/**
 * The posterior of τ in `y_i ~ N(μ, v_i + τ²)` on a grid of `gridN` points: the closed-form normal–normal likelihood with
 * μ integrated out (flat), times the log-normal `prior`. No group: the prior itself. The grid is even in log τ.
 * With `nu`, each group's level is Student-t with ν (a scale mixture of normals, math §3.2; `tMarginal`).
 */
export const tauPosterior = (groups: readonly TauGroup[], prior: TauPrior, gridN = 1201, nu?: number): TauPosterior =>
  gridPosterior((lt) => tauLogLik(groups, Math.exp(lt), nu), prior, gridN);

/**
 * log L(τ) of `y_i = μ + u_i + e_i`, μ flat and integrated out: normal levels in closed form
 * (−½ Σ log(v_i + τ²) − ½ log Σ w_i − ½ Σ w_i (y_i − μ̂)²); Student-t levels (ν given): one group 0, a pair exactly by
 * the density of its difference (`pairLogLik`), more groups `∫ Π tMarginal(y_i − μ) dμ` by adaptive Gauss–Hermite.
 */
export const tauLogLik = (groups: readonly TauGroup[], tau: number, nu?: number): number => {
  if (groups.length === 0) return 0;
  return nu === undefined || !Number.isFinite(nu) ? normalLogLik(groups, tau * tau) : studentLogLik(groups, tau, nu);
};

/**
 * `tauLogLik` with each group weighted by its age weight `a` (AGEW; math §9.6, R26): every `a` = 1 is `tauLogLik`
 * exactly. Stub of the test phase: the weighting convention awaits the supervisor's ruling.
 */
export const weightedTauLogLik = (groups: readonly WeightedTauGroup[], tau: number, nu?: number): number => {
  throw new Error(`weightedTauLogLik(${groups.length} groups, τ ${tau}, ν ${nu}): not implemented (AGEW, test phase stub)`);
};

const normalLogLik =(groups: readonly TauGroup[], tau2: number): number => {
  let sw = 0;
  let swy = 0;
  let logDet = 0;
  for (const g of groups) {
    const w = 1 / (g.v + tau2);
    sw += w;
    swy += w * g.y;
    logDet += Math.log(g.v + tau2);
  }
  const mu = swy / sw;
  let q = 0;
  for (const g of groups) q += ((g.y - mu) * (g.y - mu)) / (g.v + tau2);
  return -0.5 * (logDet + Math.log(sw) + q);
};

/** Gauss–Hermite nodes of the μ integral (more groups than a pair): Laplace is its one-node case. */
const MU_NODES = 8;
/** Newton stops once its step is below this part of the scale σ. */
const MODE_TOL = 1e-7;

/**
 * μ integrated out of `ℓ(μ) = Σ log tMarginal(y_i − μ)` (Student-t levels): one group 0 (a density integrates to 1), a
 * pair exactly (`pairLogLik`: the density of its difference), more groups by adaptive Gauss–Hermite quadrature around
 * ℓ's mode μ̂ (Newton, IRLS where the curvature is not negative) at the scale σ = 1/√(−ℓ''(μ̂)):
 * `∫ e^ℓ dμ = σ √(2π) Σ wₖ e^{ℓ(μ̂ + σxₖ) + xₖ²/2}`.
 */
const studentLogLik = (groups: readonly TauGroup[], tau: number, nu: number): number => {
  if (groups.length === 1) return 0;
  if (groups.length === 2) {
    const [a, b] = groups as readonly [TauGroup, TauGroup];
    return pairLogLik(a.y - b.y, a.v + b.v, tau, nu);
  }
  const tau2 = tau * tau;
  const mix = groupMixtures(groups, tau2, nu);
  // start from the normal mean
  let sw = 0;
  let swy = 0;
  for (const g of groups) {
    const w = 1 / (g.v + tau2);
    sw += w;
    swy += w * g.y;
  }
  let mu = swy / sw;
  let curvature = sw;
  for (let it = 0; it < 30; it++) {
    let d1 = 0;
    let d2 = 0;
    let irls = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i] as TauGroup;
      mix.at(i, g.y - mu);
      // d/dμ = −d/dy
      d1 -= mix.d1;
      d2 += mix.d2;
      irls += g.y - mu !== 0 ? -mix.d1 / (g.y - mu) : 1 / (g.v + tau2);
    }
    curvature = d2 < 0 ? -d2 : irls;
    const step = d1 / curvature;
    mu += step;
    // the quadrature needs the mode to a small part of its scale only (its result moves second-order with it)
    if (Math.abs(step) * Math.sqrt(curvature) < MODE_TOL) break;
  }
  const sigma = 1 / Math.sqrt(curvature);
  const { x, weight } = hermiteNodes(MU_NODES);
  const logs = new Float64Array(MU_NODES);
  let max = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < MU_NODES; k++) {
    const xk = x[k] as number;
    const at = mu + sigma * xk;
    let s = Math.log(weight[k] as number) + (xk * xk) / 2;
    for (let i = 0; i < groups.length; i++) {
      mix.at(i, (groups[i] as TauGroup).y - at);
      s += mix.log;
    }
    logs[k] = s;
    if (s > max) max = s;
  }
  let sum = 0;
  for (let k = 0; k < MU_NODES; k++) sum += Math.exp((logs[k] as number) - max);
  return max + Math.log(sum) + Math.log(sigma * Math.sqrt(2 * Math.PI));
};

/** Each group's `tMarginal` at fixed τ, ν: its mixture's constants once, then `at(i, y)` sets `log`, `d1`, `d2` in y. */
type GroupMixtures = { at: (i: number, y: number) => void; log: number; d1: number; d2: number };

/**
 * The groups' scale mixtures (`tMarginal`'s, the one convention: `mixtureNodes`) at τ², ν, with each node's
 * `log wₖ − ½ log(2π Vₖ)` and `1/Vₖ` computed once per group: `at` costs one exp per node.
 */
const groupMixtures = (groups: readonly TauGroup[], tau2: number, nu: number): GroupMixtures => {
  const { lambda, weight } = mixtureNodes(nu);
  const n = lambda.length;
  const c = new Float64Array(groups.length * n);
  const a = new Float64Array(groups.length * n);
  for (let i = 0; i < groups.length; i++) {
    const v0 = (groups[i] as TauGroup).v;
    for (let k = 0; k < n; k++) {
      const v = v0 + tau2 / (lambda[k] as number);
      c[i * n + k] = Math.log(weight[k] as number) - 0.5 * Math.log(2 * Math.PI * v);
      a[i * n + k] = 1 / v;
    }
  }
  const out: GroupMixtures = {
    log: 0,
    d1: 0,
    d2: 0,
    at: (i, y) => {
      const y2 = y * y;
      const o = i * n;
      let max = Number.NEGATIVE_INFINITY;
      for (let k = 0; k < n; k++) max = Math.max(max, (c[o + k] as number) - 0.5 * (a[o + k] as number) * y2);
      let sum = 0;
      // E[1/V], E[1/V²] over the nodes' posterior weights; (log p)' = −y E[1/V], (log p)'' = y² E[1/V²] − E[1/V] − (log p)'²
      let m1 = 0;
      let m2 = 0;
      for (let k = 0; k < n; k++) {
        const ak = a[o + k] as number;
        const p = Math.exp((c[o + k] as number) - 0.5 * ak * y2 - max);
        sum += p;
        m1 += p * ak;
        m2 += p * ak * ak;
      }
      m1 /= sum;
      m2 /= sum;
      out.log = max + Math.log(sum);
      out.d1 = -y * m1;
      out.d2 = y2 * m2 - m1 - y2 * m1 * m1;
    },
  };
  return out;
};

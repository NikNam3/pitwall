// The between-group spread τ with few groups (race-model math §4.3): a one-dimensional grid posterior, never
// DerSimonian–Laird.
import { tMarginalDerivatives } from './student.ts';
import type { TauPrior } from './types.ts';

/** One group's own estimate `y` with its sampling variance `v` (v > 0). */
export type TauGroup = { y: number; v: number };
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
 * (−½ Σ log(v_i + τ²) − ½ log Σ w_i − ½ Σ w_i (y_i − μ̂)²); Student-t levels (ν given) by `tMarginal` per group and a
 * Laplace step over μ (exact for normal levels).
 */
export const tauLogLik = (groups: readonly TauGroup[], tau: number, nu?: number): number => {
  if (groups.length === 0) return 0;
  return nu === undefined || !Number.isFinite(nu) ? normalLogLik(groups, tau * tau) : studentLogLik(groups, tau, nu);
};

const normalLogLik = (groups: readonly TauGroup[], tau2: number): number => {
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

/** Laplace over μ of `Σ log t-marginal(y_i − μ)`: the mode by Newton (IRLS where the curvature is not negative). */
const studentLogLik = (groups: readonly TauGroup[], tau: number, nu: number): number => {
  // start from the normal mean
  let sw = 0;
  let swy = 0;
  for (const g of groups) {
    const w = 1 / (g.v + tau * tau);
    sw += w;
    swy += w * g.y;
  }
  let mu = swy / sw;
  let curvature = sw;
  for (let it = 0; it < 30; it++) {
    let d1 = 0;
    let d2 = 0;
    let irls = 0;
    for (const g of groups) {
      const r = tMarginalDerivatives(g.y - mu, Math.sqrt(g.v), tau, nu);
      // d/dμ = −d/dy
      d1 -= r.d1;
      d2 += r.d2;
      irls += (g.y - mu) !== 0 ? -r.d1 / (g.y - mu) : 1 / (g.v + tau * tau);
    }
    curvature = d2 < 0 ? -d2 : irls;
    const step = d1 / curvature;
    mu += step;
    if (Math.abs(step) < 1e-12 * (1 + Math.abs(mu)) + 1e-14) break;
  }
  let log = 0;
  let d2 = 0;
  for (const g of groups) {
    const r = tMarginalDerivatives(g.y - mu, Math.sqrt(g.v), tau, nu);
    log += r.log;
    d2 += r.d2;
  }
  curvature = d2 < 0 ? -d2 : curvature;
  // ∫ exp(ℓ(μ)) dμ ≈ exp(ℓ(μ̂)) √(2π / −ℓ''); the normal case's constants (2π per group) cancel in the posterior
  return log - 0.5 * Math.log(curvature);
};

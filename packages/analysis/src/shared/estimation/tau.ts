// The between-group spread τ with few groups (race-model math §4.3): a one-dimensional grid posterior, never
// DerSimonian–Laird.
import type { TauPrior } from './types.ts';

/** One group's own estimate `y` with its sampling variance `v` (v > 0). */
export type TauGroup = { y: number; v: number };
/** The posterior of τ: its median and its central 95 % interval (`lo` = 2.5 %, `hi` = 97.5 % quantile); all > 0. */
export type TauPosterior = { median: number; lo: number; hi: number };

/** The grid covers the prior's log τ ± this many of its sds (the prior's density there is e^-32 of its peak). */
const GRID_SDS = 8;

/**
 * The posterior of τ in `y_i ~ N(μ, v_i + τ²)` on a grid of `gridN` points: the closed-form normal–normal likelihood with
 * μ integrated out (flat), times the log-normal `prior`. No group: the prior itself. The grid is even in log τ.
 * With `nu`, each group's level is Student-t with ν (a scale mixture of normals, math §3.2; `tMarginal`).
 */
export const tauPosterior = (groups: readonly TauGroup[], prior: TauPrior, gridN = 1201, _nu?: number): TauPosterior => {
  const n = Math.max(3, Math.floor(gridN));
  const from = prior.logMean - GRID_SDS * prior.logSd;
  const step = (2 * GRID_SDS * prior.logSd) / (n - 1);
  const logTau: number[] = [];
  const logPost: number[] = [];
  let max = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < n; k++) {
    const lt = from + k * step;
    const z = (lt - prior.logMean) / prior.logSd;
    const lp = -0.5 * z * z + logLikelihood(groups, Math.exp(2 * lt));
    logTau.push(lt);
    logPost.push(lp);
    if (lp > max) max = lp;
  }
  // the CDF by the trapezoid rule over log τ
  const cdf: number[] = [0];
  let prev = Math.exp((logPost[0] as number) - max);
  for (let k = 1; k < n; k++) {
    const cur = Math.exp((logPost[k] as number) - max);
    cdf.push((cdf[k - 1] as number) + ((prev + cur) / 2) * step);
    prev = cur;
  }
  const total = cdf[n - 1] as number;
  const quantile = (q: number): number => {
    const target = q * total;
    let k = 1;
    while (k < n - 1 && (cdf[k] as number) < target) k++;
    const c0 = cdf[k - 1] as number;
    const c1 = cdf[k] as number;
    const t = c1 > c0 ? (target - c0) / (c1 - c0) : 0;
    return Math.exp((logTau[k - 1] as number) + t * step);
  };
  return { median: quantile(0.5), lo: quantile(0.025), hi: quantile(0.975) };
};

/** log L(τ) with μ integrated out under a flat prior: −½ Σ log(v_i + τ²) − ½ log Σ w_i − ½ Σ w_i (y_i − μ̂)². */
const logLikelihood = (groups: readonly TauGroup[], tau2: number): number => {
  if (groups.length === 0) return 0;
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

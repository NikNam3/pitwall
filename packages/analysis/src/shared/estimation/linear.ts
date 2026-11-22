// The linear-fit family (race-model math §8.2): per session the weighted cross-products and the sums its own level
// needs, so the session and weekend levels are integrated out for any τ_S, τ_W; a penalised solve toward each
// coefficient's prior, its covariance from the inverse. M2 test phase: stub.
import { notImplemented, type Mergeable, type Prior } from './types.ts';

/** One observation: covariates `x` (length p), response `y`, weight `w` (default 1: noise variance σ² / w). */
export type LinearRow = { x: readonly number[]; y: number; w?: number };

/**
 * One session's sums (W = diag(w)): `xtwx` = XᵀWX (p × p), `xtwy` = XᵀWy, `ytwy` = yᵀWy, `n` the observation count
 * (a discount leaves it), and its level's: `xtw1` = XᵀW1, `ytw1` = yᵀW1, `sw` = 1ᵀW1. `round` names the session's
 * round (math §3: its sessions share the weekend level).
 */
export type LinearGroup = {
  round: string;
  n: number;
  xtwx: readonly (readonly number[])[];
  xtwy: readonly number[];
  ytwy: number;
  xtw1: readonly number[];
  ytw1: number;
  sw: number;
};

/** `p` coefficients (0 while empty: `combine` takes the other's); one group per session, in the order combined. */
export type LinearStat = { p: number; groups: readonly LinearGroup[] };

/**
 * The fit of `y = Xβ + u_round + u_session + e`, `e ~ N(0, sigma² / w)`, `u_session ~ N(0, tauS²)`,
 * `u_round ~ N(0, tauW²)`, both levels integrated out (Sherman–Morrison per session, then per round); `tauS = tauW = 0`:
 * no levels.
 */
export type LinearOptions = { sigma: number; tauS: number; tauW: number };

/**
 * The penalised solve: one penalty `((β_j − prior_j.mean) / prior_j.sd)²` per coefficient; `beta` its solution,
 * `cov` = the inverse of the penalised precision, `spread[j]` = √cov[j][j]. No data: every prior itself.
 */
export type LinearEstimate = { beta: number[]; cov: number[][]; spread: number[] };

export type LinearFamily = Mergeable<LinearStat> & {
  /**
   * One session's statistic of its rows (every `x` of the same length p ≥ 1). `combine` concatenates the groups and
   * throws on different p; `subtract(a, b)` removes b's groups from the end of a (throws unless they are a's last ones,
   * equal); `discount` multiplies every weighted sum (not `n`) by the factor.
   */
  of(rows: readonly LinearRow[], round: string): LinearStat;
  /** `priors.length` = p (throws otherwise; with an empty statistic it gives p). */
  estimate(s: LinearStat, priors: readonly Prior[], options: LinearOptions): LinearEstimate;
};

export const linear: LinearFamily = {
  empty: { p: 0, groups: [] },
  of: notImplemented,
  combine: notImplemented,
  subtract: notImplemented,
  discount: notImplemented,
  estimate: notImplemented,
};

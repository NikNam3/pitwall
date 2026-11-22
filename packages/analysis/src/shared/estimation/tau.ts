// The between-group spread τ with few groups (race-model math §4.3): a one-dimensional grid posterior, never
// DerSimonian–Laird. M2 test phase: stub.
import { notImplemented, type TauPrior } from './types.ts';

/** One group's own estimate `y` with its sampling variance `v` (v > 0). */
export type TauGroup = { y: number; v: number };
/** The posterior of τ: its median and its central 95 % interval (`lo` = 2.5 %, `hi` = 97.5 % quantile); all > 0. */
export type TauPosterior = { median: number; lo: number; hi: number };

/**
 * The posterior of τ in `y_i ~ N(μ, v_i + τ²)` on a grid of `gridN` points: the closed-form normal–normal likelihood with
 * μ integrated out (flat), times the log-normal `prior`. No group: the prior itself.
 */
export const tauPosterior: (groups: readonly TauGroup[], prior: TauPrior, gridN?: number) => TauPosterior = notImplemented;

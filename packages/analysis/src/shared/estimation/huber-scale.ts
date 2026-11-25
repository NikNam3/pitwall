// Huber's proposal 2 (location and scale together, ψ clipped at k = 1.345): the one robust spread of a sample around its
// own robust centre, with its constants at the normal (C43: one owner of the rule; `pit-stop`'s σ_stop, `pit-loss`'s
// share noise). Type-only stub of task HUBER1's test phase; the implement phase fills it.

/** The error function (a series to convergence; Abramowitz–Stegun 7.1.26 is too coarse for a constant). */
export declare function erf(x: number): number;

/**
 * Huber's proposal 2 at the normal, χ(z) = min(z², k²) − β: `k` its tuning constant, `beta` = E[min(Z², k²)] (its
 * consistency factor), `variance` = E[χ²] / E[Z χ′(Z)]², the asymptotic variance of σ̂ / σ times n.
 */
export declare const HUBER_PROPOSAL_2: { readonly k: number; readonly beta: number; readonly variance: number };

/**
 * The spread of `xs` around their own robust centre: Huber's proposal 2, started from the median and the MAD; 0 when they
 * show no spread (fewer than two, or all equal).
 */
export declare function huberSpread(xs: readonly number[]): number;

// The maximum-likelihood gamma fit of one session's ε (race model Plan 2 E18; supervisor rulings Q1 (a), Q6 (a)): shape
// k and scale θ, with their covariance, the inverse of the Fisher information at the fit. Shape 1 is the exponential
// (the catalogue's declared default). The fit rests on n, the mean and the mean log only.

/** ψ (digamma), x > 0: by recurrence to x ≥ 6, then its asymptotic series. */
export function digamma(x0: number): number {
  let x = x0;
  let r = 0;
  for (; x < 6; x += 1) r -= 1 / x;
  const f = 1 / (x * x);
  return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
}

/** ψ′ (trigamma), x > 0: likewise. */
export function trigamma(x0: number): number {
  let x = x0;
  let r = 0;
  for (; x < 6; x += 1) r += 1 / (x * x);
  const f = 1 / (x * x);
  return r + 1 / x + f / 2 + (f / x) * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f / 30)));
}

/** A fit: scale θ (ms), shape k, their covariance (inverse Fisher information), the sample size and the mean. */
export type GammaFit = { scale: number; shape: number; cov: { scale: number; shape: number; cross: number }; n: number; mean: number };

/**
 * The fit's small-sample bias-corrected shape and scale (round-2 ruling Q1 (c): `estimate` only, `observe` stays
 * maximum likelihood). The maximum-likelihood shape's first-order bias is E[k̂] − k ≈ (3k − 2/3) / n (Bowman and
 * Shenton; the term behind Anderson and Ray's k̂ (n − 3)/n + 2/(3n)); solved for k instead of evaluated at k̂, it gives
 * k* = (n k̂ + 2/3) / (n + 3), positive for every n; the scale keeps the mean: θ* = x̄ / k*.
 */
export function biasCorrected(fit: GammaFit): { scale: number; shape: number } {
  const shape = (fit.n * fit.shape + 2 / 3) / (fit.n + 3);
  return { scale: fit.mean / shape, shape };
}

/** Newton's steps on k at most; it stops once a step moves k by less than `TOL` relative. */
const MAX_STEPS = 100;
const TOL = 1e-15;

/**
 * The fit of `xs` (every one > 0): k solves log k − ψ(k) = log x̄ − mean log x (Newton from Minka's start), θ = x̄ / k;
 * with d = n (k ψ′(k) − 1): var θ = ψ′(k) θ² / d, var k = k / d, cov(θ, k) = −θ / d. Undefined where no fit exists: fewer
 * than two values, or all equal (the likelihood grows without bound in k), also all equal up to floating-point rounding
 * (`equalUpToRounding`).
 */
export function gammaFit(xs: readonly number[]): GammaFit | undefined {
  let sum = 0;
  let sumLog = 0;
  for (const x of xs) {
    sum += x;
    sumLog += Math.log(x);
  }
  return gammaFitOf(xs.length, sum, sumLog);
}

/**
 * Whether s = log x̄ − mean log x (≥ 0, 0 exactly when every value is equal) is 0 up to the rounding of its own
 * computation: not above the forward error bound of the two n-term sums it rests on and of its logs and division
 * (recursive summation errs by at most (n − 1) u Σ|terms|, u = ε / 2, Higham §4.2; each log and the division by one
 * rounding more), bounded by n ε (1 + |log x̄| + |mean log x|). A statement about the arithmetic, not the data: values
 * that differ by more than about 1e-7 relative are resolved and fit; values equal but for rounding (7 × 0.7 gave
 * s ≈ 1.7e-16 and a shape of 1.5e14) have no fit, as values exactly equal have none.
 */
const equalUpToRounding = (n: number, mean: number, meanLog: number, s: number): boolean =>
  s <= n * Number.EPSILON * (1 + Math.abs(Math.log(mean)) + Math.abs(meanLog));

/** `gammaFit` from the values' sufficient statistics: their number, sum and sum of logs. */
export function gammaFitOf(n: number, sum: number, sumLog: number): GammaFit | undefined {
  if (n < 2) return undefined;
  const mean = sum / n;
  const meanLog = sumLog / n;
  const s = Math.log(mean) - meanLog;
  if (!Number.isFinite(s) || equalUpToRounding(n, mean, meanLog, s)) return undefined;
  let k = (3 - s + Math.sqrt((s - 3) ** 2 + 24 * s)) / (12 * s);
  for (let i = 0; i < MAX_STEPS; i++) {
    const step = (Math.log(k) - digamma(k) - s) / (1 / k - trigamma(k));
    let next = k - step;
    // keep k positive: halve the step until it is
    for (let h = step; !(next > 0); h /= 2) next = k - h / 2;
    const moved = Math.abs(next - k);
    k = next;
    if (moved <= TOL * k) break;
  }
  const theta = mean / k;
  const t = trigamma(k);
  const d = n * (k * t - 1);
  return { scale: theta, shape: k, cov: { scale: (t * theta * theta) / d, shape: k / d, cross: -theta / d }, n, mean };
}

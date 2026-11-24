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
 * How the fit of `xs` moves when each value moves by `dx` (the same laps kept): with A the mean, B the mean log and
 * s = log A − B, the fit's equation log k − ψ(k) = s gives dk = ds / (1/k − ψ′(k)), and θ = A / k gives
 * dθ = dA / k − A dk / k².
 */
export function gammaFitSlope(fit: GammaFit, xs: readonly number[], dx: readonly { lap: number; d: number }[]): { scale: number; shape: number } {
  let dA = 0;
  let dB = 0;
  for (const { lap, d } of dx) {
    dA += d;
    dB += d / (xs[lap] as number);
  }
  dA /= fit.n;
  dB /= fit.n;
  const k = fit.shape;
  const dk = (dA / fit.mean - dB) / (1 / k - trigamma(k));
  return { scale: dA / k - (fit.mean * dk) / (k * k), shape: dk };
}

/** Newton's steps on k at most; it stops once a step moves k by less than `TOL` relative. */
const MAX_STEPS = 100;
const TOL = 1e-15;

/**
 * The fit of `xs` (every one > 0): k solves log k − ψ(k) = log x̄ − mean log x (Newton from Minka's start), θ = x̄ / k;
 * with d = n (k ψ′(k) − 1): var θ = ψ′(k) θ² / d, var k = k / d, cov(θ, k) = −θ / d. Undefined where no fit exists: fewer
 * than two values, or all equal (the likelihood grows without bound in k).
 */
export function gammaFit(xs: readonly number[]): GammaFit | undefined {
  const n = xs.length;
  if (n < 2) return undefined;
  let sum = 0;
  let sumLog = 0;
  for (const x of xs) {
    sum += x;
    sumLog += Math.log(x);
  }
  const mean = sum / n;
  const s = Math.log(mean) - sumLog / n;
  if (!(s > 0) || !Number.isFinite(s)) return undefined;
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

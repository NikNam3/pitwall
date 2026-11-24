// Two or more hyperparameters (a term's round and session τ; design §6's Chung-type alternative, math §4.3).
import { invertSymmetric } from './matrix.ts';
import type { TauPrior } from './types.ts';

/** The 97.5 % normal quantile: `lo`, `hi` are the log-scale MAP ± this many sds. */
const Z = 1.959963984540054;
const MAX_ITERATIONS = 200;
const GRADIENT_TOLERANCE = 1e-6;
/** The finite-difference step on the log scale. */
const H = 1e-4;

/** `f`'s gradient by central differences. */
const gradient = (f: (x: Float64Array) => number, x: Float64Array): Float64Array => {
  const g = new Float64Array(x.length);
  const y = Float64Array.from(x);
  for (let j = 0; j < x.length; j++) {
    const xj = x[j] as number;
    y[j] = xj + H;
    const up = f(y);
    y[j] = xj - H;
    const down = f(y);
    y[j] = xj;
    g[j] = (up - down) / (2 * H);
  }
  return g;
};

/** `f`'s Hessian by central differences (symmetric). */
const hessian = (f: (x: Float64Array) => number, x: Float64Array): number[][] => {
  const n = x.length;
  const h = 1e-3;
  const y = Float64Array.from(x);
  const f0 = f(x);
  const out = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
  for (let i = 0; i < n; i++) {
    const xi = x[i] as number;
    y[i] = xi + h;
    const up = f(y);
    y[i] = xi - h;
    const down = f(y);
    y[i] = xi;
    (out[i] as number[])[i] = (up - 2 * f0 + down) / (h * h);
    for (let j = 0; j < i; j++) {
      const xj = x[j] as number;
      y[i] = xi + h;
      y[j] = xj + h;
      const pp = f(y);
      y[j] = xj - h;
      const pm = f(y);
      y[i] = xi - h;
      const mm = f(y);
      y[j] = xj + h;
      const mp = f(y);
      y[i] = xi;
      y[j] = xj;
      const v = (pp - pm - mp + mm) / (4 * h * h);
      (out[i] as number[])[j] = v;
      (out[j] as number[])[i] = v;
    }
  }
  return out;
};

/** Whether a symmetric matrix is positive definite (Cholesky succeeds). */
const positiveDefinite = (m: readonly (readonly number[])[]): boolean => {
  const n = m.length;
  const l = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = (m[i] as number[])[j] as number;
      for (let k = 0; k < j; k++) s -= ((l[i] as number[])[k] as number) * ((l[j] as number[])[k] as number);
      if (i === j) {
        if (!(s > 0)) return false;
        (l[i] as number[])[i] = Math.sqrt(s);
      } else (l[i] as number[])[j] = s / ((l[j] as number[])[j] as number);
    }
  }
  return true;
};

/**
 * The maximum of a smooth `f` from `x0` (BFGS with a backtracking line search, numerical gradients); returns the
 * maximiser. `f` may return −∞ where it is not defined: the line search steps back from it.
 */
export const maximise = (
  f: (x: Float64Array) => number,
  x0: readonly number[],
  withGradient?: (x: Float64Array) => { value: number; gradient: Float64Array },
): Float64Array => {
  const n = x0.length;
  let x = Float64Array.from(x0);
  /** `f` and its gradient at `y`: `withGradient`'s where given, else central differences. */
  const at = (y: Float64Array): { value: number; gradient: Float64Array | null } =>
    withGradient === undefined ? { value: f(y), gradient: null } : withGradient(y);
  const first = at(x);
  let fx = first.value;
  let g = first.gradient ?? gradient(f, x);
  // B ≈ the inverse of −Hessian
  let b = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    let gnorm = 0;
    for (let j = 0; j < n; j++) gnorm = Math.max(gnorm, Math.abs(g[j] as number));
    if (gnorm < GRADIENT_TOLERANCE) break;
    // ascent direction d = B g
    const d = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += ((b[i] as number[])[j] as number) * (g[j] as number);
      d[i] = s;
    }
    let slope = 0;
    for (let j = 0; j < n; j++) slope += (d[j] as number) * (g[j] as number);
    if (!(slope > 0)) {
      // not an ascent direction: restart from the gradient
      b = b.map((row, i) => row.map((_, j) => (i === j ? 1 : 0)));
      for (let j = 0; j < n; j++) d[j] = g[j] as number;
      slope = 0;
      for (let j = 0; j < n; j++) slope += (g[j] as number) * (g[j] as number);
    }
    // keep a step at most 2 log units
    let dmax = 0;
    for (let j = 0; j < n; j++) dmax = Math.max(dmax, Math.abs(d[j] as number));
    let step = dmax > 2 ? 2 / dmax : 1;
    let xNew = x;
    let fNew = fx;
    let gAt: Float64Array | null = null;
    let accepted = false;
    for (let k = 0; k < 40; k++) {
      xNew = new Float64Array(n);
      for (let j = 0; j < n; j++) xNew[j] = (x[j] as number) + step * (d[j] as number);
      const next = at(xNew);
      fNew = next.value;
      gAt = next.gradient;
      if (Number.isFinite(fNew) && fNew >= fx + 1e-4 * step * slope) {
        accepted = true;
        break;
      }
      step /= 2;
    }
    if (!accepted) break;
    const gNew = gAt ?? gradient(f, xNew);
    const s = new Float64Array(n);
    const yv = new Float64Array(n);
    let sy = 0;
    for (let j = 0; j < n; j++) {
      s[j] = (xNew[j] as number) - (x[j] as number);
      // y = −(g_new − g): the change of the gradient of −f
      yv[j] = -((gNew[j] as number) - (g[j] as number));
      sy += (s[j] as number) * (yv[j] as number);
    }
    const moved = Math.abs(fNew - fx);
    x = xNew;
    fx = fNew;
    g = gNew;
    if (sy > 1e-12) {
      // BFGS update of the inverse Hessian of −f
      const by = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let t = 0;
        for (let j = 0; j < n; j++) t += ((b[i] as number[])[j] as number) * (yv[j] as number);
        by[i] = t;
      }
      let yby = 0;
      for (let j = 0; j < n; j++) yby += (yv[j] as number) * (by[j] as number);
      const rho = 1 / sy;
      for (let i = 0; i < n; i++) {
        const row = b[i] as number[];
        for (let j = 0; j < n; j++) {
          row[j] =
            (row[j] as number) +
            (rho * rho * yby + rho) * (s[i] as number) * (s[j] as number) -
            rho * ((by[i] as number) * (s[j] as number) + (s[i] as number) * (by[j] as number));
        }
      }
    }
    if (moved < 1e-13 * (1 + Math.abs(fx))) break;
  }
  return x;
};

/**
 * The covariance of the log-scale parameters at `x`: the inverse of `f`'s negative Hessian; where that is not positive
 * definite, its diagonal (each at least the prior's curvature `floor`).
 */
export const laplaceCovariance = (f: (x: Float64Array) => number, x: Float64Array, floor: readonly number[]): number[][] => {
  const neg = hessian(f, x).map((row) => row.map((v) => -v));
  if (positiveDefinite(neg)) return invertSymmetric(neg);
  return neg.map((row, i) => row.map((v, j) => (i === j ? 1 / Math.max(v, floor[i] as number) : 0)));
};

/**
 * MAP on the log scale with log-normal priors (no boundary at 0), quasi-Newton, spreads from the Hessian. `logLik` takes
 * every τ's log, in `priors`' order. `median`, `lo`, `hi` (2.5 % and 97.5 %) per τ on the τ scale; `cov` the log-τs'
 * covariance (the inverse Hessian). One hyperparameter keeps the grid (`tauPosterior`).
 */
export const penalisedMarginal = (
  logLik: (logTaus: Float64Array) => number,
  priors: readonly TauPrior[],
): { median: number[]; lo: number[]; hi: number[]; cov: number[][] } => penalisedMarginalWith(logLik, priors, {});

/**
 * `penalisedMarginal` with, optionally, `logLik`'s analytic gradient (`withGradient`, the same log-likelihood and its
 * gradient in the log τs) and the search's start (`start`, else the priors' means). The MAP and the spreads are the
 * same; only the search is cheaper.
 */
export const penalisedMarginalWith = (
  logLik: (logTaus: Float64Array) => number,
  priors: readonly TauPrior[],
  options: {
    withGradient?: (logTaus: Float64Array) => { value: number; gradient: Float64Array };
    start?: readonly number[];
  },
): { median: number[]; lo: number[]; hi: number[]; cov: number[][] } => {
  const penalty = (x: Float64Array): number => {
    let s = 0;
    for (let j = 0; j < priors.length; j++) {
      const p = priors[j] as TauPrior;
      const z = ((x[j] as number) - p.logMean) / p.logSd;
      s -= 0.5 * z * z;
    }
    return s;
  };
  const objective = (x: Float64Array): number => {
    const s = logLik(x) + penalty(x);
    return Number.isNaN(s) ? Number.NEGATIVE_INFINITY : s;
  };
  const withGradient = options.withGradient;
  const objectiveWithGradient =
    withGradient === undefined
      ? undefined
      : (x: Float64Array): { value: number; gradient: Float64Array } => {
          const r = withGradient(x);
          const s = r.value + penalty(x);
          const gradient = Float64Array.from(r.gradient);
          for (let j = 0; j < priors.length; j++) {
            const p = priors[j] as TauPrior;
            gradient[j] = (gradient[j] as number) - ((x[j] as number) - p.logMean) / (p.logSd * p.logSd);
          }
          return { value: Number.isNaN(s) ? Number.NEGATIVE_INFINITY : s, gradient };
        };
  const x = maximise(objective, options.start ?? priors.map((p) => p.logMean), objectiveWithGradient);
  const cov = laplaceCovariance(
    objective,
    x,
    priors.map((p) => 1 / (p.logSd * p.logSd)),
  );
  const median: number[] = [];
  const lo: number[] = [];
  const hi: number[] = [];
  for (let j = 0; j < priors.length; j++) {
    const sd = Math.sqrt((cov[j] as number[])[j] as number);
    median.push(Math.exp(x[j] as number));
    lo.push(Math.exp((x[j] as number) - Z * sd));
    hi.push(Math.exp((x[j] as number) + Z * sd));
  }
  return { median, lo, hi, cov };
};

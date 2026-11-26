// The numerical pieces the Student-t helpers share (race-model math §3.2): log Γ, the generalised Gauss–Laguerre rule
// for the gamma(ν/2, ν/2) mixing variable of a Student-t, and the t's log density. Pure (C2).

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** log Γ(x) for x > 0 (Lanczos, g = 7; relative error about 1e-15). */
export const logGamma = (x: number): number => {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - logGamma(1 - x);
  const z = x - 1;
  let a = LANCZOS[0] as number;
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += (LANCZOS[i] as number) / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
};

const studentConstants = new Map<number, number>();

/** The Student-t's log normalising constant at scale 1: `log Γ((ν+1)/2) − log Γ(ν/2) − ½ log(νπ)` (cached per ν). */
const studentConstant = (nu: number): number => {
  let c = studentConstants.get(nu);
  if (c === undefined) {
    c = logGamma((nu + 1) / 2) - logGamma(nu / 2) - 0.5 * Math.log(nu * Math.PI);
    studentConstants.set(nu, c);
  }
  return c;
};

/** The Student-t's log density of `x` with scale `scale` and ν degrees of freedom (ν = ∞: the normal). */
export const logStudent = (x: number, scale: number, nu: number): number => {
  const z = x / scale;
  if (!Number.isFinite(nu)) return -0.5 * Math.log(2 * Math.PI) - Math.log(scale) - 0.5 * z * z;
  return studentConstant(nu) - Math.log(scale) - ((nu + 1) / 2) * Math.log1p((z * z) / nu);
};

/** The normal's log density of `x` with variance `v`. */
export const logNormal = (x: number, v: number): number => -0.5 * Math.log(2 * Math.PI * v) - (x * x) / (2 * v);

/** Nodes of the scale mixture: the mixing variable λ (mean 1) at each node with its probability (Σ = 1). */
export type MixtureNodes = { lambda: Float64Array; weight: Float64Array };

const NODES = 16;
const cache = new Map<number, MixtureNodes>();

/**
 * The gamma(ν/2, rate ν/2) mixing variable of a Student-t on `NODES` Gauss–Laguerre nodes: `∫ f(λ) dΓ(λ) ≈ Σ wₖ f(λₖ)`.
 * Generalised Laguerre (α = ν/2 − 1) by Golub–Welsch: the eigenvalues of its Jacobi matrix are the nodes xₖ, the squared
 * first components of its eigenvectors the normalised weights; λₖ = 2xₖ / ν.
 */
export const mixtureNodes = (nu: number): MixtureNodes => {
  const hit = cache.get(nu);
  if (hit !== undefined) return hit;
  const alpha = nu / 2 - 1;
  const n = NODES;
  const d = new Float64Array(n);
  const e = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    d[i] = 2 * i + 1 + alpha;
    if (i > 0) e[i] = Math.sqrt(i * (i + alpha));
  }
  const z = Array.from({ length: n }, (_, i) => {
    const row = new Float64Array(n);
    row[i] = 1;
    return row;
  });
  tridiagonalEigen(d, e, z);
  const lambda = new Float64Array(n);
  const weight = new Float64Array(n);
  let total = 0;
  for (let k = 0; k < n; k++) {
    const v = (z[0] as Float64Array)[k] as number;
    lambda[k] = (2 * (d[k] as number)) / nu;
    weight[k] = v * v;
    total += v * v;
  }
  for (let k = 0; k < n; k++) weight[k] = (weight[k] as number) / total;
  const nodes = { lambda, weight };
  cache.set(nu, nodes);
  return nodes;
};

/** Gauss–Hermite nodes for a standard normal: `∫ f(x) φ(x) dx ≈ Σ wₖ f(xₖ)` (Σ w = 1). */
export type HermiteNodes = { x: Float64Array; weight: Float64Array };

const hermiteCache = new Map<number, HermiteNodes>();

/**
 * `n` Gauss–Hermite nodes for the standard normal (probabilists' Hermite) by Golub–Welsch: the eigenvalues of the Jacobi
 * matrix (diagonal 0, sub-diagonal √k) are the nodes, the squared first components of its eigenvectors the weights.
 */
export const hermiteNodes = (n: number): HermiteNodes => {
  const hit = hermiteCache.get(n);
  if (hit !== undefined) return hit;
  const d = new Float64Array(n);
  const e = new Float64Array(n);
  for (let i = 1; i < n; i++) e[i] = Math.sqrt(i);
  const z = Array.from({ length: n }, (_, i) => {
    const row = new Float64Array(n);
    row[i] = 1;
    return row;
  });
  tridiagonalEigen(d, e, z);
  const x = new Float64Array(n);
  const weight = new Float64Array(n);
  let total = 0;
  for (let k = 0; k < n; k++) {
    const v = (z[0] as Float64Array)[k] as number;
    x[k] = d[k] as number;
    weight[k] = v * v;
    total += v * v;
  }
  for (let k = 0; k < n; k++) weight[k] = (weight[k] as number) / total;
  const nodes = { x, weight };
  hermiteCache.set(n, nodes);
  return nodes;
};

/**
 * The eigen-decomposition of a symmetric tridiagonal matrix in place (implicit QL; `d` the diagonal → eigenvalues, `e[i]`
 * the sub-diagonal entry left of `d[i]` (e[0] unused), `z` starts as I and ends with the eigenvectors as columns).
 */
const tridiagonalEigen = (d: Float64Array, e: Float64Array, z: Float64Array[]): void => {
  const n = d.length;
  for (let i = 1; i < n; i++) e[i - 1] = e[i] as number;
  e[n - 1] = 0;
  for (let l = 0; l < n; l++) {
    let iter = 0;
    for (;;) {
      let m = l;
      for (; m < n - 1; m++) {
        const dd = Math.abs(d[m] as number) + Math.abs(d[m + 1] as number);
        if (Math.abs(e[m] as number) <= Number.EPSILON * dd) break;
      }
      if (m === l) break;
      if (iter++ > 60) throw new Error('estimation: eigenvalues did not converge');
      let g = ((d[l + 1] as number) - (d[l] as number)) / (2 * (e[l] as number));
      let r = Math.hypot(g, 1);
      g = (d[m] as number) - (d[l] as number) + (e[l] as number) / (g + (g >= 0 ? Math.abs(r) : -Math.abs(r)));
      let s = 1;
      let c = 1;
      let p = 0;
      let i = m - 1;
      for (; i >= l; i--) {
        let f = s * (e[i] as number);
        const b = c * (e[i] as number);
        r = Math.hypot(f, g);
        e[i + 1] = r;
        if (r === 0) {
          d[i + 1] = (d[i + 1] as number) - p;
          e[m] = 0;
          break;
        }
        s = f / r;
        c = g / r;
        g = (d[i + 1] as number) - p;
        r = ((d[i] as number) - g) * s + 2 * c * b;
        p = s * r;
        d[i + 1] = g + p;
        g = c * r - b;
        for (let k = 0; k < n; k++) {
          const row = z[k] as Float64Array;
          f = row[i + 1] as number;
          row[i + 1] = s * (row[i] as number) + c * f;
          row[i] = c * (row[i] as number) - s * f;
        }
      }
      if (r === 0 && i >= l) continue;
      d[l] = (d[l] as number) - p;
      e[l] = g;
      e[m] = 0;
    }
  }
};

/** log Σ exp(xs) without overflow; −∞ for an empty or all −∞ list. */
export const logSumExp = (xs: ArrayLike<number>): number => {
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < xs.length; i++) if ((xs[i] as number) > max) max = xs[i] as number;
  if (!Number.isFinite(max)) return max;
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += Math.exp((xs[i] as number) - max);
  return max + Math.log(s);
};

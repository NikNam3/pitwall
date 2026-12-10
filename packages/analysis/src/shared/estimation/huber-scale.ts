// Huber's proposal 2 (location and scale together, ψ clipped at k = 1.345): the one robust spread of a sample around its
// own robust centre, with its constants at the normal (C43: one owner of the rule; `pit-stop`'s σ_stop, `pit-loss`'s
// share noise).

/** Huber's tuning constant (95 % efficiency at the normal), as `robust`. */
const K = 1.345;
/** MAD → σ at the normal. */
const MAD_SD = 1.482602218505602;
const MAX_ITERATIONS = 200;

/** The error function (a series to convergence; Abramowitz–Stegun 7.1.26 is too coarse for a constant). */
export function erf(x: number): number {
  let sum = x;
  let term = x;
  for (let n = 1; n < 200; n++) {
    term *= (-x * x) / n;
    const add = term / (2 * n + 1);
    sum += add;
    if (Math.abs(add) < 1e-17) break;
  }
  return (2 / Math.sqrt(Math.PI)) * sum;
}

/**
 * Huber's proposal 2 at the normal, χ(z) = min(z², k²) − β: `k` its tuning constant, `beta` = E[min(Z², k²)] (its
 * consistency factor), `variance` = E[χ²] / E[Z χ′(Z)]², the asymptotic variance of σ̂ / σ times n.
 */
export const HUBER_PROPOSAL_2: { readonly k: number; readonly beta: number; readonly variance: number } = (() => {
  const k = K;
  const phi = Math.exp(-0.5 * k * k) / Math.sqrt(2 * Math.PI);
  const cdf = 0.5 * (1 + erf(k / Math.SQRT2));
  const inside = 2 * cdf - 1; // P(|Z| < k)
  const tail = 2 * (1 - cdf);
  const m2 = inside - 2 * k * phi; // E[Z²; |Z| < k]
  const m4 = 3 * inside - 2 * phi * (k ** 3 + 3 * k); // E[Z⁴; |Z| < k]
  const beta = m2 + k * k * tail;
  const chi2 = m4 + k ** 4 * tail - beta * beta;
  return { k, beta, variance: chi2 / (2 * m2) ** 2 };
})();

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
};

/**
 * Huber's proposal 2 over groups each around its own centre, the scale pooled (user, 2026-12-08): from each group's
 * median and the pooled MAD, the centres and the one scale solved together, the scale's divisor (n − k) · β with one
 * degree of freedom per centre (supervisor ruling, CHAIN round 2 Q1 a). One group is `huberSpread`. 0 when the groups
 * show no spread or leave no degree of freedom.
 */
export function pooledHuberSpread(groups: readonly (readonly number[])[]): number {
  const n = groups.reduce((sum, g) => sum + g.length, 0);
  const dof = n - groups.length;
  if (dof < 1) return 0;
  const { k, beta } = HUBER_PROPOSAL_2;
  const centres = groups.map((g) => median(g));
  let scale = MAD_SD * median(groups.flatMap((g, j) => g.map((x) => Math.abs(x - (centres[j] as number)))));
  if (!(scale > 0)) return 0;
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    const c = k * scale;
    let ss = 0;
    let moved = 0;
    let size = 0;
    groups.forEach((g, j) => {
      const centre = centres[j] as number;
      let sw = 0;
      let swx = 0;
      for (const x of g) {
        const r = x - centre;
        const a = Math.abs(r);
        const w = a <= c ? 1 : c / a;
        sw += w;
        swx += w * x;
        ss += Math.min(r * r, c * c);
      }
      const next = swx / sw;
      moved += Math.abs(next - centre);
      size = Math.max(size, Math.abs(next));
      centres[j] = next;
    });
    const nextScale = Math.sqrt(ss / (dof * beta));
    moved += Math.abs(nextScale - scale);
    scale = nextScale;
    if (moved <= 1e-12 * (1 + size)) break;
  }
  return scale;
}

/**
 * The spread of `xs` around their own robust centre: Huber's proposal 2, started from the median and the MAD; 0 when they
 * show no spread (fewer than two, or all equal). The one-group `pooledHuberSpread`.
 */
export function huberSpread(xs: readonly number[]): number {
  return pooledHuberSpread([xs]);
}

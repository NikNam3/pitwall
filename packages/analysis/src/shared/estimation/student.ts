// The heavy tail, one convention everywhere (race-model math §3.2, §4.3; R25, R65): a level, or a profile's deviation
// from its parent, is Student-t with ν, handled as a scale mixture of normals.
import { logSumExp, mixtureNodes } from './quadrature.ts';

/**
 * The scale mixture of `y = u + e`, `u ~ t_ν(0, tau)`, `e ~ N(0, se²)`: per Gauss–Laguerre node of the mixing variable λ
 * its log weight `log wₖ + log N(y; 0, se² + τ²/λₖ)` and that variance. ν = ∞: one node, λ = 1.
 */
export const mixtureTerms = (y: number, se: number, tau: number, nu: number): { logTerm: Float64Array; variance: Float64Array } => {
  if (!Number.isFinite(nu)) {
    const v = se * se + tau * tau;
    return { logTerm: Float64Array.of(-0.5 * Math.log(2 * Math.PI * v) - (y * y) / (2 * v)), variance: Float64Array.of(v) };
  }
  const { lambda, weight } = mixtureNodes(nu);
  const n = lambda.length;
  const logTerm = new Float64Array(n);
  const variance = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const v = se * se + (tau * tau) / (lambda[k] as number);
    variance[k] = v;
    logTerm[k] = Math.log(weight[k] as number) - 0.5 * Math.log(2 * Math.PI * v) - (y * y) / (2 * v);
  }
  return { logTerm, variance };
};

const logWeights = new Map<number, Float64Array>();

/** The mixture's nodes with the log of each weight (cached per ν). */
const nodesOf = (nu: number): { lambda: Float64Array; logWeight: Float64Array } => {
  const { lambda, weight } = mixtureNodes(nu);
  let logWeight = logWeights.get(nu);
  if (logWeight === undefined) {
    logWeight = weight.map((w) => Math.log(w));
    logWeights.set(nu, logWeight);
  }
  return { lambda, logWeight };
};

/**
 * A level's Student-t likelihood as a scale mixture of normals (math §3.2): the log density of `y = u + e`,
 * `u ~ t_ν(0, tau)`, `e ~ N(0, se²)`; Gauss–Laguerre quadrature over the gamma(ν/2, ν/2) mixing variable, 16 nodes.
 */
export const tMarginal = (y: number, se: number, tau: number, nu: number): number => tMarginalDerivatives(y, se, tau, nu).log;

/**
 * `tMarginal` with its first two derivatives in `y` (the mixture's score and curvature), for a Laplace step over a
 * location the levels deviate from.
 */
export const tMarginalDerivatives = (y: number, se: number, tau: number, nu: number): { log: number; d1: number; d2: number } => {
  let log: number;
  let m1 = 0; // E[1/V]
  let m2 = 0; // E[1/V²]
  if (!Number.isFinite(nu)) {
    const v = se * se + tau * tau;
    log = -0.5 * Math.log(2 * Math.PI * v) - (y * y) / (2 * v);
    m1 = 1 / v;
    m2 = 1 / (v * v);
  } else {
    // one pass over the nodes with a running maximum (no allocation: this is the inner loop of every t likelihood)
    const { lambda, logWeight } = nodesOf(nu);
    const se2 = se * se;
    const tau2 = tau * tau;
    let max = Number.NEGATIVE_INFINITY;
    let sum = 0;
    for (let k = 0; k < lambda.length; k++) {
      const v = se2 + tau2 / (lambda[k] as number);
      const lt = (logWeight[k] as number) - 0.5 * Math.log(v) - (y * y) / (2 * v);
      if (lt > max) {
        const f = Math.exp(max - lt);
        sum *= f;
        m1 *= f;
        m2 *= f;
        max = lt;
      }
      const p = Math.exp(lt - max);
      sum += p;
      m1 += p / v;
      m2 += p / (v * v);
    }
    log = max + Math.log(sum) - 0.5 * Math.log(2 * Math.PI);
    m1 /= sum;
    m2 /= sum;
  }
  // p'/p = −y E[1/V];  p''/p = E[y²/V² − 1/V];  (log p)'' = p''/p − (p'/p)²
  const d1 = -y * m1;
  const d2 = y * y * m2 - m1 - d1 * d1;
  return { log, d1, d2 };
};

/** The scale-mixture weight of a deviation `r` standardised by its scale (math §3.2): `(ν + 1) / (ν + r²)`; ν = ∞: 1. */
export const tWeight = (r: number, nu: number): number => (Number.isFinite(nu) ? (nu + 1) / (nu + r * r) : 1);

/** The fixed point's iterations (math §3.2: three). */
const T_UPDATE_ITERATIONS = 3;

/**
 * The scale-mixture fixed point (math §3.2): a level with prior `mean ± sd`, each observation `value = level + u + e`,
 * `u ~ t_ν(0, tau)`, `e ~ N(0, variance)`; three iterations of the closed-form normal update (`levelsShift`'s), each
 * observation's weight `(ν + 1) / (ν + r²)`, `r` its standardised deviation.
 */
export const tUpdate = (
  prior: { mean: number; sd: number },
  obs: readonly { value: number; variance: number }[],
  tau: number,
  nu: number,
): { mean: number; sd: number } => {
  if (obs.length === 0) return { mean: prior.mean, sd: prior.sd };
  const pPrior = 1 / (prior.sd * prior.sd);
  let mean = prior.mean;
  let precision = pPrior;
  for (let it = 0; it < T_UPDATE_ITERATIONS; it++) {
    let p = pPrior;
    let s = prior.mean * pPrior;
    for (const o of obs) {
      // the deviation u standardised by its scale against the level's current mean
      const r = (o.value - mean) / Math.sqrt(o.variance + tau * tau);
      const lambda = tWeight(r, nu);
      const w = 1 / (o.variance + (tau * tau) / lambda);
      p += w;
      s += o.value * w;
    }
    mean = s / p;
    precision = p;
  }
  return { mean, sd: 1 / Math.sqrt(precision) };
};

/**
 * R65 (replaces the limited-translation cap): a scalar per-profile estimate's pull toward its parent with a Student-t
 * deviation (ν; scale mixture, Gauss–Laguerre as `tMarginal`), so a profile its data puts far from the parent escapes
 * the pull.
 */
export const tShrink = (
  own: { value: number; se: number },
  parent: { mean: number; tauBetween: number },
  nu: number,
): { value: number; sd: number } => {
  const y = own.value - parent.mean;
  const se2 = own.se * own.se;
  const { logTerm, variance } = mixtureTerms(y, own.se, parent.tauBetween, nu);
  const log = logSumExp(logTerm);
  let m = 0;
  let second = 0;
  for (let k = 0; k < logTerm.length; k++) {
    const p = Math.exp((logTerm[k] as number) - log);
    const v = variance[k] as number;
    const prior2 = v - se2; // τ² / λₖ
    // given λₖ: the normal shrink of y toward 0 with between variance τ²/λₖ
    const mk = (y * prior2) / v;
    const vk = (se2 * prior2) / v;
    m += p * mk;
    second += p * (vk + mk * mk);
  }
  return { value: parent.mean + m, sd: Math.sqrt(Math.max(0, second - m * m)) };
};

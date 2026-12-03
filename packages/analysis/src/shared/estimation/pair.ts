// A pair's exact likelihood of τ (race-model math §3 "Learning τ_S and τ_W", §3.2; R25, R61): the one owner (C43), read
// by session-levels' τ_S (E5) and τ_W (E8) and by `tauLogLik` for a pair of groups.
import { logNormal, mixtureNodes } from './quadrature.ts';

/** `pairLogLik`'s scratch terms (filled and read within one call only). */
let TERMS = new Float64Array(0);

/**
 * log of the density of a pair's difference `d = y_1 − y_2`, each `y = μ + u + e`, `u ~ t_ν(0, τ)` (ν = ∞: normal), the
 * two measurement errors' variances summed in `v`, μ flat and integrated out. As a scale mixture of normals (the one
 * convention, `mixtureNodes`): per pair of mixing nodes `N(d; 0, v + τ² (1/λ_k + 1/λ_l))`, weighted `w_k w_l`.
 * ν = ∞: the normal, `N(d; 0, v + 2τ²)`.
 */
export const pairLogLik = (d: number, v: number, tau: number, nu: number): number => {
  const tau2 = tau * tau;
  if (!Number.isFinite(nu)) return logNormal(d, v + 2 * tau2);
  const { lambda, weight } = mixtureNodes(nu);
  const n = lambda.length;
  let max = Number.NEGATIVE_INFINITY;
  const terms = TERMS.length === n * n ? TERMS : (TERMS = new Float64Array(n * n));
  for (let k = 0; k < n; k++) {
    const ik = 1 / (lambda[k] as number);
    const lk = Math.log(weight[k] as number);
    for (let l = 0; l < n; l++) {
      const t = lk + Math.log(weight[l] as number) + logNormal(d, v + tau2 * (ik + 1 / (lambda[l] as number)));
      terms[k * n + l] = t;
      if (t > max) max = t;
    }
  }
  let sum = 0;
  for (let i = 0; i < terms.length; i++) sum += Math.exp((terms[i] as number) - max);
  return max + Math.log(sum);
};

// A pair's exact likelihood of τ (race-model math §3 "Learning τ_S and τ_W", §3.2; R25, R61): the one owner (C43).
// Test-phase stub (E5 round 2, Req 5): the implement phase moves session-levels' pair density here.

/**
 * log of the density of a pair's difference `d = y_1 − y_2`, each `y = μ + u + e`, `u ~ t_ν(0, τ)` (ν = ∞: normal), the
 * two measurement errors' variances summed in `v`, μ flat and integrated out.
 */
export const pairLogLik = (_d: number, _v: number, _tau: number, _nu: number): number => {
  throw new Error('pairLogLik: not implemented (E5 round 2 test phase)');
};

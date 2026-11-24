// The heavy tail, one convention everywhere (race-model math §3.2, §4.3; R25, R65): a level, or a profile's deviation
// from its parent, is Student-t with ν, handled as a scale mixture of normals.

/**
 * A level's Student-t likelihood as a scale mixture of normals (math §3.2): the log density of `y = u + e`,
 * `u ~ t_ν(0, tau)`, `e ~ N(0, se²)`; Gauss–Laguerre quadrature over the gamma(ν/2, ν/2) mixing variable, 16 nodes.
 */
export const tMarginal = (_y: number, _se: number, _tau: number, _nu: number): number => {
  throw new Error('M2b');
};

/**
 * The scale-mixture fixed point (math §3.2): a level with prior `mean ± sd`, each observation `value = level + u + e`,
 * `u ~ t_ν(0, tau)`, `e ~ N(0, variance)`; three iterations of the closed-form normal update (`levelsShift`'s), each
 * observation's weight `(ν + 1) / (ν + r²)`, `r` its standardised deviation.
 */
export const tUpdate = (
  _prior: { mean: number; sd: number },
  _obs: readonly { value: number; variance: number }[],
  _tau: number,
  _nu: number,
): { mean: number; sd: number } => {
  throw new Error('M2b');
};

/**
 * R65 (replaces the limited-translation cap): a scalar per-profile estimate's pull toward its parent with a Student-t
 * deviation (ν; scale mixture, Gauss–Laguerre as `tMarginal`), so a profile its data puts far from the parent escapes
 * the pull.
 */
export const tShrink = (
  _own: { value: number; se: number },
  _parent: { mean: number; tauBetween: number },
  _nu: number,
): { value: number; sd: number } => {
  throw new Error('M2b');
};

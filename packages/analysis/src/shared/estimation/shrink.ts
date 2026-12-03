// Shrinkage of one thing toward its parent (race-model math §4.3).

export type Shrunk = { value: number; spread: number };

/**
 * Own estimate `y ± se` shrunk toward the parent `mu` with between spread `tau`:
 * `value = (y/se² + mu/tau²) / (1/se² + 1/tau²)`, `spread = 1 / √(1/se² + 1/tau²)`.
 * An infinite `se` gives the parent, an infinite `tau` the own estimate; a zero spread on one side keeps that side.
 */
export const shrink = (y: number, se: number, mu: number, tau: number): Shrunk => {
  if (!Number.isFinite(se)) return { value: mu, spread: tau };
  if (!Number.isFinite(tau)) return { value: y, spread: se };
  if (se === 0) return { value: y, spread: 0 };
  if (tau === 0) return { value: mu, spread: 0 };
  const py = 1 / (se * se);
  const pm = 1 / (tau * tau);
  const precision = py + pm;
  return { value: (y * py + mu * pm) / precision, spread: 1 / Math.sqrt(precision) };
};

// The levels of the session effect, their zero points and drift (race-model math §3, §6.1, §9.6).

/**
 * An earlier session of the round measured `x` above `T` with measurement spread `m` (math §3): the round level
 * `shift = x · tauW² / (tauW² + tauS² + m²)`, `spread = √var(W)`, `var(W) = 1 / (1/tauW² + 1/(tauS² + m²))`.
 */
export const levelsShift = (x: number, m: number, tauW: number, tauS: number): { shift: number; spread: number } => {
  const w2 = tauW * tauW;
  const other = tauS * tauS + m * m;
  return { shift: (x * w2) / (w2 + other), spread: Math.sqrt((w2 * other) / (w2 + other)) };
};

/** A session's learning weight under drift (math §9.6): `1 / (se² + tauS² + drift² · age)`, age in sessions driven. */
export const driftWeight = (se: number, tauS: number, drift: number, age: number): number =>
  1 / (se * se + tauS * tauS + drift * drift * age);

/**
 * The zero point of a set of levels (math §6.1): `values` minus their weighted mean, so `Σ wᵢ · resultᵢ = 0` and every
 * difference is kept. `weights` default to 1 each (same length as `values`, else a bug: throws); an empty input gives `[]`.
 */
export const sumToZero = (values: readonly number[], weights?: readonly number[]): number[] => {
  if (weights !== undefined && weights.length !== values.length) throw new Error('sumToZero: weights of another length');
  if (values.length === 0) return [];
  let sw = 0;
  let swx = 0;
  values.forEach((v, i) => {
    const w = weights === undefined ? 1 : (weights[i] as number);
    sw += w;
    swx += w * v;
  });
  const mean = swx / sw;
  return values.map((v) => v - mean);
};

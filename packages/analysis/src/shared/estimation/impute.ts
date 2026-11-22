// The cut's multiple imputation, pooled by Rubin's rules (race-model math §8.1).
import { invertSymmetric, multiply, zeroMatrix, zeros } from './matrix.ts';

export type Refit = { value: number; variance: number };
export type Imputed = { value: number; own: number; total: number; sensitivities: number[] };

/**
 * `m` refits, refit `i` made with the read values `draws[i]` (one number per read value `j`, the same count in every
 * row; `draws.length = refits.length`, else a bug: throws; no refit is a bug too):
 * - `value` = mean of the refits' values;
 * - `own` = √W, W = mean of the refits' variances;
 * - `total` = √(W + (1 + 1/m) · B), B = the refits' values' sample variance (divisor m − 1; 0 with one refit);
 * - `sensitivities[j]` = ∂value/∂(read value j): the least-squares coefficient of value j in the multiple regression of
 *   the refits' values on the draws (with an intercept); `[]` with no read values.
 */
export const rubin = (refits: readonly Refit[], draws: readonly (readonly number[])[]): Imputed => {
  const m = refits.length;
  if (m === 0) throw new Error('rubin: no refit');
  if (draws.length !== m) throw new Error('rubin: one row of draws per refit');
  const p = (draws[0] as readonly number[]).length;
  if (draws.some((d) => d.length !== p)) throw new Error('rubin: rows of draws of different length');

  const value = refits.reduce((s, r) => s + r.value, 0) / m;
  const w = refits.reduce((s, r) => s + r.variance, 0) / m;
  const b = m > 1 ? refits.reduce((s, r) => s + (r.value - value) ** 2, 0) / (m - 1) : 0;
  return { value, own: Math.sqrt(w), total: Math.sqrt(w + (1 + 1 / m) * b), sensitivities: slopes(refits, draws, value, p) };
};

/** The slopes of the multiple regression of the refits' values on the draws, intercept removed by centring. */
const slopes = (refits: readonly Refit[], draws: readonly (readonly number[])[], value: number, p: number): number[] => {
  if (p === 0) return [];
  const m = refits.length;
  const means = zeros(p);
  for (const d of draws) d.forEach((x, j) => (means[j] = (means[j] as number) + x / m));
  const dtd = zeroMatrix(p);
  const dtv = zeros(p);
  draws.forEach((d, i) => {
    const v = (refits[i] as Refit).value - value;
    for (let j = 0; j < p; j++) {
      const xj = (d[j] as number) - (means[j] as number);
      dtv[j] = (dtv[j] as number) + xj * v;
      const row = dtd[j] as number[];
      for (let k = 0; k < p; k++) row[k] = (row[k] as number) + xj * ((d[k] as number) - (means[k] as number));
    }
  });
  return multiply(invertSymmetric(dtd), dtv);
};

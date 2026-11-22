// The cut's multiple imputation, pooled by Rubin's rules (race-model math §8.1). M2 test phase: stub.
import { notImplemented } from './types.ts';

export type Refit = { value: number; variance: number };
export type Imputed = { value: number; own: number; total: number; sensitivities: number[] };

/**
 * `m` refits, refit `i` made with the read values `draws[i]` (one number per read value `j`, the same count in every
 * row; `draws.length = refits.length`):
 * - `value` = mean of the refits' values;
 * - `own` = √W, W = mean of the refits' variances;
 * - `total` = √(W + (1 + 1/m) · B), B = the refits' values' sample variance (divisor m − 1);
 * - `sensitivities[j]` = ∂value/∂(read value j): the least-squares coefficient of value j in the multiple regression of
 *   the refits' values on the draws (with an intercept); `[]` with no read values.
 */
export const rubin: (refits: readonly Refit[], draws: readonly (readonly number[])[]) => Imputed = notImplemented;

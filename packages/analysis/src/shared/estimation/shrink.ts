// Shrinkage of one thing toward its parent (race-model math §4.3). M2 test phase: stub.
import { notImplemented } from './types.ts';

export type Shrunk = { value: number; spread: number };

/**
 * Own estimate `y ± se` shrunk toward the parent `mu` with between spread `tau`:
 * `value = (y/se² + mu/tau²) / (1/se² + 1/tau²)`, `spread = 1 / √(1/se² + 1/tau²)`.
 */
export const shrink: (y: number, se: number, mu: number, tau: number) => Shrunk = notImplemented;

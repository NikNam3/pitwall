// The levels of the session effect, their zero points and drift (race-model math §3, §6.1, §9.6). M2 test phase: stubs.
import { notImplemented } from './types.ts';

/**
 * An earlier session of the round measured `x` above `T` with measurement spread `m` (math §3): the round level
 * `shift = x · tauW² / (tauW² + tauS² + m²)`, `spread = √var(W)`, `var(W) = 1 / (1/tauW² + 1/(tauS² + m²))`.
 */
export const levelsShift: (x: number, m: number, tauW: number, tauS: number) => { shift: number; spread: number } = notImplemented;

/** A session's learning weight under drift (math §9.6): `1 / (se² + tauS² + drift² · age)`, age in sessions driven. */
export const driftWeight: (se: number, tauS: number, drift: number, age: number) => number = notImplemented;

/**
 * The zero point of a set of levels (math §6.1): `values` minus their weighted mean, so `Σ wᵢ · resultᵢ = 0` and every
 * difference is kept. `weights` default to 1 each (same length as `values`); an empty input gives `[]`.
 */
export const sumToZero: (values: readonly number[], weights?: readonly number[]) => number[] = notImplemented;

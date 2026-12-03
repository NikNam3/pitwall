// A plan's policy and the forecast's compounds (SP4.3d spec §5.1; race model Plan 2 P0, R0): a leaf of the log path
// (C90), which a plan decision fact and the decisions decoder name. `forecast.ts` re-exports both and stays outside the
// rules version's walk.
import type { NoiseCompound } from './analyses/driver-noise.ts';

/** The compounds in `StartingPoint.compound`'s index order. */
export const NOISE_COMPOUNDS = ['soft', 'medium', 'hard', 'inter', 'wet'] as const satisfies readonly NoiseCompound[];

/**
 * One car's stops to the flag (SP4.3d spec §5.1): a plan is a stop list. `startCompound` only before the start (the
 * planning round).
 */
export type Policy = { startCompound?: NoiseCompound; stops: { lap: number; compound: NoiseCompound }[] };

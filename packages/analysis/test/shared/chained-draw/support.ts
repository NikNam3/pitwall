// Shared by C7's tests (race model Plan 2 Task C7; math §8.1, §12; R39): many races drawn from one input, each from its
// own seeded sub-stream (`profileRng(seed, race)`, C2), and the sample moments the tests compare.
import type { ChainedValue, LevelDraw, ValueRef } from '@pitwall/domain';
import { drawnRefs, drawRace, type ChainedInput, type DrawScale } from '../../../src/shared/chained-draw/index.ts';
import { profileRng } from '../../../src/race-forecast/draws.ts';

/** A value of the draw with its scale (R93) and its linear total spread `σ_lin` (math §12). */
export type ScaledValue = ChainedValue & { scale: DrawScale; total: number };

/**
 * A learned value of the draw: `value`, own spread `own`, df `df` (0: normal), sensitivities; drawn on `scale` (default
 * linear, R93) with linear total spread `total` (default `own`: exact for a value without sensitivities).
 */
export const value = (ref: ValueRef, v: number, own: number, sensitivities: Record<ValueRef, number> = {}, df = 0, o: { scale?: DrawScale; total?: number } = {}): ScaledValue => ({
  ref,
  value: v,
  own,
  df,
  sensitivities,
  scale: o.scale ?? 'linear',
  total: o.total ?? own,
});

/**
 * A level of the draw drawn for session `target`, normal (ν 10⁶) unless `nu` given; `members` its term's (R45, R81),
 * absent: its value alone; `scale` its value's (R93; default linear).
 */
export const level = (
  ref: ValueRef,
  o: { target?: string; tauRound: number; tauSession: number; nu?: number; observations?: LevelDraw['observations']; members?: LevelDraw['members']; scale?: DrawScale },
): LevelDraw & { scale: DrawScale } => ({
  ref,
  target: o.target ?? 'live',
  tauRound: o.tauRound,
  tauSession: o.tauSession,
  nu: o.nu ?? 1e6,
  rate: false,
  observations: o.observations ?? [],
  ...(o.members === undefined ? {} : { members: o.members }),
  scale: o.scale ?? 'linear',
});

/** `n` races of `input` under base seed `seed` (races 0 … n − 1): per ref of `drawnRefs(input)` its draws. */
export const drawMany = (input: ChainedInput, n: number, seed = 11): Map<ValueRef, Float64Array> => {
  const refs = drawnRefs(input);
  const out = new Map<ValueRef, Float64Array>(refs.map((r) => [r, new Float64Array(n)]));
  for (let i = 0; i < n; i++) {
    const race = drawRace(input, profileRng(seed, i));
    refs.forEach((r, k) => {
      (out.get(r) as Float64Array)[i] = race[k] as number;
    });
  }
  return out;
};

/** The draws of `ref`; throws when the input draws none. */
export const of = (draws: ReadonlyMap<ValueRef, Float64Array>, ref: ValueRef): Float64Array => {
  const d = draws.get(ref);
  if (d === undefined) throw new Error(`no draws of ${ref}`);
  return d;
};

export const mean = (x: ArrayLike<number>): number => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] as number;
  return s / x.length;
};

export const covariance = (x: ArrayLike<number>, y: ArrayLike<number>): number => {
  const mx = mean(x);
  const my = mean(y);
  let s = 0;
  for (let i = 0; i < x.length; i++) s += ((x[i] as number) - mx) * ((y[i] as number) - my);
  return s / (x.length - 1);
};

export const sd = (x: ArrayLike<number>): number => Math.sqrt(covariance(x, x));

/** The `p` quantile of `x` (sorted copy, nearest rank). */
export const quantile = (x: ArrayLike<number>, p: number): number => {
  const sorted = Float64Array.from(x).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] as number;
};

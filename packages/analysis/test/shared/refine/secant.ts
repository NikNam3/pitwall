// The secant math §8.1 states for a sensitivity to a read value (supervisor ruling Task O Q2 b, Task X item 4), as the
// tests compute it from two runs: central with a step of the read's own spread; one-sided with that step where one side
// would leave the read's declared range; where both would, one-sided with the step shrunk to the larger in-range distance.
import type { DrawScale, EntryKey } from '@pitwall/domain';
import { entryOf } from '../../../src/shared/entries/index.ts';

/** A read key's declared range (a `#<setting>` key: its pooled key's). */
export const rangeOf = (key: EntryKey): readonly [number, number] => {
  const e = entryOf(key) ?? entryOf(key.split('#')[0] as EntryKey);
  if (e === undefined) throw new Error(`no declared entry ${key}`);
  return e.range;
};

/**
 * The secant's two points of a read `x ± own` of `key`, as shifts from `x` (math §8.1). A read without an own spread:
 * the secant's limit, the derivative, by a central step small against the value (1e-4 · max(1, |x|)).
 */
export const secantPoints = (x: number, own: number, key: EntryKey): [from: number, to: number] => {
  if (!(own > 0)) {
    const h = 1e-4 * Math.max(1, Math.abs(x));
    return [-h, h];
  }
  const [lo, hi] = rangeOf(key);
  const down = x - own >= lo;
  const up = x + own <= hi;
  if (down && up) return [-own, own];
  if (up) return [0, own];
  if (down) return [-own, 0];
  return hi - x >= x - lo ? [0, hi - x] : [lo - x, 0];
};

/** The secant of `f` over the read's two points (math §8.1), on the result's scale where `on` names it (R96). */
export const secantOf = (f: (shift: number) => number, x: number, own: number, key: EntryKey, on: { scale?: DrawScale; f0?: number } = {}): number => {
  const [from, to] = secantPoints(x, own, key);
  return riseOn(on.scale, f(from), f(to), on.f0 ?? f(0)) / (to - from);
};

/**
 * The result `ref`'s (a value ref or an entry key) scale and value for a secant (R93, R96), as the tests state the rule:
 * a `share` with v̂ in (0, 1) on the logit, a positive quantity (range from 0 or above) with v̂ > 0 on the log, else linear.
 */
export const onResult = (ref: string, f0: number): { scale: DrawScale; f0: number } => {
  const key = (ref.includes('|') ? ref.slice(ref.indexOf('|') + 1) : ref) as EntryKey;
  const e = entryOf(key) ?? entryOf(key.split('#')[0] as EntryKey);
  if (e === undefined) throw new Error(`no declared entry ${key}`);
  const scale: DrawScale = e.unit === 'share' ? (f0 > 0 && f0 < 1 ? 'logit' : 'linear') : e.range[0] >= 0 && f0 > 0 ? 'log' : 'linear';
  return { scale, f0 };
};

/**
 * The secant's rise from `lo` to `hi` on the result's scale (R96, math §8.1): a log-scale result's `v̂ · (ln hi − ln lo)`,
 * a share's `v̂ (1 − v̂) · (logit hi − logit lo)`, every other `hi − lo`; a result whose v̂ lies outside its scale's domain
 * (R93: log v̂ ≤ 0, logit v̂ outside (0, 1)) linear.
 */
export const riseOn = (scale: DrawScale | undefined, lo: number, hi: number, vHat: number): number => {
  if (scale === 'log' && vHat > 0) return vHat * (Math.log(hi) - Math.log(lo));
  if (scale === 'logit' && vHat > 0 && vHat < 1) return vHat * (1 - vHat) * (Math.log(hi / (1 - hi)) - Math.log(lo / (1 - lo)));
  return hi - lo;
};

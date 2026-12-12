// The secant math §8.1 states for a sensitivity to a read value (supervisor ruling Task O Q2 b, Task X item 4), as the
// tests compute it from two runs: central with a step of the read's own spread; one-sided with that step where one side
// would leave the read's declared range; where both would, one-sided with the step shrunk to the larger in-range distance.
import type { EntryKey } from '@pitwall/domain';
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

/** The secant of `f` over the read's two points (math §8.1). */
export const secantOf = (f: (shift: number) => number, x: number, own: number, key: EntryKey): number => {
  const [from, to] = secantPoints(x, own, key);
  return (f(to) - f(from)) / (to - from);
};

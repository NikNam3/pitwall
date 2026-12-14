// The secant of a sensitivity to a read value (math §8.1; simulator switch Task O, Task X item 4): the one rule every
// estimator's and refinement's sensitivity to a read value follows (C43: one owner). Central with a step of the read's
// own spread; one-sided with that step where one side would leave the read's declared range; where both would,
// one-sided with the step shrunk to the larger in-range distance. Without an own spread (or without a read value) the
// secant's limit, the derivative, by a step small against the value.
import type { DrawScale, EntryKey } from '@pitwall/domain';
import { entryOf } from '../entries/index.ts';

/** A read key's declared range (a `#<setting>` key: its pooled key's); `undefined` for a key no unit declares. */
export const rangeOf = (key: EntryKey): readonly [number, number] | undefined => (entryOf(key) ?? entryOf(key.split('#')[0] as EntryKey))?.range;

/** The derivative's step where there is no own spread: small against the value. */
const limitStep = (x: number): number => 1e-4 * Math.max(1, Math.abs(x));

/**
 * The secant's two points of a read `x ± own` (math §8.1), as shifts from `x`, within `range` (none: unbounded). Never
 * two equal points: where the range leaves no room either way, the derivative's small central step.
 */
export const secantPoints = (x: number, own: number, range: readonly [number, number] | undefined): [from: number, to: number] => {
  const step = own > 0 ? own : limitStep(x);
  const [lo, hi] = range ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
  const down = x - step >= lo;
  const up = x + step <= hi;
  if (down && up) return [-step, step];
  if (up) return [0, step];
  if (down) return [-step, 0];
  const points: [number, number] = hi - x >= x - lo ? [0, hi - x] : [lo - x, 0];
  if (points[1] > points[0]) return points;
  const h = limitStep(x);
  return [-h, h];
};

/**
 * The secant of `f` (a result as a function of the read's shift from `x`) over the read's two points (math §8.1), the
 * read of `key` (its declared range; none: unbounded). `f0`: `f(0)` where the caller has it. `_scale`: the result's
 * scale (R96; test-phase stub of simulator switch LG: not yet applied).
 */
export const secantOf = (f: (shift: number) => number, x: number, own: number, key: EntryKey | undefined, f0?: number, _scale: DrawScale = 'linear'): number => {
  const [from, to] = secantPoints(x, own, key === undefined ? undefined : rangeOf(key));
  const at = (by: number): number => (by === 0 && f0 !== undefined ? f0 : f(by));
  return (at(to) - at(from)) / (to - from);
};

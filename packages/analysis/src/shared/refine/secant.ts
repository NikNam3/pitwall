// The secant of a sensitivity to a read value (math §8.1; simulator switch Task O, Task X item 4): the one rule every
// estimator's and refinement's sensitivity to a read value follows (C43: one owner). Central with a step of the read's
// own spread; one-sided with that step where one side would leave the read's declared range; where both would,
// one-sided with the step shrunk to the larger in-range distance. Without an own spread (or without a read value) the
// secant's limit, the derivative, by a step small against the value.
import type { DrawScale, EntryDeclaration, EntryKey } from '@pitwall/domain';
import { entryOf } from '../entries/index.ts';

/** A key's declaration (a `#<setting>` key: its pooled key's); `undefined` for a key no unit declares. */
export const declarationOf = (key: EntryKey): EntryDeclaration | undefined => entryOf(key) ?? entryOf(key.split('#')[0] as EntryKey);

/** A read key's declared range (a `#<setting>` key: its pooled key's); `undefined` for a key no unit declares. */
export const rangeOf = (key: EntryKey): readonly [number, number] | undefined => declarationOf(key)?.range;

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
 * The scale a value is drawn on and its secant taken on (R93, R96; math §8.1, §12), by its entry `e` and its value `v`
 * (v̂): a share (unit `share`) with v̂ in (0, 1) on the logit, a positive quantity (its range from 0 or above) with v̂ > 0
 * on the log, every other (or a value no entry declares) linear. The one rule (C43): the chained draw and every secant
 * site read it.
 */
export const scaleOf = (e: EntryDeclaration | undefined, v: number): DrawScale => {
  if (e === undefined) return 'linear';
  if (e.unit === 'share') return v > 0 && v < 1 ? 'logit' : 'linear';
  return e.range[0] >= 0 && v > 0 ? 'log' : 'linear';
};

const logit = (p: number): number => Math.log(p / (1 - p));

/**
 * The secant of `f` (a result as a function of the read's shift from `x`) over the read's two points (math §8.1), the
 * read of `key` (its declared range; none: unbounded). `f0`: `f(0)` where the caller has it. `scale`: the result's scale
 * (R96, `scaleOf`): a log-scale result's secant on the log, `v̂ · (ln f(to) − ln f(from)) / (to − from)`, a share's on
 * the logit, `v̂ (1 − v̂) · Δ logit f / (to − from)`, `v̂` the result at the read's own value (`f0`, else `f(0)`); a result
 * whose v̂ lies outside its scale's domain (R93), and every linear one, the difference over the step. A shifted result
 * outside the scale's domain gives a non-finite secant: a bug at the site (C3), which keeps its value in range.
 */
export const secantOf = (f: (shift: number) => number, x: number, own: number, key: EntryKey | undefined, f0?: number, scale: DrawScale = 'linear'): number => {
  const [from, to] = secantPoints(x, own, key === undefined ? undefined : rangeOf(key));
  const at = (by: number): number => (by === 0 && f0 !== undefined ? f0 : f(by));
  const lo = at(from);
  const hi = at(to);
  if (scale === 'linear') return (hi - lo) / (to - from);
  const vHat = from === 0 ? lo : to === 0 ? hi : at(0);
  if (scale === 'log' && vHat > 0) return (vHat * (Math.log(hi) - Math.log(lo))) / (to - from);
  if (scale === 'logit' && vHat > 0 && vHat < 1) return (vHat * (1 - vHat) * (logit(hi) - logit(lo))) / (to - from);
  return (hi - lo) / (to - from);
};

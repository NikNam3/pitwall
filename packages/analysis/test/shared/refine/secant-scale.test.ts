// The one §8.1 secant helper on the result's scale (R96, math §8.1; simulator switch LG): a log-scale result's secant is
// taken on the log, `v̂ · (ln f(to) − ln f(from)) / (to − from)`, a share's on the logit, `v̂ (1 − v̂) · Δ logit f / Δ`,
// every other in its unit; `v̂` the result at the read's own value (`f0`, else `f(0)`). A result whose v̂ lies outside its
// scale's domain is linear (R93: only a positive v̂ is drawn on the log, a share in (0, 1) on the logit). A fit of a few
// laps jumps over the step (shape 66 at one point, 0.5 at the other): the log secant is where its levels live.
import { describe, expect, it } from 'vitest';
import { secantOf } from '../../../src/shared/refine/secant.ts';

const logit = (p: number): number => Math.log(p / (1 - p));

/** A result over the read's shift: `lo` at the lower point, `hi` at the upper one, `mid` at the read's own value. */
const jump =
  (lo: number, mid: number, hi: number) =>
  (shift: number): number =>
    shift < 0 ? lo : shift > 0 ? hi : mid;

// an unbounded read at 0 with own spread 1: the points −1 and +1
const X = 0;
const OWN = 1;

describe('secantOf on the result\'s scale (R96)', () => {
  it('a log-scale result that jumps over the step (66 → 0.5): v̂ · Δ ln / step, not the linear difference', () => {
    const f = jump(66, 5, 0.5);
    const want = (5 * (Math.log(0.5) - Math.log(66))) / 2;
    expect(secantOf(f, X, OWN, undefined, 5, 'log')).toBeCloseTo(want, 12);
    expect(secantOf(f, X, OWN, undefined, 5, 'log')).not.toBeCloseTo((0.5 - 66) / 2, 3);
  });

  it('v̂ is f(0) where the caller gives no f0', () => {
    const f = jump(66, 5, 0.5);
    expect(secantOf(f, X, OWN, undefined, undefined, 'log')).toBeCloseTo((5 * (Math.log(0.5) - Math.log(66))) / 2, 12);
  });

  it('a share on the logit: v̂ (1 − v̂) · Δ logit / step', () => {
    const f = jump(0.9, 0.4, 0.1);
    const want = (0.4 * 0.6 * (logit(0.1) - logit(0.9))) / 2;
    expect(secantOf(f, X, OWN, undefined, 0.4, 'logit')).toBeCloseTo(want, 12);
  });

  it('a linear result as before: the difference over the step (also the default)', () => {
    const f = jump(66, 5, 0.5);
    expect(secantOf(f, X, OWN, undefined, 5, 'linear')).toBeCloseTo((0.5 - 66) / 2, 12);
    expect(secantOf(f, X, OWN, undefined, 5)).toBeCloseTo((0.5 - 66) / 2, 12);
  });

  it('a one-sided step (the read at its range\'s edge) keeps the log rule over its own points', () => {
    // a share read at 0.05 with own spread 0.1 (range [0, 1]): the points 0 and +0.1
    const f = (shift: number): number => 2 * Math.exp(3 * shift);
    const got = secantOf(f, 0.05, 0.1, 'pit-loss.inLapShare', undefined, 'log');
    // on the log: 2 · 3 exactly; the linear secant 2 (e^0.3 − 1) / 0.1 ≈ 7.0
    expect(got).toBeCloseTo((2 * (Math.log(f(0.1)) - Math.log(f(0)))) / 0.1, 12);
    expect(got).toBeCloseTo(6, 12);
  });

  it('a result whose v̂ lies outside its scale\'s domain is linear (R93): log at v̂ ≤ 0, logit outside (0, 1)', () => {
    const f = jump(3, 0, 1);
    expect(secantOf(f, X, OWN, undefined, 0, 'log')).toBeCloseTo((1 - 3) / 2, 12);
    const g = jump(0.5, 1, 0.2);
    expect(secantOf(g, X, OWN, undefined, 1, 'logit')).toBeCloseTo((0.2 - 0.5) / 2, 12);
  });
});

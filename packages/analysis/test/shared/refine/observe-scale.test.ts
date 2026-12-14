// `checkEstimator`'s observe property (7) on the observed value's scale (R96, math §8.1; simulator switch LG, delegated
// change to `estimator-properties.ts`): an observed value whose entry is a positive quantity (range within [0, ∞), v̂ > 0)
// has its sensitivities checked against the secant on the log, `v̂ · Δ ln v / Δ read`; a share's on the logit,
// `v̂ (1 − v̂) · Δ logit v / Δ read`; every other value's in its unit, as before. A toy `observe` whose value moves
// exponentially in the read it reports (so the linear and the log secant differ by about 3 % over the read's own spread).
import type { EntryDeclaration, EntryKey, ValueRef } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import type { ReadValue } from '@pitwall/engine/readers';
import { brokenProperty, checkEstimator, type EstimatorCheck } from '../../../../engine/test/support/estimator-properties.ts';
import { toyDriver, toyDriverCheck, type NormalStat } from '../../../../engine/test/support/toy-estimators.ts';

const STOP: EntryKey = 'toy.stopMs';
const POPULATION_PARENTS = { aiDriver: { profile: 'driver:ai-population', key: STOP }, person: { profile: 'driver:defaults', key: STOP } } as const;
const POP_REF: ValueRef = `driver:ai-population|${STOP}`;
/** The snapshot's AI driver population value the toy reads (`toyDriverCheck`'s 3.0, own spread 0.2). */
const POP_AT = 3;
/** The read's pull on the observed value: on the log (or logit) scale, `A` per unit of the read. */
const A = 2;

const logistic = (x: number): number => 1 / (1 + Math.exp(-x));
const logit = (p: number): number => Math.log(p / (1 - p));

/**
 * The toy driver estimator observing, per profile with samples, `shape(mean, pop − 3)`, reporting `claimed(v̂)` as its
 * sensitivity to the AI driver population's value (`v̂` the observed value at the snapshot's population value).
 */
const observing = (shape: (mean: number, d: number) => number, claimed: (vHat: number) => number) => {
  const e = toyDriver(STOP, POPULATION_PARENTS);
  return {
    ...e,
    observe: (s: NormalStat, read: ReadValue) => {
      const pop = read('driver:ai-population', STOP);
      const p0 = pop !== undefined && pop.value.known ? pop.value.value : POP_AT;
      const values = Object.fromEntries(
        Object.entries(s)
          .filter(([, x]) => x.n > 0)
          .map(([p, { n, sum }]) => {
            const vHat = shape(sum / n, 0);
            return [`${p}|${STOP}`, { kind: 'normal' as const, value: shape(sum / n, p0 - POP_AT), variance: 0.09 / n, df: n - 1, sensitivities: { [POP_REF]: claimed(vHat) } }];
          }),
      );
      return { values, blocks: [] };
    },
  };
};

/** `toyDriverCheck` with the toy entry declared as `o` (its unit and range). */
const checkWith = (o: Partial<Pick<EntryDeclaration, 'unit' | 'range'>>): EstimatorCheck<NormalStat> => {
  const c = toyDriverCheck(STOP, POPULATION_PARENTS);
  return { ...c, entries: c.entries.map((d) => (d.key === STOP ? { ...d, ...o } : d)) };
};

// a positive quantity: v = mean · exp(A · d); on the log its secant is v̂ · A exactly
const positive = (mean: number, d: number): number => mean * Math.exp(A * d);
// a share: v = logistic(logit(mean / 10) + A · d); on the logit its secant is v̂ (1 − v̂) · A exactly
const share = (mean: number, d: number): number => logistic(logit(mean / 10) + A * d);
describe('checkEstimator: observe sensitivities on the value\'s scale (R96)', () => {
  it('a positive quantity (range from 0): the log secant v̂ · Δ ln v / Δ read passes', () => {
    const e = observing(positive, (vHat) => vHat * A);
    expect(brokenProperty(() => checkEstimator(e, checkWith({ range: [0, 1e6] })))).toBeUndefined();
  });

  it('a positive quantity reporting the linear secant fails', () => {
    // the linear secant of mean · exp(A d) over ±0.2 is v̂ · sinh(0.4) / 0.2, v̂ the mean
    const e = observing(positive, (vHat) => (vHat * Math.sinh(A * 0.2)) / 0.2);
    expect(brokenProperty(() => checkEstimator(e, checkWith({ range: [0, 1e6] })))).toBe('observeSensitivities');
  });

  it('a share: the logit secant v̂ (1 − v̂) · Δ logit v / Δ read passes; the linear one fails', () => {
    // the read (the toy's own key, now a share's range) lies above 1: its secant one-sided downward; on the logit the
    // toy's value is linear in the read, so the logit secant is exact over any points
    const shareCheck = checkWith({ unit: 'share', range: [0, 1] });
    expect(brokenProperty(() => checkEstimator(observing(share, (vHat) => vHat * (1 - vHat) * A), shareCheck))).toBeUndefined();
    const lin = (vHat: number): number => (vHat - logistic(logit(vHat) - A * 0.2)) / 0.2;
    expect(brokenProperty(() => checkEstimator(observing(share, lin), shareCheck))).toBe('observeSensitivities');
  });

  it('a value whose range holds negatives stays linear: the linear secant passes, the log one fails', () => {
    const lin = (vHat: number): number => (vHat * Math.sinh(A * 0.2)) / 0.2;
    expect(brokenProperty(() => checkEstimator(observing(positive, lin), checkWith({ range: [-1e6, 1e6] })))).toBeUndefined();
    expect(brokenProperty(() => checkEstimator(observing(positive, (vHat) => vHat * A), checkWith({ range: [-1e6, 1e6] })))).toBe('observeSensitivities');
  });
});

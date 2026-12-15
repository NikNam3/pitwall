// A track's hazard value pulled toward the population's carries math §8.1's secant as its sensitivity to the population
// (supervisor ruling Task O Q3 a; simulator switch Task X item 4): over the population value's ± own spread (one-sided at
// its declared range's edge), computed here from two pulls at its two points. Planted numbers are this file's own,
// placed by the key's declared range; the population's total spread is twice its own (the step is the own spread).
import { describe, expect, it } from 'vitest';
import { tShrink } from '../../src/shared/estimation/student.ts';
import { pulled } from '../../src/race-hazard/estimators.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { onResult, rangeOf, secantOf, secantPoints } from '../shared/refine/secant.ts';
import { CTX, ref, SC_LAPS } from './estimator-support.ts';

const POP_REF = ref('track:population', SC_LAPS);
const [lo, hi] = rangeOf(SC_LAPS);
const width = hi - lo;
const TB = width / 20;
const NU = CTX.hyper.nu;

describe('race-hazard: a pulled value’s sensitivity to the population is a §8.1 secant', () => {
  const cases = [
    { name: 'a population value mid-range (central)', p: lo + width / 2, own: width / 8 },
    { name: "a population value near its range's lower edge (one-sided upward)", p: lo + width / 40, own: width / 8 },
  ];
  for (const c of cases) {
    it(`${c.name}: equals the secant of two pulls at its two points`, () => {
      const [from, to] = secantPoints(c.p, c.own, SC_LAPS);
      expect(c.name.includes('central') ? from < 0 && to > 0 : from === 0).toBe(true);
      const pull = (parent: number) => tShrink({ value: c.p + 3 * TB, se: TB / 2 }, { mean: parent, tauBetween: TB }, NU);
      const got = pulled(pull, pv(c.p, 2 * c.own, c.own), SC_LAPS, CTX, []).sensitivities[POP_REF] as number;
      const want = secantOf((by) => pull(c.p + by).value, c.p, c.own, SC_LAPS, onResult(SC_LAPS, pull(c.p).value));
      expect(Math.abs(got - want), `${got} against ${want}`).toBeLessThanOrEqual(1e-9 * Math.abs(want) + 1e-15);
    });
  }
});

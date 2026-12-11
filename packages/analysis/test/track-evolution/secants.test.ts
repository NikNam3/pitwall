// A session's evolution observation's sensitivity to the read T is math §8.1's secant (supervisor ruling Task O Q3 a;
// simulator switch Task X item 4): over T's ± own spread (one-sided at its declared range's edge), computed here from two
// `observe` runs with T read at its two points. The planted race is support.ts's; T's own spread this file's (its total
// twice its own: the step is the own spread).
import { describe, expect, it } from 'vitest';
import { createRng, type Estimator, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { TRACK_EVOLUTION_ESTIMATORS } from '../../src/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { rangeOf, secantOf, secantPoints } from '../shared/refine/secant.ts';
import { BASE, CTX, evoSession, EVOLUTION, ID, merged, pick, PLANTED, ref, valuesFor } from './support.ts';

const E = (): Estimator<unknown> => pick(TRACK_EVOLUTION_ESTIMATORS as readonly Estimator<unknown>[] | undefined, ID);
const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const T1 = PLANTED[0]!;
const TRACK = T1.track;
const BASE_REF = ref(TRACK, BASE);
const EVO_REF = ref(TRACK, EVOLUTION);

describe("track-evolution observe: the sensitivity to the read T is a §8.1 secant", () => {
  const e = E();
  const slice = evoSession({ ref: 'secant-0', kind: 'race', track: TRACK, tMs: T1.tMs, rng: createRng(20261212), evolution: -0.0003, gamma: T1.gamma });
  const stat = e.measure(slice, CTX);
  const [lo, hi] = rangeOf(BASE);
  const cases = [
    { name: 'T mid-range with a wide own spread (central)', t: T1.tMs, own: Math.min(T1.tMs - lo, hi - T1.tMs) / 2 },
    { name: "T near its range's upper edge (one-sided downward)", t: hi - (hi - lo) / 50, own: (hi - lo) / 10 },
  ];
  for (const c of cases) {
    it(`${c.name}: equals the secant of two observations at T's two points`, () => {
      const [from, to] = secantPoints(c.t, c.own, BASE);
      expect(c.name.includes('central') ? from < 0 && to > 0 : to === 0).toBe(true);
      const at = (by: number) => {
        const o = e.observe(stat, lookup(merged(valuesFor(), { [TRACK]: { [BASE]: pv(c.t + by, 2 * c.own, c.own) } })), CTX).values[EVO_REF];
        if (o?.kind !== 'normal') throw new Error('no evolution observation');
        return o;
      };
      const got = at(0).sensitivities[BASE_REF] as number;
      const want = secantOf((by) => at(by).value, c.t, c.own, BASE);
      expect(want, 'the observation moves with T').not.toBe(0);
      expect(Math.abs(got - want), `${got} against ${want}`).toBeLessThanOrEqual(1e-9 * Math.abs(want) + 1e-15);
    });
  }
});

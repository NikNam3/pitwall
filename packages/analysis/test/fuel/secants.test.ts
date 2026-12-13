// `fuel`'s pulled values carry math §8.1's secants as their sensitivities (R18; simulator switch IM): to the population
// value a profile is pulled toward and to every read value its own value rests on, each over the read's own spread,
// one-sided where a side leaves the read's declared range, shrunk where both do, through the one helper
// (`shared/refine/secant.ts`, C43). The population is fitted in the same estimate and the read secants hold it fixed,
// so the test watches the helper (`secant-spy.ts`) and computes each secant itself from the recorded function.
import { describe, expect, it, vi } from 'vitest';
import type { EntryKey, ProfileId } from '@pitwall/domain';
import type { DeepReadonly, Estimator, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { createRng, type Rng } from '../../../engine/src/util/rng.ts';
import { FUEL_ESTIMATORS } from '../../src/fuel/estimators.ts';
import { edgeReadOf, expectEdgeSecant, expectSecants, movedPastEdge, resetSecants } from '../shared/refine/secant-spy.ts';
import { baseValues, CTX, FACTOR_AI, factorValues, neutralisedValues, simulateBase, simulateFactor, simulateNeutralised } from './support.ts';

vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));

const byId = (id: string): Estimator<unknown> => {
  const e = FUEL_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in FUEL_ESTIMATORS`);
  return e;
};

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const estimateOf = (e: Estimator<unknown>, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues): ProfileValues => {
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  resetSecants();
  return e.estimate(s, lookup(values), lookup(values), CTX);
};

const CASES: readonly { id: string; key: EntryKey; pop: ProfileId; simulate: (rng: Rng) => Simulated; values: () => ProfileValues }[] = [
  { id: 'fuel.base', key: 'fuel.base', pop: 'track:population', simulate: simulateBase, values: baseValues },
  { id: 'fuel.sc-burn', key: 'fuel.sc', pop: 'track:population', simulate: simulateNeutralised('fuel.sc'), values: () => neutralisedValues('fuel.sc') },
  {
    id: 'fuel.burn-factor',
    key: 'fuel.burnFactor',
    pop: 'driver:defaults',
    simulate: simulateFactor,
    values: () => factorValues(Object.fromEntries(FACTOR_AI.map((d, i) => [d, 0.97 + 0.01 * i]))),
  },
];

describe('fuel: a pulled value’s sensitivities are §8.1 secants (R18; simulator switch IM)', () => {
  for (const c of CASES) {
    it(`${c.id}: to its population and to each read value, over the read's own spread within its range`, () => {
      const sim = c.simulate(createRng(5));
      const values = sim.values ?? c.values();
      const out = estimateOf(byId(c.id), sim.sessions, values);
      const profiles = Object.keys(out);
      expect(expectSecants(out, lookup(values), profiles, [c.key])).toBeGreaterThan(0);
      const refs = profiles.flatMap((p) => Object.keys(out[p]?.[c.key]?.sensitivities ?? {}));
      expect(refs, 'the population’s secant').toContain(`${c.pop}|${c.key}`);
      expect(refs.some((r) => r !== `${c.pop}|${c.key}`), 'a read value’s secant').toBe(true);
    }, 300_000);

    it(`${c.id}: a read whose own spread passes its range's edge gives the one-sided secant`, () => {
      const sim = c.simulate(createRng(5));
      const values = sim.values ?? c.values();
      // a read value (not one this estimate fits) with a finite edge within its own spread's reach
      const e = edgeReadOf(estimateOf(byId(c.id), sim.sessions, values), lookup(values), [c.key]);
      expect(e, 'a read value with a finite range').toBeDefined();
      if (e === undefined) return;
      expectEdgeSecant(estimateOf(byId(c.id), sim.sessions, movedPastEdge(values, e)), e);
    }, 300_000);
  }
});

// `pit-stop`'s pulled values carry math §8.1's secants as their sensitivities (R18; simulator switch IM): to the
// population value a driver role is pulled toward and to every read value its own value rests on (the stop mixture's),
// each over the read's own spread, one-sided where a side leaves the read's declared range, shrunk where both do,
// through the one helper (`shared/refine/secant.ts`, C43). The population is fitted in the same estimate and the read
// secants hold it fixed, so the test watches the helper (`secant-spy.ts`) and computes each secant from the recorded
// function.
import { describe, expect, it, vi } from 'vitest';
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { PIT_STOP_ESTIMATORS } from '../../src/index.ts';
import { edgeReadOf, expectEdgeSecant, expectSecants, movedPastEdge, resetSecants } from '../shared/refine/secant-spy.ts';
import { repairValues } from './mixture.ts';
import { CTX, RELEASE_GAP, RELEASE_GAP_MS, REPAIR, REPAIR_MS, simulate } from './support.ts';

vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));

const estimator = (id: string): Estimator<unknown> => {
  const e = (PIT_STOP_ESTIMATORS as readonly Estimator<unknown>[]).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  return e;
};

const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const estimateOver = (e: Estimator<unknown>, slices: readonly DeepReadonly<SessionSlice>[], values: Readonly<ProfileValues>): ProfileValues => {
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  const read = lookup(values);
  resetSecants();
  return e.estimate(s, read, read, CTX);
};

const CASES = [
  { id: REPAIR, key: REPAIR_MS },
  { id: RELEASE_GAP, key: RELEASE_GAP_MS },
] as const;

describe('pit-stop: a pulled value’s sensitivities are §8.1 secants (R18; simulator switch IM)', () => {
  for (const c of CASES) {
    it(`${c.id}: to its population and to each read value, over the read's own spread within its range`, () => {
      const values = repairValues();
      const out = estimateOver(estimator(c.id), simulate(createRng(5)).sessions, values);
      const profiles = Object.keys(out);
      expect(expectSecants(out, lookup(values), profiles, [c.key])).toBeGreaterThan(0);
      const refs = profiles.flatMap((p) => Object.keys(out[p]?.[c.key]?.sensitivities ?? {}));
      expect(refs.some((r) => r.endsWith(`-population|${c.key}`) || r.startsWith(`driver:defaults|`)), 'the population’s secant').toBe(true);
      expect(refs.some((r) => !r.endsWith(`|${c.key}`)), 'a read value’s secant').toBe(true);
    }, 300_000);

    it(`${c.id}: a read whose own spread passes its range's edge gives the one-sided secant`, () => {
      const values = repairValues();
      const sessions = simulate(createRng(5)).sessions;
      const e = edgeReadOf(estimateOver(estimator(c.id), sessions, values), lookup(values), [c.key]);
      expect(e, 'a read value with a finite range').toBeDefined();
      if (e === undefined) return;
      expectEdgeSecant(estimateOver(estimator(c.id), sessions, movedPastEdge(values, e)), e);
    }, 300_000);
  }
});

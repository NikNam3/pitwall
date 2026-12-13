// `driver-pace`'s pulled values carry math §8.1's secants as their sensitivities (R18; simulator switch IM), each over
// the read's own spread, one-sided where a side leaves the read's declared range, shrunk where both do, through the one
// helper (`shared/refine/secant.ts`, C43):
// - the offset: to its parent (an AI driver's rating default through β, `driver-pace.ratingGuess`: the step is β's own
//   spread; a person's driver defaults, fitted in the same estimate) and to each read value its sessions rest on;
// - the difficulty slope and the race mode: to their parent and to each read value their own value rests on.
// The secants hold the other fitted values fixed, so the test watches the helper (`secant-spy.ts`) and computes each
// secant itself from the recorded function.
import { describe, expect, it, vi } from 'vitest';
import type { EntryKey, ProfileId } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { DRIVER_PACE_ESTIMATORS } from '../../src/index.ts';
import { edgeReadOf, expectEdgeSecant, expectSecants, movedPastEdge, resetSecants } from '../shared/refine/secant-spy.ts';
import { AI_POPULATION, CTX, DRIVER_DEFAULTS, GLOBAL_SLOPE, ID, KEY, MODE, MODE_ID, RATING_GUESS, simulateDrivers, simulateRaceMode, simulateSlope, SLOPE, SLOPE_ID } from './support.ts';

vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));

const byId = (id: string): Estimator<unknown> => {
  const e = (DRIVER_PACE_ESTIMATORS as readonly Estimator<unknown>[]).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in DRIVER_PACE_ESTIMATORS`);
  return e;
};

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const estimateOf = (id: string, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues): ProfileValues => {
  const e = byId(id);
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  resetSecants();
  return e.estimate(s, lookup(values), lookup(values), CTX);
};

/** Each case with the sensitivities its secants must include (the sites its data reaches). */
const CASES: readonly { id: string; key: EntryKey; simulate: (rng: Rng) => Simulated; reaches: readonly { what: string; ref: (r: string, profile: ProfileId) => boolean }[] }[] = [
  {
    id: ID,
    key: KEY,
    simulate: simulateDrivers,
    reaches: [
      { what: "an AI driver's rating parent through β", ref: (r) => r === `${AI_POPULATION}|${RATING_GUESS}` },
      { what: "a person's pull toward driver defaults", ref: (r) => r === `${DRIVER_DEFAULTS}|${KEY}` },
      { what: 'a read value', ref: (r) => !r.endsWith(`|${KEY}`) && !r.endsWith(`|${RATING_GUESS}`) },
    ],
  },
  { id: SLOPE_ID, key: SLOPE, simulate: simulateSlope, reaches: [{ what: 'the global difficulty slope as parent', ref: (r) => r === `${AI_POPULATION}|${GLOBAL_SLOPE}` }] },
  {
    id: MODE_ID,
    key: MODE,
    simulate: simulateRaceMode,
    reaches: [
      { what: 'the population as parent', ref: (r) => r.endsWith(`|${MODE}`) },
      { what: 'a read value', ref: (r) => !r.endsWith(`|${MODE}`) },
    ],
  },
];

describe('driver-pace: a pulled value’s sensitivities are §8.1 secants (R18; simulator switch IM)', () => {
  for (const c of CASES) {
    it(`${c.id}: to its parent and to each read value, over the read's own spread within its range`, () => {
      const sim = c.simulate(createRng(3));
      const values = sim.values as ProfileValues;
      const out = estimateOf(c.id, sim.sessions, values);
      const named = Object.entries(out).flatMap(([p, byKey]) => Object.keys(byKey[c.key]?.sensitivities ?? {}).map((r) => [r, p] as const));
      for (const reach of c.reaches) expect(named.some(([r, p]) => reach.ref(r, p)), reach.what).toBe(true);
      expect(expectSecants(out, lookup(values), Object.keys(out), [c.key])).toBeGreaterThan(0);
    }, 300_000);

    it(`${c.id}: a read whose own spread passes its range's edge gives the one-sided secant`, () => {
      const sim = c.simulate(createRng(3));
      const values = sim.values as ProfileValues;
      const e = edgeReadOf(estimateOf(c.id, sim.sessions, values), lookup(values), [c.key]);
      expect(e, 'a read value with a finite range').toBeDefined();
      if (e === undefined) return;
      expectEdgeSecant(estimateOf(c.id, sim.sessions, movedPastEdge(values, e)), e);
    }, 300_000);
  }
});

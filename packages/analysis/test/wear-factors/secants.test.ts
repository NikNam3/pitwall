// `wear-factors`' pulled values carry math §8.1's secants as their sensitivities (R18; simulator switch IM): to the
// parent a profile is pulled toward (the population's value, fitted in the same estimate, or a value it reads), to every
// read value its own value rests on and to each read level τ (D8), each over the read's own spread, one-sided where a
// side leaves the read's declared range, shrunk where both do, through the one helper (`shared/refine/secant.ts`, C43).
// The secants hold the other fitted values fixed, so the test watches the helper (`secant-spy.ts`) and computes each
// secant itself from the recorded function.
import { describe, expect, it, vi } from 'vitest';
import type { EntryKey, ProfileId, ProfileValue } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type SessionSlice } from '@pitwall/engine/readers';
import { WEAR_FACTORS_ESTIMATORS } from '../../src/wear-factors/index.ts';
import { learned } from '../shared/refine/support.ts';
import { edgeReadOf, expectEdgeSecant, expectSecants, type Fitted, movedPastEdge, resetSecants } from '../shared/refine/secant-spy.ts';
import { aiCars, CTX, DRIVER_TAU, FIELD_TAU, IDS, K, merged, NOISE, plant, populationValues, readOf, type PlantCar } from './support.ts';

vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));

const est = (id: string): Estimator<unknown> => {
  const e = WEAR_FACTORS_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`wear-factors defines no estimator ${id}`);
  return e;
};

const estimateOver = (e: Estimator<unknown>, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues): ProfileValues => {
  const s = slices.map((x) => e.measure(x, CTX)).reduce((a, x) => e.combine(a, x), e.empty);
  const read = readOf(values);
  resetSecants();
  return e.estimate(s, read, read, CTX);
};

const TRACKS = [3, 5] as const;
const PERSON = 'driver:person:p1';
const CARS: PlantCar[] = [...aiCars(8, () => 16), { slot: 8, role: 'human', driver: PERSON, compound: 16 }];

/** A read value with an own spread of its own (so its secant's step is that spread). */
const read = (value: number, own: number): ProfileValue => learned(value, 2 * own, { own });

/**
 * The world both estimators read: the populations, the tyre's factor, each track's corrections and their τs (D8, read
 * with an own spread), the field's lap noise, each driver's factor and lap-noise factor.
 */
const VALUES: ProfileValues = merged(
  populationValues(),
  { 'tyre:16': { [K.tyre]: read(0.64, 0.01) } },
  Object.fromEntries(
    TRACKS.map((t) => [
      `track:${t}`,
      {
        [K.overall]: read(1.02, 0.02),
        [K.compound(16)]: read(1.05, 0.02),
        [K.compoundTauRound(16)]: read(FIELD_TAU.round, FIELD_TAU.round / 5),
        [K.compoundTauSession(16)]: read(FIELD_TAU.session, FIELD_TAU.session / 5),
        [K.fieldLapNoise]: read(NOISE.ai, 0.002),
      } as Record<EntryKey, ProfileValue>,
    ]),
  ),
  Object.fromEntries(CARS.map((c, i) => [c.driver, { [K.driver]: read(c.role === 'human' ? 1.2 : 0.98 + 0.005 * i, 0.01), [K.driverLapNoise]: read(1, 0.05) }])),
);

/** Six rounds on each track, the field's and each role's levels moving. */
const sessions = (): DeepReadonly<SessionSlice>[] =>
  plant(createRng(13), {
    prefix: 'secants',
    tracks: TRACKS,
    rounds: 6,
    cars: CARS,
    laps: 6,
    lapSd: 0.03,
    factor: () => 0.64,
    correction: (t) => (t === 3 ? 1.04 : 1.07),
    driver: (d) => (d === PERSON ? 1.25 : 1),
    fieldTau: FIELD_TAU,
    driverTau: DRIVER_TAU,
  }).sessions;

/** The population profiles (the parents a profile is pulled toward). */
const POPULATIONS = new Set(Object.keys(populationValues()));

/**
 * A driver's own value reads the other drivers' factors (the field reference, R44/R46) at their read values: only the
 * parent it is pulled toward (a population, fitted in the same estimate) is taken at the estimate's fitted value.
 */
const parentFitted: Fitted = (ref) => POPULATIONS.has(ref.slice(0, ref.indexOf('|')));

/**
 * Each case with a sensitivity its secants must include (the site its data reaches): a read τ (D8), the person's pull
 * toward driver defaults; and which reads it takes at the estimate's fitted value (default: every one it wrote).
 */
const CASES: readonly { id: string; key: EntryKey; profiles: readonly ProfileId[]; reaches: { profile: ProfileId; ref: (r: string) => boolean; what: string }; fitted?: Fitted }[] = [
  { id: IDS.compound(16), key: K.compound(16), profiles: TRACKS.map((t) => `track:${t}`), reaches: { profile: 'track:3', ref: (r) => r.endsWith('.tauRound') || r.endsWith('.tauSession'), what: 'a read τ (D8)' } },
  { id: IDS.driver, key: K.driver, profiles: CARS.map((c) => c.driver), reaches: { profile: PERSON, ref: (r) => r === `driver:defaults|${K.driver}`, what: "the person's pull toward driver defaults" }, fitted: parentFitted },
];

describe('wear-factors: a pulled value’s sensitivities are §8.1 secants (R18; simulator switch IM)', () => {
  for (const c of CASES) {
    it(`${c.id}: to its parent, each read value and each read τ, over the read's own spread within its range`, () => {
      const out = estimateOver(est(c.id), sessions(), VALUES);
      expect(Object.keys(out[c.reaches.profile]?.[c.key]?.sensitivities ?? {}).some(c.reaches.ref), c.reaches.what).toBe(true);
      expect(expectSecants(out, readOf(VALUES), c.profiles, [c.key], c.fitted)).toBeGreaterThan(0);
    }, 300_000);

    it(`${c.id}: a read whose own spread passes its range's edge gives the one-sided secant`, () => {
      const slices = sessions();
      const e = edgeReadOf(estimateOver(est(c.id), slices, VALUES), readOf(VALUES), [c.key]);
      expect(e, 'a read value with a finite range').toBeDefined();
      if (e === undefined) return;
      expectEdgeSecant(estimateOver(est(c.id), slices, movedPastEdge(VALUES, e)), e);
    }, 300_000);
  }
});

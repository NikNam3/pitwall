// `wear-terms`' sensitivities are math §8.1's secants (R18; simulator switch IM2), each over the read's own spread,
// one-sided where a side leaves the read's declared range, shrunk where both do, through the one helper
// (`shared/refine/secant.ts`, C43):
// - a compound's pulled SC or VSC factor to the tyre population's (fitted in the same estimate) and to every read value
//   its own value rests on (the wear factors of its green prediction, the lap noise, the other neutralisation's
//   factor), the population held fixed; watched at the helper (`secant-spy.ts`) and computed here from the recorded
//   function (before: central steps, never held to the read's range);
// - a session's observation of a compound's factor to each read value (before: the fit's derivative by the implicit
//   function), computed here from two observations at the read's points.
import { describe, expect, it, vi } from 'vitest';
import type { EntryKey, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type Observation, type ProfileValues, type SessionSlice } from '@pitwall/engine/readers';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { WEAR_TERMS_ESTIMATORS } from '../../src/wear-terms/estimators.ts';
import { edgeReadOf, expectEdgeSecant, expectSecants, movedPastEdge, oneSided, pastEdge, readOf, resetSecants, secantAt, type Read } from '../shared/refine/secant-spy.ts';
import { onResult, secantPoints } from '../shared/refine/secant.ts';
import { CTX, declaredValues, FIELD, IDS, lookup, observed, pick, raceSlice, ref, SC, SIM_TYRES, simulateNeutralised, VSC, withFactors, type Factors, type Period } from './support.ts';

vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));

const TYRE_POPULATION: ProfileId = 'tyre:population';
/** The read wear factors the hand-built races plant (and their values hold). */
const FACTORS: Factors = { tyre: { 17: 0.6, 18: 0.7 }, corr: { 17: 1.05, 18: 0.95 }, driver: { 0: 1.02, 1: 0.98, 2: 1, 3: 1.04, 4: 0.96, 5: 1 } };

const ROWS = [
  { id: IDS.sc, key: SC, kind: 'SC' as const },
  { id: IDS.vsc, key: VSC, kind: 'VSC' as const },
] as const;

/** `e`'s estimate of `slices` reading `values` (its prior and its reads), the helper's calls recorded from its start. */
const estimateOver = (e: Estimator<unknown>, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues): ProfileValues => {
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  const read = lookup(values);
  resetSecants();
  return e.estimate(s, read, read, CTX);
};

describe('wear-terms: a pulled factor’s sensitivities are §8.1 secants (R18; simulator switch IM2)', () => {
  for (const row of ROWS) {
    const E = () => pick(WEAR_TERMS_ESTIMATORS, row.id);

    it(`${row.key}: to the tyre population’s factor and to each read value, over the read's own spread within its range`, () => {
      const sim = simulateNeutralised(row.key, row.kind)(createRng(31));
      const values = sim.values as ProfileValues;
      const out = estimateOver(E(), sim.sessions, values);
      const refs = SIM_TYRES.flatMap((t) => Object.keys(out[t]?.[row.key]?.sensitivities ?? {}));
      expect(refs, 'the population’s secant').toContain(`${TYRE_POPULATION}|${row.key}`);
      expect(refs.some((r) => !r.startsWith(`${TYRE_POPULATION}|`)), 'a read value’s secant').toBe(true);
      expect(expectSecants(out, lookup(values), SIM_TYRES, [row.key])).toBeGreaterThan(0);
    }, 300_000);

    it(`${row.key}: a read whose own spread passes its range's edge gives the one-sided secant`, () => {
      const sim = simulateNeutralised(row.key, row.kind)(createRng(32));
      const values = sim.values as ProfileValues;
      const e = edgeReadOf(estimateOver(E(), sim.sessions, values), lookup(values), [row.key]);
      expect(e, 'a read value with a finite range').toBeDefined();
      if (e === undefined) return;
      expectEdgeSecant(estimateOver(E(), sim.sessions, movedPastEdge(values, e)), e);
    }, 300_000);

    it(`${row.key}: a population factor whose own spread passes its range's lower edge gives the one-sided secant`, () => {
      // every car's ${row.kind} laps wear 0.03 × the green prediction, the population's prior 0.1 ± 0.3: its factor near the range's bottom (0)
      const planted = withFactors(declaredValues(), FACTORS);
      const values: ProfileValues = { ...planted, [TYRE_POPULATION]: { ...planted[TYRE_POPULATION], [row.key]: pv(0.1, 0.3) } };
      const slices = [0, 1].map((r) => raceSlice({ uid: `low-${r}`, laps: 15, cars: FIELD.map((c) => ({ ...c, ratio: () => 0.03 })), periods: [{ kind: row.kind, fromLap: 6, laps: 3 }], factors: FACTORS }));
      const out = estimateOver(E(), slices, values);
      const population = readOf(`${TYRE_POPULATION}|${row.key}` as ValueRef, out, lookup(values));
      expect(population, 'the population’s value').toBeDefined();
      expect(oneSided(population as Read), 'the population’s points one-sided').toBe(true);
      expect(expectSecants(out, lookup(values), SIM_TYRES, [row.key])).toBeGreaterThan(0);
    }, 300_000);
  }
});

describe('wear-terms: a session’s observation of a factor to a read value is a §8.1 secant (R18; simulator switch IM2)', () => {
  const TYRE_KEY: EntryKey = 'wear-factors.tyre';
  const TYRE: ProfileId = 'tyre:18';
  const TYRE_REF: ValueRef = ref(TYRE, TYRE_KEY);
  const f = FACTORS;

  for (const row of ROWS) {
    const E = () => pick(WEAR_TERMS_ESTIMATORS, row.id);
    const whole: Period = { kind: row.kind, fromLap: 6, laps: 3 };
    const slice = raceSlice({ uid: `o-${row.kind}`, laps: 15, cars: FIELD.map((c) => ({ ...c, ratio: () => 0.4 })), periods: [whole], factors: f });
    const base = withFactors(declaredValues(), f);

    /** The observation of compound 18's factor at the read tyre factor `x` (own spread `own`). */
    const valueAt = (x: number, own: number): Extract<Observation, { kind: 'normal' }> => {
      const v: ProfileValue = pv(x, Math.max(own, 0.01), own);
      const values: ProfileValues = { ...base, [TYRE]: { ...base[TYRE], [TYRE_KEY]: v } };
      const o = observed(E(), [slice], TYRE, row.key, values);
      if (o === undefined || o.kind !== 'normal') throw new Error('no normal observation');
      return o;
    };

    const cases: readonly { name: string; read: Read | undefined }[] = [
      { name: 'inside its range (central)', read: { key: TYRE_KEY, x: 0.7, own: 0.08 } },
      { name: "its own spread past its range's edge (one-sided)", read: pastEdge({ key: TYRE_KEY, x: 0.15, own: 0.02 }) },
    ];
    for (const c of cases) {
      it(`${row.key}: a tyre factor ${c.name}: the secant of two observations at its points`, () => {
        expect(c.read, 'the tyre factor’s range has a finite edge').toBeDefined();
        const r = c.read as Read;
        if (c.name.includes('one-sided')) expect(secantPoints(r.x, r.own, r.key)).toContain(0);
        const got = valueAt(r.x, r.own).sensitivities[TYRE_REF];
        const want = secantAt((by) => valueAt(r.x + by, r.own).value, r, onResult(row.key, valueAt(r.x, r.own).value));
        expect(got, 'a sensitivity to the tyre factor').toBeDefined();
        expect(Math.abs((got as number) * (want.points[1] - want.points[0]) - want.rise), `${got} against the secant ${want.secant}`).toBeLessThanOrEqual(1e-9 * want.scale);
      });
    }
  }
});

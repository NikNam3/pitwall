// R84 (run5 revision §2.3, §2.5; review 3 N5): `tyre-pace`'s lap noise as a field entry and a driver entry against it.
// `tyre-pace.field-lap-noise` → `tyre-pace.fieldLapNoiseMs` (track each): the retired `lap-noise`'s per-role statistic
// (the residual scale of the within-race fit around each lap's state prediction), pooled over the race's AI roles as
// the lap-count-weighted mean of the roles' log scatters; `tyre-pace.driver-lap-noise` →
// `tyre-pace.driverLapNoiseFactor` (driver each): the role's scatter ÷ the field's session value. Every reader of a
// driver's lap noise reads `driverLapNoiseMs` (field × factor). The estimators' checkEstimator runs and the ported
// per-role tests are in `estimators.test.ts`.
import { describe, expect, it } from 'vitest';
import type { ProfileId, ValueRef } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { TYRE_PACE_ESTIMATORS } from '../../src/index.ts';
import { driverLapNoiseMs } from '../../src/tyre-pace/lap-noise.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { onResult, secantOf } from '../shared/refine/secant.ts';
import { describeNoiseFamily } from './noise-family.ts';
import { AI_DRIVERS, aiSeats, CTX, DRIVER_LAP_NOISE, FIELD_LAP_NOISE, IDS, merged, noiseRace, plantedFieldNoise, plantedNoise, ref, SCALE_TRACK, valuesFor, type Seat } from './support.ts';

type AnyEstimator = Estimator<unknown>;

describeNoiseFamily({
  unit: 'tyre-pace',
  retired: { key: 'tyre-pace.lapNoiseMs', estimator: 'tyre-pace.lap-noise' },
  field: { key: FIELD_LAP_NOISE, estimator: IDS.fieldLapNoise, unit: 'ms', range: [0, 1000], declared: { value: 500, spread: 250 } },
  driver: { key: DRIVER_LAP_NOISE, estimator: IDS.driverLapNoise, zeroPoint: 'ai-lap-noise-1' },
  teaches: ['race'],
  estimators: () => TYRE_PACE_ESTIMATORS as readonly AnyEstimator[],
  noiseOf: driverLapNoiseMs,
});

const E = (id: string): AnyEstimator => {
  const e = (TYRE_PACE_ESTIMATORS as readonly AnyEstimator[]).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  return e;
};

const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const observed = (e: AnyEstimator, slice: DeepReadonly<SessionSlice>, values: Readonly<ProfileValues> = valuesFor(e.id)): Record<ValueRef, Observation> =>
  e.observe(e.measure(slice, CTX), lookup(values), CTX).values;

const normalOf = (o: Observation | undefined, what: string): Extract<Observation, { kind: 'normal' }> => {
  if (o?.kind !== 'normal') throw new Error(`${what}: no normal observation`);
  return o;
};

/** The field's lap noise as read by driver-lap-noise in `valuesFor` (the planted field). */
const FIELD_READ = plantedFieldNoise();

describe("field-lap-noise: the retired per-role statistic, pooled over the race's AI roles in logs (R84; review 3 N5)", () => {
  const race = noiseRace({ ref: 'field', rng: createRng(201) });

  it("the field's observation is the lap-count-weighted mean of the AI roles' log scatters (every car runs the same clean laps here: their geometric mean)", () => {
    const field = normalOf(observed(E(IDS.fieldLapNoise), race)[ref(SCALE_TRACK, FIELD_LAP_NOISE)], 'field');
    const drivers = observed(E(IDS.driverLapNoise), race);
    // each role's scatter as the retired statistic measured it: its factor × the field it was measured against
    const scatters = AI_DRIVERS.flatMap((d) => {
      const o = drivers[ref(d, DRIVER_LAP_NOISE)];
      return o?.kind === 'normal' ? [o.value * FIELD_READ] : [];
    });
    expect(scatters.length).toBeGreaterThanOrEqual(AI_DRIVERS.length - 1);
    const geometric = Math.exp(scatters.reduce((s, x) => s + Math.log(x), 0) / scatters.length);
    expect(field.value / geometric).toBeCloseTo(1, 6);
  });

  it("the field's observation lies near the planted cars' geometric mean", () => {
    const field = normalOf(observed(E(IDS.fieldLapNoise), race)[ref(SCALE_TRACK, FIELD_LAP_NOISE)], 'field');
    expect(Math.abs(Math.log(field.value / plantedFieldNoise()))).toBeLessThan(0.25);
  });

  it("a person's laps never enter the field (AI roles only): the person's laps 2 s scattered leave the field's observation", () => {
    const seats: Seat[] = [...aiSeats(9), { human: 'driver:person:p1', car: 'car:4' }];
    const values = merged(valuesFor(IDS.fieldLapNoise), { 'driver:person:p1': { [DRIVER_LAP_NOISE]: pv(1, 0.1) } });
    const a = normalOf(observed(E(IDS.fieldLapNoise), noiseRace({ ref: 'p', rng: createRng(203), seats }), values)[ref(SCALE_TRACK, FIELD_LAP_NOISE)], 'a');
    const b = normalOf(
      observed(E(IDS.fieldLapNoise), noiseRace({ ref: 'p', rng: createRng(203), seats, noiseOf: (car) => (car === 9 ? 2000 : plantedNoise(car)) }), values)[ref(SCALE_TRACK, FIELD_LAP_NOISE)],
      'b',
    );
    expect(b.value).toBeCloseTo(a.value, 9);
  });

  it('a track without races is its parent: the track population (R61, R63)', () => {
    const e = E(IDS.fieldLapNoise);
    const values = valuesFor(IDS.fieldLapNoise);
    // a race on another track whose every lap is invalid: it names the track and teaches nothing
    const empty = noiseRace({ ref: 'none', rng: createRng(205), invalid: () => true });
    const other = { ...empty, association: { ...empty.association, track: 'track:77' } } as DeepReadonly<SessionSlice>;
    const out = e.estimate(e.combine(e.measure(race, CTX), e.measure(other, CTX)), lookup(values), lookup(values), CTX);
    const pop = out['track:population']?.[FIELD_LAP_NOISE] ?? values['track:population']?.[FIELD_LAP_NOISE];
    const v = out['track:77']?.[FIELD_LAP_NOISE];
    expect(v?.value.known && pop?.value.known ? v.value.value - pop.value.value : Number.NaN).toBeCloseTo(0, 9);
  });
});

describe("driver-lap-noise: a role's scatter against the field's session value (R84, R88)", () => {
  const race = noiseRace({ ref: 'drv', rng: createRng(211) });

  it("each AI role's observation is its scatter ÷ the field read: doubling the read field halves every factor observation", () => {
    const e = E(IDS.driverLapNoise);
    const base = valuesFor(IDS.driverLapNoise);
    const doubled = merged(base, { [SCALE_TRACK]: { [FIELD_LAP_NOISE]: pv(2 * FIELD_READ, 5) } });
    const a = observed(e, race, base);
    const b = observed(e, race, doubled);
    let n = 0;
    for (const d of AI_DRIVERS) {
      const x = a[ref(d, DRIVER_LAP_NOISE)];
      const y = b[ref(d, DRIVER_LAP_NOISE)];
      if (x?.kind !== 'normal' || y?.kind !== 'normal') continue;
      n += 1;
      expect(y.value / x.value, d).toBeCloseTo(0.5, 9);
    }
    expect(n).toBeGreaterThanOrEqual(AI_DRIVERS.length - 1);
  });

  it("each observation reports its sensitivity to the field it read (R44): factor = k / field, its §8.1 secant on the log (R96)", () => {
    const obs = observed(E(IDS.driverLapNoise), race);
    const d = AI_DRIVERS[4] as ProfileId;
    const o = normalOf(obs[ref(d, DRIVER_LAP_NOISE)], d);
    const field = valuesFor(IDS.driverLapNoise)[SCALE_TRACK]?.[FIELD_LAP_NOISE];
    if (field === undefined) throw new Error('no field read');
    // the factor at the field's shifted value is o.value · field / (field + by), exactly
    const want = secantOf((by) => (o.value * FIELD_READ) / (FIELD_READ + by), FIELD_READ, field.own, FIELD_LAP_NOISE, onResult(DRIVER_LAP_NOISE, o.value));
    expect(o.sensitivities[ref(SCALE_TRACK, FIELD_LAP_NOISE)]).toBeCloseTo(want, 9);
  });

  it("planted factors come back in order: the 420 ms car's factor > 3 × the 60 ms car's", () => {
    const e = E(IDS.driverLapNoise);
    const rng = createRng(213);
    const slices = Array.from({ length: 4 }, (_, i) => noiseRace({ ref: `o${i}`, rng }));
    const values = valuesFor(IDS.driverLapNoise);
    const s = slices.reduce((acc, x) => e.combine(acc, e.measure(x, CTX)), e.empty);
    const out = e.estimate(s, lookup(values), lookup(values), CTX);
    const f = (d: ProfileId): number => {
      const v = out[d]?.[DRIVER_LAP_NOISE];
      if (v === undefined || !v.value.known) throw new Error(`${d}: no factor`);
      return v.value.value;
    };
    expect(f(AI_DRIVERS[9] as ProfileId)).toBeGreaterThan(3 * f(AI_DRIVERS[0] as ProfileId));
  });
});

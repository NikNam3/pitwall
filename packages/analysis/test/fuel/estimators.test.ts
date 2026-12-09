// `fuel`'s estimators (race model Plan 2 E14; math §2.3, §3.2; design §8; entry keys §2, §3; R31, R44, R46, R49, R57,
// R60–R62, R68; C8, C29, C43, C62a, C86): `fuel.base` (the field's burn on green laps, normal in logs, its τs through
// `perSessionPooled`), `fuel.sc-burn` and `fuel.vsc-burn` (the burn on neutralised laps, per session + `perSessionPooled`),
// `fuel.burn-factor` (the driver against the leave-one-out field, pooled in logs). Every one through `checkEstimator`
// (its `observe` properties included), then the row's own tests.
//
// The chain (E14 Q1 A, supervisor ruling 2026-11-24, by the user's Q4 A precedent): four scatters first, each reading
// nothing (`fuel.base-noise`, `fuel.sc-noise`, `fuel.vsc-noise`, `fuel.burn-factor-noise`: a lap's log burn around its
// own session's centre for that estimator's laps; a session with one such lap gives no observation of it); base, sc-burn,
// vsc-burn and burn-factor each read their scatter: a session's observation has variance σ² / n (n laps), any robust
// cutoff from σ; never the session's own spread, never insufficientData for want of a second lap.
import { describe, expect, it } from 'vitest';
import { type EntryKey, type ParentRef, type ProfileKind, type ProfileValue, type ValueRef } from '@pitwall/domain';
import { chainOrder, defineEstimator, type DeepReadonly, type Estimator, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { brokenProperty, checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { createRng } from '../../../engine/src/util/rng.ts';
import { FUEL_ESTIMATORS } from '../../src/fuel/estimators.ts';
import { ALL_ENTRIES, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import {
  baseValues,
  CTX,
  driverNoiseDrawValues,
  driverNoiseValues,
  fieldBurnNoiseDrawValues,
  NOISE_KEY,
  simulateDriverBurnNoise,
  simulateFieldBurnNoise,
  simulateTrackNoise,
  trackNoiseDrawValues,
  trackNoiseValues,
  FACTOR_AI,
  FACTOR_PERSONS,
  factorDefaultValues,
  factorValues,
  fuelSlice,
  learnedPv,
  measuredGen,
  mergeValues,
  neutralisedValues,
  noDataOf,
  num,
  ref,
  simulateBase,
  simulateFactor,
  simulateNeutralised,
  type FuelCar,
  type FuelSession,
  type MixedLap,
} from './support.ts';

const SLOW = 300_000;

/** The four scatter estimators that read nothing (E14 Q1 A; R84: the burn factor's field scatter), first in the chain. */
const NOISE_IDS = ['fuel.base-noise', 'fuel.sc-noise', 'fuel.vsc-noise', 'fuel.field-burn-noise'] as const;
/** R84: a driver's burn-noise factor against the field, reading the field's session value. */
const DRIVER_BURN_NOISE = 'fuel.driver-burn-noise';

const byId = (id: string): Estimator<unknown> => {
  const e = FUEL_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in FUEL_ESTIMATORS`);
  return e;
};

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** The estimate over `slices` (measured, combined in order) reading `values` as prior and read values. */
const estimateOf = (e: Estimator<unknown>, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues): ProfileValues => {
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(values), lookup(values), CTX);
};

/** Session `slice`'s observation of `r` (undefined: none). */
const observationOf = (e: Estimator<unknown>, slice: DeepReadonly<SessionSlice>, values: ProfileValues, r: ValueRef): Observation | undefined => {
  const out = e.observe(e.measure(slice, CTX), lookup(values), CTX).values;
  return Object.hasOwn(out, r) ? out[r] : undefined;
};

/** A value's number and spreads (what learning moves; provenance and sensitivities left out). */
const core = (v: DeepReadonly<ProfileValue> | undefined) => (v === undefined ? undefined : { value: v.value, total: v.total, own: v.own });

/** Two values with the same number and spreads (to `tol` relative); both must exist. */
const same = (a: DeepReadonly<ProfileValue> | undefined, b: DeepReadonly<ProfileValue> | undefined, tol: number): boolean => a !== undefined && b !== undefined && closeTo(core(a), core(b), tol);

const normalValue = (o: Observation | undefined): number => {
  if (o === undefined || o.kind !== 'normal') throw new Error(`not a normal observation: ${JSON.stringify(o)}`);
  return o.value;
};

/** Car `i` of six AI drivers 1–6 at their learned factors (support's AI_FACTORS), with a small symmetric lap noise. */
const AI_SIX = (): FuelCar[] =>
  Array.from({ length: 6 }, (_, i) => ({ driver: `driver:ai:${i + 1}`, role: 'ai' as const, factor: 0.97 + 0.012 * i, noise: (n: number) => ((n + i) % 2 === 0 ? 1.002 : 1 / 1.002) }));

const session = (o: Partial<FuelSession> & Pick<FuelSession, 'uid'>): FuelSession => ({ kind: 'race', track: 'track:3', cars: AI_SIX(), laps: 8, base: 1.8, ...o });

// ---------------------------------------------------------------------------------------------------------------------

describe('the declarations (C62a; entry keys §3)', () => {
  const KEYS: Record<string, EntryKey> = {
    'fuel.base': 'fuel.base',
    'fuel.sc-burn': 'fuel.sc',
    'fuel.vsc-burn': 'fuel.vsc',
    'fuel.burn-factor': 'fuel.burnFactor',
    'fuel.base-noise': 'fuel.base.noise',
    'fuel.sc-noise': 'fuel.sc.noise',
    'fuel.vsc-noise': 'fuel.vsc.noise',
    'fuel.field-burn-noise': 'fuel.fieldBurnNoise',
    'fuel.driver-burn-noise': 'fuel.driverBurnNoiseFactor',
  };

  it('nine estimators, one entry each (no block): base, sc-burn, vsc-burn, burn-factor, their three track scatters and the burn factor\'s field scatter and driver factor (Q1 A; R84)', () => {
    expect(FUEL_ESTIMATORS.map((e) => e.id).sort()).toEqual(Object.keys(KEYS).sort());
    for (const e of FUEL_ESTIMATORS) {
      expect(e.unit).toBe('fuel');
      expect(e.entries).toEqual([KEYS[e.id]]);
      expect(e.blockBecause).toBeUndefined();
      expect(e.version).toBeGreaterThanOrEqual(1);
      expect(e.isolatedBy.trim()).not.toBe('');
      expect(() => defineEstimator('fuel', e)).not.toThrow();
    }
  });

  it('burn-factor reads the new noise pair: its version is bumped (D16)', () => {
    expect(byId('fuel.burn-factor').version).toBeGreaterThanOrEqual(2);
  });

  it('each entry names its estimator in the catalogue', () => {
    expect(FUEL_ESTIMATORS).toHaveLength(9);
    for (const e of FUEL_ESTIMATORS) expect(ALL_ENTRIES.find((d) => d.key === KEYS[e.id])?.estimator).toBe(e.id);
  });

  it("reads (Q1 A; R84): the four scatters nothing, first in the chain; the driver burn factor the field burn (its session value); base its scatter; sc-burn and vsc-burn the base and their own scatter; burn-factor the base and the noise pair", () => {
    for (const id of NOISE_IDS) expect(byId(id).reads, id).toEqual([]);
    expect([...byId(DRIVER_BURN_NOISE).reads]).toEqual(['fuel.field-burn-noise']);
    expect([...(byId(DRIVER_BURN_NOISE).levelReads ?? [])]).toEqual(['fuel.field-burn-noise']);
    expect(byId('fuel.base').reads).toEqual(['fuel.base-noise']);
    expect([...byId('fuel.sc-burn').reads].sort()).toEqual(['fuel.base', 'fuel.sc-noise']);
    expect([...byId('fuel.vsc-burn').reads].sort()).toEqual(['fuel.base', 'fuel.vsc-noise']);
    expect([...byId('fuel.burn-factor').reads].sort()).toEqual(['fuel.base', DRIVER_BURN_NOISE, 'fuel.field-burn-noise'].sort());
    const order = chainOrder(FUEL_ESTIMATORS).map((e) => e.id);
    expect([...order.slice(0, 4)].sort()).toEqual([...NOISE_IDS].sort());
    expect(order.indexOf(DRIVER_BURN_NOISE)).toBeLessThan(order.indexOf('fuel.burn-factor'));
    expect(order.indexOf('fuel.base')).toBeLessThan(order.indexOf('fuel.burn-factor'));
  });

  it('the scatters: parents exactly as entry keys §3 (a track toward the track population; the burn noise pair: lap-noise.test.ts, R84)', () => {
    for (const [id, key] of [
      ['fuel.base-noise', 'fuel.base.noise'],
      ['fuel.sc-noise', 'fuel.sc.noise'],
      ['fuel.vsc-noise', 'fuel.vsc.noise'],
    ] as const) {
      expect(byId(id).parents, id).toEqual({ [key]: { track: { profile: 'track:population', key }, trackPopulation: null } });
    }
  });

  it("base, sc-burn and vsc-burn subtract the driver's learned burn factor (R44: every learned value the burn holds)", () => {
    for (const id of ['fuel.base', 'fuel.sc-burn', 'fuel.vsc-burn']) expect(byId(id).subtracts ?? []).toContain('fuel.burnFactor');
  });

  it("a mixed lap is net of the other neutralisation's learned factor (user Q11 A, R44): sc-burn subtracts fuel.vsc, vsc-burn fuel.sc; neither reads the other (no cycle)", () => {
    expect(byId('fuel.sc-burn').subtracts ?? []).toContain('fuel.vsc');
    expect(byId('fuel.vsc-burn').subtracts ?? []).toContain('fuel.sc');
    expect(byId('fuel.sc-burn').reads).not.toContain('fuel.vsc-burn');
    expect(byId('fuel.vsc-burn').reads).not.toContain('fuel.sc-burn');
  });

  it('parents exactly as entry keys §3: a track toward the track population, an AI driver toward the AI population, a person toward driver defaults; populations are roots', () => {
    const track = (key: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ track: { profile: 'track:population', key }, trackPopulation: null });
    expect(byId('fuel.base').parents).toEqual({ 'fuel.base': track('fuel.base') });
    expect(byId('fuel.sc-burn').parents).toEqual({ 'fuel.sc': track('fuel.sc') });
    expect(byId('fuel.vsc-burn').parents).toEqual({ 'fuel.vsc': track('fuel.vsc') });
    expect(byId('fuel.burn-factor').parents).toEqual({
      'fuel.burnFactor': {
        aiDriver: { profile: 'driver:ai-population', key: 'fuel.burnFactor' },
        person: { profile: 'driver:defaults', key: 'fuel.burnFactor' },
        aiPopulation: null,
        driverDefaults: null,
      },
    });
  });

  it('every burn entry is per race-length setting (R68), so base, sc-burn, vsc-burn and burn-factor have estimateGroup', () => {
    for (const id of ['fuel.base', 'fuel.sc-burn', 'fuel.vsc-burn', 'fuel.burn-factor']) expect(typeof byId(id).estimateGroup, id).toBe('function');
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('checkEstimator (C86; M8 observe properties)', () => {
  it(
    'fuel.base: recovers each track\'s planted base burn (≈ 1.8 kg) and each session\'s θ_s',
    () => {
      const e = byId('fuel.base');
      expect(brokenProperty(() => checkEstimator(e, { gen: measuredGen(e, simulateBase), simulate: simulateBase, noData: noDataOf(e, 'track'), values: baseValues(), entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 30 }))).toBeUndefined();
    },
    SLOW,
  );

  for (const [id, key] of [
    ['fuel.sc-burn', 'fuel.sc'],
    ['fuel.vsc-burn', 'fuel.vsc'],
  ] as const) {
    it(
      `${id}: recovers each track's planted ${key === 'fuel.sc' ? 'SC (≈ 0.57)' : 'VSC (≈ 0.62)'} burn factor and each race's θ_s`,
      () => {
        const e = byId(id);
        const simulate = simulateNeutralised(key);
        expect(brokenProperty(() => checkEstimator(e, { gen: measuredGen(e, simulate), simulate, noData: noDataOf(e, 'track'), values: neutralisedValues(key), entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 30 }))).toBeUndefined();
      },
      SLOW,
    );
  }

  for (const [id, key] of [
    ['fuel.base-noise', 'fuel.base.noise'],
    ['fuel.sc-noise', 'fuel.sc.noise'],
    ['fuel.vsc-noise', 'fuel.vsc.noise'],
  ] as const) {
    it(
      `${id}: recovers each track's planted scatter and each session's θ_s; no data → its parent ± spread`,
      () => {
        const e = byId(id);
        const simulate = simulateTrackNoise(key);
        expect(brokenProperty(() => checkEstimator(e, { gen: measuredGen(e, simulate), simulate, noData: noDataOf(e, 'track'), values: trackNoiseDrawValues(key), entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 30 }))).toBeUndefined();
      },
      SLOW,
    );
  }

  it(
    "fuel.field-burn-noise: recovers each track's planted field scatter (AI laps) and each session's θ_s; no data → its parent ± spread (R84)",
    () => {
      const e = byId('fuel.field-burn-noise');
      const values = simulateFieldBurnNoise(createRng(1)).values ?? {};
      expect(brokenProperty(() => checkEstimator(e, { gen: measuredGen(e, simulateFieldBurnNoise), simulate: simulateFieldBurnNoise, noData: noDataOf(e, 'track'), values, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 30 }))).toBeUndefined();
    },
    SLOW,
  );

  it(
    "fuel.driver-burn-noise: recovers every AI driver's and every person's planted factor against the field and each session's θ_s; no data → its parent ± spread (R84)",
    () => {
      const e = byId(DRIVER_BURN_NOISE);
      const values = simulateDriverBurnNoise(createRng(1)).values ?? {};
      expect(brokenProperty(() => checkEstimator(e, { gen: measuredGen(e, simulateDriverBurnNoise), simulate: simulateDriverBurnNoise, noData: noDataOf(e, 'driver'), values, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 30 }))).toBeUndefined();
    },
    SLOW,
  );

  it(
    "fuel.burn-factor: recovers every AI driver's (≈ 1) and every person's planted factor and each session's θ_s",
    () => {
      const e = byId('fuel.burn-factor');
      expect(brokenProperty(() => checkEstimator(e, { gen: measuredGen(e, simulateFactor), simulate: simulateFactor, noData: noDataOf(e, 'driver'), values: factorDefaultValues(), entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 30 }))).toBeUndefined();
    },
    SLOW,
  );
});

// ---------------------------------------------------------------------------------------------------------------------

describe('fuel.base: the field burn on green, dry laps', () => {
  const BASE = ref('track:3', 'fuel.base');
  const values = baseValues();

  it('laps under the SC or VSC never teach it; neither does a lap with 2.5 s of SC; a lap with 1.5 s of SC is green (lap-classes, C43)', () => {
    const e = byId('fuel.base');
    // laps 3–4 under the SC at 0.57 ×, lap 6 under the VSC at 0.62 ×: if they counted, the observation would fall below 1.8
    const mixed = fuelSlice(session({ uid: 'mixed', sc: { laps: [3, 4], factor: 0.57 }, vsc: { laps: [6], factor: 0.62 } }));
    expect(normalValue(observationOf(e, mixed, values, BASE))).toBeCloseTo(1.8, 3);
    // every lap under the SC but lap 2, which ran 1.5 s (green) or 2.5 s (neutralised) of it
    const only2 = (ms: number) => fuelSlice(session({ uid: `share-${ms}`, laps: 3, sc: { laps: [1, 3], factor: 0.57 }, scShare: { laps: [2], share: ms / 90_000 } }));
    expect(normalValue(observationOf(e, only2(1500), values, BASE))).toBeCloseTo(1.8, 3);
    expect(observationOf(e, only2(2500), values, BASE)).toBeUndefined();
  });

  it('a lap from the first rain on teaches nothing; a session without weather records has no dry lap (dryLap, R19; C3)', () => {
    const e = byId('fuel.base');
    // from lap 5 the cars burn 30 % more: had the wet laps counted, the observation would rise
    const wetLater = AI_SIX().map((c) => ({ ...c, noise: (n: number) => (n >= 5 ? 1.3 : 1) }));
    expect(normalValue(observationOf(e, fuelSlice(session({ uid: 'rain', cars: wetLater, rainFromLap: 5 })), values, BASE))).toBeCloseTo(1.8, 6);
    expect(observationOf(e, fuelSlice(session({ uid: 'no-weather', noWeather: true })), values, BASE)).toBeUndefined();
  });

  it('the formation lap burns nothing: lap 1 starts with the loaded fuel and teaches the base burn as any green lap (C29)', () => {
    const e = byId('fuel.base');
    // a race whose only green lap is lap 1 (laps 2–3 under the SC)
    const race = fuelSlice(session({ uid: 'lap-1', laps: 3, sc: { laps: [2, 3], factor: 0.57 } }));
    const lap1 = race.projection.laps.filter((l) => l.lapNumber === 1);
    expect(lap1.every((l) => l.fuelAtStartKg.known && l.fuelAtStartKg.value === 100)).toBe(true);
    expect(normalValue(observationOf(e, race, values, BASE))).toBeCloseTo(1.8, 3);
  });

  it("hidden fuel is skipped (C8): a rival's laps with fuel unknown('realism') are no samples, never read as 0", () => {
    const e = byId('fuel.base');
    const cars = AI_SIX();
    const hidden = cars.map((c, i) => (i === 2 || i === 4 ? { ...c, hidden: true } : c));
    const withHidden = fuelSlice(session({ uid: 'hidden', cars: hidden }));
    const without = fuelSlice(session({ uid: 'hidden', cars: cars.filter((_, i) => i !== 2 && i !== 4) }));
    const a = estimateOf(e, [withHidden], values)['track:3']?.['fuel.base'];
    const b = estimateOf(e, [without], values)['track:3']?.['fuel.base'];
    expect(same(a, b, 1e-9)).toBe(true);
    expect(normalValue(observationOf(e, withHidden, values, BASE))).toBeCloseTo(1.8, 3);
  });

  it("the cut (AI drivers and persons alike, R60): a person's laps never move the learned base burn", () => {
    const e = byId('fuel.base');
    const person = (factor: number): FuelCar => ({ driver: 'driver:person:sam', role: 'human', factor });
    const withValues = mergeValues(values, { 'driver:person:sam': { 'fuel.burnFactor': learnedPv(1.3, 0.05) } });
    const ai = [fuelSlice(session({ uid: 'p1', kind: 'practice' })), fuelSlice(session({ uid: 'r1' }))];
    const withPerson = [fuelSlice(session({ uid: 'p1', kind: 'practice', cars: [...AI_SIX(), person(1.3)] })), fuelSlice(session({ uid: 'r1', cars: [...AI_SIX(), person(1.1)] }))];
    expect(same(estimateOf(e, withPerson, withValues)['track:3']?.['fuel.base'], estimateOf(e, ai, withValues)['track:3']?.['fuel.base'], 1e-9)).toBe(true);
  });

  it("R46: a person whose learned burn factor is 1.05 burning 5 % more leaves the session's base observation as without them", () => {
    const e = byId('fuel.base');
    const withValues = mergeValues(values, { 'driver:person:sam': { 'fuel.burnFactor': learnedPv(1.05, 0.02) } });
    const sam: FuelCar = { driver: 'driver:person:sam', role: 'human', factor: 1.05 };
    const without = normalValue(observationOf(e, fuelSlice(session({ uid: 's' })), withValues, BASE));
    const withSam = normalValue(observationOf(e, fuelSlice(session({ uid: 's', cars: [...AI_SIX(), sam] })), withValues, BASE));
    expect(withSam).toBeCloseTo(without, 6);
  });

  it("each track's level τs are its own (R61): the estimate holds fuel.base.tauRound and .tauSession for every track and the population", () => {
    const e = byId('fuel.base');
    const out = estimateOf(e, simulateBase(createRng(3)).sessions, values);
    for (const p of ['track:3', 'track:5', 'track:population']) {
      for (const k of ['fuel.base.tauRound', 'fuel.base.tauSession']) expect(num(out[p]?.[k])).toBeGreaterThan(0);
    }
  });

  it('estimateGroup is the data alone (flat prior, R68): the parent does not move it; more burn gives a larger value', () => {
    const e = byId('fuel.base');
    const group = (slices: DeepReadonly<SessionSlice>[], v: ProfileValues) => {
      const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
      return e.estimateGroup!(s, lookup(v), { [BASE]: { round: 0.02, session: 0.03 } }, CTX).values[BASE];
    };
    const slices = [fuelSlice(session({ uid: 'g1' })), fuelSlice(session({ uid: 'g2', base: 1.9 }))];
    const far = mergeValues(values, { 'track:population': { 'fuel.base': learnedPv(3, 0.1) } });
    const a = group(slices, values);
    expect(a).toBeDefined();
    expect(a!.se).toBeGreaterThan(0);
    expect(closeTo(group(slices, far), a, 1e-9)).toBe(true);
    const more = group([fuelSlice(session({ uid: 'g1', base: 2.2 })), fuelSlice(session({ uid: 'g2', base: 2.3 }))], values);
    expect(more!.value).toBeGreaterThan(a!.value);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

for (const [id, key, kind] of [
  ['fuel.sc-burn', 'fuel.sc', 'SC'],
  ['fuel.vsc-burn', 'fuel.vsc', 'VSC'],
] as const) {
  describe(`${id}: the burn on ${kind} laps (R62)`, () => {
    const R = ref('track:3', key);
    const values = neutralisedValues(key);

    it(`only ${kind} laps teach it, net of the track's base burn and each driver's factor: green laps and laps wholly under the other neutralisation never do`, () => {
      const e = byId(id);
      // SC laps at 0.6 ×, VSC laps at 0.7 ×; every car at its learned factor and the track's learned base burn (1.8)
      const race = fuelSlice(session({ uid: 'both', laps: 10, sc: { laps: [3, 4], factor: 0.6 }, vsc: { laps: [7, 8], factor: 0.7 } }));
      expect(normalValue(observationOf(e, race, values, R))).toBeCloseTo(kind === 'SC' ? 0.6 : 0.7, 3);
      const green = fuelSlice(session({ uid: 'green' }));
      expect(observationOf(e, green, values, R)).toBeUndefined();
    });

    // user Q11 A (2026-11-25): a neutralised lap (≥ 2 s) only partly under the SC or VSC burns by the lap record's shares,
    // base · f · (1 − s_sc − s_vsc + s_sc · k_sc + s_vsc · k_vsc); no lap counts as wholly neutralised unless its shares say so
    const own = kind === 'SC' ? 0.57 : 0.62;
    const other = kind === 'SC' ? 0.62 : 0.57;
    const mixedLap = (lap: number, ownShare: number, otherShare: number, otherFactor = other): MixedLap => {
      const o = { share: ownShare, factor: own };
      const x = { share: otherShare, factor: otherFactor };
      return kind === 'SC' ? { lap, sc: o, vsc: x } : { lap, sc: x, vsc: o };
    };

    it(`half a lap under the ${kind} at k ${own} recovers ${own}, not the half-green ${(0.5 + 0.5 * own).toFixed(2)} (the mixture, Q11 A)`, () => {
      const e = byId(id);
      const half = fuelSlice(session({ uid: 'half', mixed: [mixedLap(3, 0.5, 0), mixedLap(4, 0.5, 0)] }));
      const o = normalValue(observationOf(e, half, values, R));
      expect(o).toBeCloseTo(own, 3);
      expect(Math.abs(o - (0.5 + 0.5 * own))).toBeGreaterThan(0.1);
    });

    it(`a lap with SC and VSC shares teaches both through the mixture, net of the other's learned factor (Q11 A, R44)`, () => {
      const e = byId(id);
      // 0.4 of each lap under the SC at 0.57, 0.4 under the VSC at 0.62, the rest green
      const both = fuelSlice(session({ uid: 'both-shares', mixed: [mixedLap(3, 0.4, 0.4), mixedLap(4, 0.4, 0.4)] }));
      const v = mergeValues(neutralisedValues('fuel.sc'), neutralisedValues('fuel.vsc'));
      expect(normalValue(observationOf(e, both, v, R))).toBeCloseTo(own, 3);
      // the other neutralisation's learned factor read at 0.8: the lap's burn (0.2 + 0.4 · own + 0.4 · other) leaves
      // (0.2 + 0.4 · own + 0.4 · other − 0.2 − 0.4 · 0.8) / 0.4 for this one
      const otherKey = kind === 'SC' ? 'fuel.vsc' : 'fuel.sc';
      const moved = mergeValues(v, { 'track:3': { [otherKey]: learnedPv(0.8, 0.01) } });
      expect(normalValue(observationOf(e, both, moved, R))).toBeCloseTo(own + other - 0.8, 3);
    });

    it('a lap with under 2 s of SC is green and never teaches it (lap-classes, C43)', () => {
      const e = byId(id);
      const short = fuelSlice(session({ uid: 'short', scShare: { laps: [3, 4], share: 1500 / 90_000 } }));
      expect(observationOf(e, short, values, R)).toBeUndefined();
    });

    it("hidden fuel is skipped (C8): a rival's neutralised laps with fuel unknown('realism') are no samples", () => {
      const e = byId(id);
      const neutral = { laps: [3, 4], factor: 0.6 };
      const cars = AI_SIX();
      const hidden = fuelSlice(session({ uid: 'h', laps: 6, ...(kind === 'SC' ? { sc: neutral } : { vsc: neutral }), cars: cars.map((c, i) => (i === 1 ? { ...c, hidden: true } : c)) }));
      const without = fuelSlice(session({ uid: 'h', laps: 6, ...(kind === 'SC' ? { sc: neutral } : { vsc: neutral }), cars: cars.filter((_, i) => i !== 1) }));
      expect(same(estimateOf(e, [hidden], values)['track:3']?.[key], estimateOf(e, [without], values)['track:3']?.[key], 1e-9)).toBe(true);
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------------

describe('fuel.burn-factor: the driver against the leave-one-out field', () => {
  const AI = (n: number, factor: (i: number) => number): FuelCar[] => Array.from({ length: n }, (_, i) => ({ driver: `driver:ai:${i + 11}`, role: 'ai' as const, factor: factor(i), noise: (k: number) => ((k + i) % 2 === 0 ? 1.003 : 1 / 1.003) }));
  const FACTORS = (i: number) => 0.97 + 0.01 * i;
  const learned = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`driver:ai:${i + 11}`, FACTORS(i)]));
  const values = factorValues({ ...learned, 'driver:person:sam': 1.05 });
  const aiOut = (out: ProfileValues) => Object.fromEntries(Object.entries(out).filter(([p]) => p.startsWith('driver:ai:')).map(([p, v]) => [p, core(v['fuel.burnFactor'])]));

  it("a session whose whole field burns 5 % more than the track's base burn moves no driver's factor", () => {
    const e = byId('fuel.burn-factor');
    const normal = [fuelSlice(session({ uid: 'p', kind: 'practice', cars: AI(8, FACTORS), laps: 10 }))];
    const heavy = [fuelSlice(session({ uid: 'p', kind: 'practice', cars: AI(8, FACTORS), laps: 10, base: 1.8 * 1.05 }))];
    const a = aiOut(estimateOf(e, normal, values));
    const b = aiOut(estimateOf(e, heavy, values));
    expect(Object.keys(a)).toHaveLength(8);
    expect(closeTo(a, b, 1e-6)).toBe(true);
    // and the session's own observations: the same
    const r = ref('driver:ai:13', 'fuel.burnFactor');
    expect(normalValue(observationOf(e, heavy[0]!, values, r))).toBeCloseTo(normalValue(observationOf(e, normal[0]!, values, r)), 6);
  });

  it("a person's burn never moves an AI driver's factor (the cut; R60)", () => {
    const e = byId('fuel.burn-factor');
    const sam = (factor: number): FuelCar => ({ driver: 'driver:person:sam', role: 'human', factor });
    const slow = [fuelSlice(session({ uid: 'r', cars: [...AI(6, FACTORS), sam(1.0)], laps: 10 }))];
    const thirsty = [fuelSlice(session({ uid: 'r', cars: [...AI(6, FACTORS), sam(1.3)], laps: 10 }))];
    expect(closeTo(aiOut(estimateOf(e, thirsty, values)), aiOut(estimateOf(e, slow, values)), 1e-9)).toBe(true);
    const out = estimateOf(e, thirsty, values);
    expect(num(out['driver:person:sam']?.['fuel.burnFactor'])).toBeGreaterThan(num(estimateOf(e, slow, values)['driver:person:sam']?.['fuel.burnFactor']));
  });

  it("hidden fuel is skipped (C8): a rival whose fuel realism hides has no data of its own; the others' factors are as without its laps", () => {
    const e = byId('fuel.burn-factor');
    const cars = AI(8, FACTORS);
    const hidden = fuelSlice(session({ uid: 'h', kind: 'practice', laps: 10, cars: cars.map((c, i) => (i === 3 ? { ...c, hidden: true } : c)) }));
    const withHidden = estimateOf(e, [hidden], values);
    const noData = noDataOf(e, 'driver')('driver:ai:14');
    const without = e.estimate(e.combine(e.measure(fuelSlice(session({ uid: 'h', kind: 'practice', laps: 10, cars: cars.filter((_, i) => i !== 3) })), CTX), noData), lookup(values), lookup(values), CTX);
    expect(same(withHidden['driver:ai:14']?.['fuel.burnFactor'], without['driver:ai:14']?.['fuel.burnFactor'], 1e-9)).toBe(true);
    expect(observationOf(e, hidden, values, ref('driver:ai:14', 'fuel.burnFactor'))).toBeUndefined();
  });

  it('estimateGroup is the data alone (flat prior, R68): the population does not move a driver\'s group value', () => {
    const e = byId('fuel.burn-factor');
    const r = ref('driver:ai:13', 'fuel.burnFactor');
    const s = e.measure(fuelSlice(session({ uid: 'g', kind: 'practice', laps: 10, cars: AI(8, FACTORS) })), CTX);
    const taus = Object.fromEntries(Object.keys(learned).map((d) => [ref(d, 'fuel.burnFactor'), { round: 0.004, session: 0.006 }]));
    const far = mergeValues(values, { 'driver:ai-population': { 'fuel.burnFactor': learnedPv(1.4, 0.05) } });
    const a = e.estimateGroup!(s, lookup(values), taus, CTX).values[r];
    expect(a).toBeDefined();
    expect(a!.se).toBeGreaterThan(0);
    expect(closeTo(e.estimateGroup!(s, lookup(far), taus, CTX).values[r], a, 1e-9)).toBe(true);
  });

  it('the AI drivers of a draw keep their own factor apart from the persons\' (AI and human statistics apart)', () => {
    const e = byId('fuel.burn-factor');
    const sim = simulateFactor(createRng(11));
    const out = estimateOf(e, sim.sessions, sim.values as ProfileValues);
    const mean = (ds: readonly string[]) => ds.reduce((s, d) => s + (sim.truth[d]?.['fuel.burnFactor'] as number), 0) / ds.length;
    const ai = num(out['driver:ai-population']?.['fuel.burnFactor']);
    const defaults = num(out['driver:defaults']?.['fuel.burnFactor']);
    // the AI population learns from the AI drivers, driver defaults from the persons
    expect(Math.abs(ai - mean(FACTOR_AI))).toBeLessThan(Math.abs(ai - mean(FACTOR_PERSONS)));
    expect(Math.abs(defaults - mean(FACTOR_PERSONS))).toBeLessThan(Math.abs(defaults - mean(FACTOR_AI)));
  });
});

describe('D9: df from the sessions the value rests on (sessions, not laps)', () => {
  const DRAWS = [
    ['fuel.burn-factor', simulateFactor],
    ['fuel.field-burn-noise', simulateFieldBurnNoise],
    [DRIVER_BURN_NOISE, simulateDriverBurnNoise],
  ] as const;

  for (const [id, simulate] of DRAWS) {
    it(`${id}: every learned value with sessions has df ≥ 1 and at most its sessions' count`, () => {
      const draw = simulate(createRng(59));
      const out = estimateOf(byId(id), draw.sessions, (draw.values ?? {}) as ProfileValues);
      let n = 0;
      for (const [p, byKey] of Object.entries(out)) {
        for (const [k, v] of Object.entries(byKey)) {
          if (v.source.kind !== 'learned' || v.source.noData === true || v.source.sessions.length === 0 || !v.value.known) continue;
          n += 1;
          expect(v.df, `${p}|${k}`).toBeGreaterThanOrEqual(1);
          expect(v.df, `${p}|${k}`).toBeLessThanOrEqual(v.source.sessions.length);
        }
      }
      expect(n, id).toBeGreaterThan(0);
    });
  }

  it('the burn factor: 4 × the laps per session leave df as it is', () => {
    const e = byId('fuel.burn-factor');
    const cars: FuelCar[] = FACTOR_AI.map((d, i) => ({ driver: d, role: 'ai', factor: 0.97 + 0.01 * i, noise: (k: number) => ((k + i) % 2 === 0 ? 1.003 : 1 / 1.003) }));
    const values = factorValues(Object.fromEntries(FACTOR_AI.map((d, i) => [d, 0.97 + 0.01 * i])));
    const df = (laps: number): number => {
      const slices = Array.from({ length: 4 }, (_, r) => fuelSlice(session({ uid: `df-${laps}-${r}`, round: `round-${r}`, kind: 'practice', cars, laps })));
      const v = estimateOf(e, slices, values)[FACTOR_AI[2] as string]?.['fuel.burnFactor'];
      if (v === undefined) throw new Error('no burn factor');
      return v.df;
    };
    expect(df(10)).toBeGreaterThanOrEqual(1);
    expect(df(40)).toBe(df(10));
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('the scatters read nothing: a session with one such lap gives no observation (Q1 A)', () => {
  const one = AI_SIX().slice(0, 1);
  const values = (key: 'fuel.base.noise' | 'fuel.sc.noise' | 'fuel.vsc.noise'): ProfileValues => mergeValues(baseValues(), trackNoiseDrawValues(key));

  it('fuel.base-noise: one green lap (the rest under the SC) gives none; two green laps give one', () => {
    const e = byId('fuel.base-noise');
    const R = ref('track:3', NOISE_KEY.base);
    expect(observationOf(e, fuelSlice(session({ uid: 'one', cars: one, laps: 3, sc: { laps: [2, 3], factor: 0.57 } })), values(NOISE_KEY.base), R)).toBeUndefined();
    expect(observationOf(e, fuelSlice(session({ uid: 'one-lap', cars: one, laps: 1 })), values(NOISE_KEY.base), R)).toBeUndefined();
    expect(observationOf(e, fuelSlice(session({ uid: 'two', cars: one, laps: 3, sc: { laps: [3], factor: 0.57 } })), values(NOISE_KEY.base), R)).toBeDefined();
  });

  for (const [id, key, kind] of [
    ['fuel.sc-noise', 'fuel.sc.noise', 'SC'],
    ['fuel.vsc-noise', 'fuel.vsc.noise', 'VSC'],
  ] as const) {
    it(`${id}: one ${kind} lap gives none; two give one`, () => {
      const e = byId(id);
      const R = ref('track:3', key);
      const neutral = (laps: number[]) => (kind === 'SC' ? { sc: { laps, factor: 0.6 } } : { vsc: { laps, factor: 0.6 } });
      expect(observationOf(e, fuelSlice(session({ uid: 'one', cars: one, laps: 4, ...neutral([2]) })), values(key), R)).toBeUndefined();
      expect(observationOf(e, fuelSlice(session({ uid: 'two', cars: one, laps: 4, ...neutral([2, 3]) })), values(key), R)).toBeDefined();
    });
  }

  it('fuel.driver-burn-noise: a driver with one lap gives no observation of its factor; with two, one (R84)', () => {
    const e = byId(DRIVER_BURN_NOISE);
    const v = mergeValues(driverNoiseDrawValues(), baseValues());
    const oneLap = fuelSlice(session({ uid: 'one', kind: 'practice', laps: 1 }));
    const twoLaps = fuelSlice(session({ uid: 'two', kind: 'practice', laps: 2 }));
    for (const car of AI_SIX()) {
      expect(observationOf(e, oneLap, v, ref(car.driver, NOISE_KEY.driverBurn)), car.driver).toBeUndefined();
      expect(observationOf(e, twoLaps, v, ref(car.driver, NOISE_KEY.driverBurn)), car.driver).toBeDefined();
    }
  });

  it("fuel.field-burn-noise: the AI roles' log scatters pooled (equal laps: their geometric mean); a person's laps never enter (R84)", () => {
    const e = byId('fuel.field-burn-noise');
    const sds = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06];
    const cars: FuelCar[] = AI_SIX().map((c, i) => ({ ...c, factor: 1, noise: (n: number) => Math.exp((n % 2 === 0 ? 1 : -1) * (sds[i] ?? 0.03)) }));
    const v = mergeValues(fieldBurnNoiseDrawValues(), baseValues());
    const R = ref('track:3', NOISE_KEY.fieldBurn);
    const o = observationOf(e, fuelSlice(session({ uid: 'fb', kind: 'practice', laps: 40, cars })), v, R);
    const geometric = Math.exp(sds.reduce((a, x) => a + Math.log(x), 0) / sds.length);
    expect(normalValue(o) / geometric).toBeCloseTo(1, 1);
    const wild: FuelCar = { driver: 'driver:person:sam', role: 'human', factor: 1, noise: (n: number) => (n % 2 === 0 ? 1.2 : 1 / 1.2) };
    const withPerson = observationOf(e, fuelSlice(session({ uid: 'fb', kind: 'practice', laps: 40, cars: [...cars, wild] })), mergeValues(v, { 'driver:person:sam': { 'fuel.burnFactor': learnedPv(1, 0.02) } }), R);
    expect(normalValue(withPerson)).toBeCloseTo(normalValue(o), 9);
  });

  it('fuel.driver-burn-noise: the factor is against the field read: twice the read field halves the observation (R84)', () => {
    const e = byId(DRIVER_BURN_NOISE);
    const slice = fuelSlice(session({ uid: 'h', kind: 'practice', laps: 10 }));
    const R = ref('driver:ai:1', NOISE_KEY.driverBurn);
    const a = observationOf(e, slice, mergeValues(driverNoiseDrawValues(), baseValues()), R);
    const b = observationOf(e, slice, mergeValues(driverNoiseDrawValues({ 'track:3': 0.04, 'track:5': 0.04 }), baseValues()), R);
    expect(normalValue(b) / normalValue(a)).toBeCloseTo(0.5, 9);
  });

  it("fuel.base-noise: a person's laps never move a track's learned scatter (the cut; R60)", () => {
    const e = byId('fuel.base-noise');
    const wild: FuelCar = { driver: 'driver:person:sam', role: 'human', factor: 1, noise: (n: number) => (n % 2 === 0 ? 1.2 : 1 / 1.2) };
    const v = mergeValues(values(NOISE_KEY.base), { 'driver:person:sam': { 'fuel.burnFactor': learnedPv(1, 0.02) } });
    const ai = [fuelSlice(session({ uid: 'r1' }))];
    const withPerson = [fuelSlice(session({ uid: 'r1', cars: [...AI_SIX(), wild] }))];
    expect(same(estimateOf(e, withPerson, v)['track:3']?.[NOISE_KEY.base], estimateOf(e, ai, v)['track:3']?.[NOISE_KEY.base], 1e-9)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe("a session's observation reads the learned scatter (Q1 A: variance σ² / n; never the session's own spread)", () => {
  const variance = (o: Observation | undefined): number => {
    if (o === undefined || o.kind !== 'normal') throw new Error(`not a normal observation: ${JSON.stringify(o)}`);
    return o.variance;
  };

  it("fuel.base: a wide vs narrow learned scatter changes the base burn's observation spread (variance ∝ σ²), not its centre", () => {
    const e = byId('fuel.base');
    const R = ref('track:3', 'fuel.base');
    const slice = fuelSlice(session({ uid: 'spread' }));
    const at = (sigma: number) => observationOf(e, slice, mergeValues(baseValues(), trackNoiseValues(sigma)), R);
    expect(variance(at(0.04)) / variance(at(0.01))).toBeCloseTo(16, 3);
    expect(normalValue(at(0.04))).toBeCloseTo(normalValue(at(0.01)), 6);
  });

  it('fuel.base: twice the green laps, half the variance (σ² / n)', () => {
    const e = byId('fuel.base');
    const R = ref('track:3', 'fuel.base');
    const v = baseValues();
    const four = variance(observationOf(e, fuelSlice(session({ uid: 'four', laps: 4 })), v, R));
    const eight = variance(observationOf(e, fuelSlice(session({ uid: 'eight', laps: 8 })), v, R));
    expect(four / eight).toBeCloseTo(2, 2);
  });

  it('fuel.base: one green lap still observes the base burn (never insufficientData for want of a second lap), its variance from the read scatter', () => {
    const e = byId('fuel.base');
    const R = ref('track:3', 'fuel.base');
    const slice = fuelSlice(session({ uid: 'single', cars: AI_SIX().slice(0, 1), laps: 1 }));
    const at = (sigma: number) => observationOf(e, slice, mergeValues(baseValues(), trackNoiseValues(sigma)), R);
    expect(variance(at(0.03)) / variance(at(0.01))).toBeCloseTo(9, 3);
  });

  for (const [id, key, kind] of [
    ['fuel.sc-burn', 'fuel.sc', 'SC'],
    ['fuel.vsc-burn', 'fuel.vsc', 'VSC'],
  ] as const) {
    it(`${id}: a wide vs narrow learned ${kind} scatter changes the observation's spread (variance ∝ σ²), not its centre`, () => {
      const e = byId(id);
      const R = ref('track:3', key);
      const neutral = { laps: [3, 4, 5], factor: 0.6 };
      const slice = fuelSlice(session({ uid: 'spread', laps: 8, ...(kind === 'SC' ? { sc: neutral } : { vsc: neutral }) }));
      const at = (sigma: number) => observationOf(e, slice, mergeValues(neutralisedValues(key), trackNoiseValues(sigma)), R);
      expect(variance(at(0.04)) / variance(at(0.01))).toBeCloseTo(16, 3);
      expect(normalValue(at(0.04))).toBeCloseTo(normalValue(at(0.01)), 6);
    });
  }

  it("fuel.burn-factor: a wider learned scatter of the driver widens its own observation's spread, not its centre", () => {
    const e = byId('fuel.burn-factor');
    const drivers = Array.from({ length: 8 }, (_, i) => `driver:ai:${i + 11}`);
    const factor = (i: number) => 0.97 + 0.01 * i;
    const cars: FuelCar[] = drivers.map((d, i) => ({ driver: d, role: 'ai', factor: factor(i), noise: (k: number) => ((k + i) % 2 === 0 ? 1.003 : 1 / 1.003) }));
    const slice = fuelSlice(session({ uid: 'f', kind: 'practice', laps: 10, cars }));
    const R = ref('driver:ai:13', 'fuel.burnFactor');
    const at = (sigma: number) => observationOf(e, slice, mergeValues(factorValues(Object.fromEntries(drivers.map((d, i) => [d, factor(i)]))), driverNoiseValues(['driver:ai:13'], sigma)), R);
    expect(variance(at(0.04))).toBeGreaterThan(4 * variance(at(0.01)));
    expect(normalValue(at(0.04))).toBeCloseTo(normalValue(at(0.01)), 6);
  });
});

// `fuel`'s refined values (race model Plan 2 E14 on M8; math §3, §3.2; design §10; R24a, R30, R35; C31, C39, C43): per
// estimator its round calculator (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session, live
// tag `laps`), and the unit's `fuel-refined`, the union of their live values. Every fuel entry is kind 1: with no basis
// and no live data its refined value is the learned value widened by its round and session τ (on the log scale); its
// τs and every population value pass through unchanged.
import { describe, expect, it } from 'vitest';
import { type EntryKey, type Known, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, ProfileValues, StoredSession } from '@pitwall/engine/readers';
import { FUEL_ESTIMATORS } from '../../src/fuel/estimators.ts';
import { FUEL_REFINED, fuelRefinedCalculator } from '../../src/fuel/refined.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId, sessionValue, type LiveOutput, type RoundOutput } from '../../src/shared/refine/index.ts';
import { history } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { fromScratch, learned, refineView, stored } from '../shared/refine/support.ts';
import { associationOf, lapsOf, num, spansOf, weatherOf, type FuelCar, type FuelSession } from './support.ts';

const byId = (id: string): Estimator<unknown> => {
  const e = FUEL_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in FUEL_ESTIMATORS`);
  return e;
};
const value = <T>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};
const at = (values: DeepReadonly<ProfileValues>, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> => {
  const v = values[profile]?.[key];
  if (v === undefined) throw new Error(`no ${profile}|${key} in the output`);
  return v;
};

/** The τs every fuel term carries in these tests (log scale): round 0.02, session 0.03. */
const TAU_ROUND = 0.02;
const TAU_SESSION = 0.03;
const taus = (key: EntryKey): Record<EntryKey, ProfileValue> => ({ [`${key}.tauRound`]: learned(TAU_ROUND, 0), [`${key}.tauSession`]: learned(TAU_SESSION, 0) });

const DRIVERS = Array.from({ length: 6 }, (_, i) => `driver:ai:${i + 1}`);
const FACTOR = (i: number) => 0.97 + 0.012 * i;

/** A learned scatter (Q1 A) `σ ± σ / 4` with its τs. */
const noise = (key: EntryKey, sigma: number): Record<EntryKey, ProfileValue> => ({ [key]: learned(sigma, sigma / 4), ...taus(key) });
const trackNoise = (sigma: number) => ({ ...noise('fuel.base.noise', sigma), ...noise('fuel.sc.noise', sigma), ...noise('fuel.vsc.noise', sigma), ...noise('fuel.fieldBurnNoise', sigma) });

/** The run snapshot's fuel values: track 3's base 1.8 ± 0.05 kg, SC 0.57 ± 0.05, VSC 0.62 ± 0.05, each AI driver's factor ± 0.02, every scatter 1 % (Q1 A), the populations. */
const VALUES: ProfileValues = {
  'track:3': { 'fuel.base': learned(1.8, 0.05), ...taus('fuel.base'), 'fuel.sc': learned(0.57, 0.05), ...taus('fuel.sc'), 'fuel.vsc': learned(0.62, 0.05), ...taus('fuel.vsc'), ...trackNoise(0.01) },
  'track:population': { 'fuel.base': learned(1.8, 0.2), ...taus('fuel.base'), 'fuel.sc': learned(0.57, 0.1), ...taus('fuel.sc'), 'fuel.vsc': learned(0.62, 0.1), ...taus('fuel.vsc'), ...trackNoise(0.02) },
  // R84: the burn factor's scatter = the track's field burn noise (track:3 1 %, the population 2 %) × the driver's factor
  ...Object.fromEntries(DRIVERS.map((d, i) => [d, { 'fuel.burnFactor': learned(FACTOR(i), 0.02), ...taus('fuel.burnFactor'), ...noise('fuel.driverBurnNoiseFactor', 1) }])),
  'driver:ai-population': { 'fuel.burnFactor': learned(1, 0.03), ...taus('fuel.burnFactor'), ...noise('fuel.driverBurnNoiseFactor', 1) },
  'driver:defaults': { 'fuel.burnFactor': learned(1.04, 0.05), ...taus('fuel.burnFactor'), ...noise('fuel.driverBurnNoiseFactor', 1.5) },
};

const cars = (factor: (i: number) => number = FACTOR): FuelCar[] => DRIVERS.map((d, i) => ({ driver: d, role: 'ai', factor: factor(i) }));
const RACE: FuelSession = { uid: 'live', kind: 'race', track: 'track:3', cars: cars(), laps: 8, base: 1.8 };

/** The view of session `s` (its laps, weather, spans; the profiles `values` name), the basis `basis`. */
const fuelView = (s: FuelSession, o: { values?: ProfileValues; basis?: StoredSession[]; delta?: EngineView['delta']; laps?: number } = {}): EngineView => {
  const all = lapsOf(s);
  const laps = o.laps === undefined ? all : all.filter((l) => l.lapNumber <= (o.laps as number));
  const view = refineView({ laps, kind: s.kind, assoc: associationOf(s), values: o.values ?? VALUES, ...(o.basis !== undefined && { basis: o.basis }), ...(o.delta !== undefined && { delta: o.delta }) });
  return { ...view, history: { ...view.history, weather: weatherOf(s), spans: { ...view.history.spans, ...spansOf(s) } } };
};

/** A stored basis session of `s` (its laps, weather and spans; its association; difficulty 90). */
const basisOf = (s: FuelSession): StoredSession => {
  const b = stored({ uid: s.uid, kind: s.kind, laps: [], association: associationOf(s) });
  return { ...b, projection: history({ laps: lapsOf(s), weather: weatherOf(s), spans: { ...b.projection.spans, ...spansOf(s) } }) };
};

/** `round:<id>` then `refined:<id>` on `view`, as the scheduler hands them on (live tag `laps`). */
const runBoth = (e: Estimator<unknown>, view: EngineView) => {
  const roundOut = roundCalculator(e).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const liveOut = fromScratch(refinedCalculator(e, { live: ['laps'] }), withRound);
  return { round: value<RoundOutput>(roundOut), live: value<LiveOutput>(liveOut), outputs: new Map([...withRound.outputs, [refinedId(e.id), liveOut]]) };
};

/**
 * `view`'s outputs with what `id`'s refined calculator reads upstream run first, as the chain does: the driver's burn
 * factor reads the field's round and refined values (R84, R88); every other estimator reads none.
 */
const upstreamOf = (id: string, view: EngineView): EngineView['outputs'] => (id === 'fuel.driver-burn-noise' ? runBoth(byId('fuel.field-burn-noise'), view).outputs : view.outputs);

/** Each estimator's entry and the profile the tests read it in. */
const CASES = [
  ['fuel.base', 'fuel.base', 'track:3'],
  ['fuel.sc-burn', 'fuel.sc', 'track:3'],
  ['fuel.vsc-burn', 'fuel.vsc', 'track:3'],
  ['fuel.burn-factor', 'fuel.burnFactor', 'driver:ai:2'],
  // the scatters (Q1 A; R84: the burn factor's as the field's and the driver's factor against it): kind 1 too
  ['fuel.base-noise', 'fuel.base.noise', 'track:3'],
  ['fuel.sc-noise', 'fuel.sc.noise', 'track:3'],
  ['fuel.vsc-noise', 'fuel.vsc.noise', 'track:3'],
  ['fuel.field-burn-noise', 'fuel.fieldBurnNoise', 'track:3'],
  ['fuel.driver-burn-noise', 'fuel.driverBurnNoiseFactor', 'driver:ai:2'],
] as const;

describe('fuel-refined (M8: the union of its estimators\' live values)', () => {
  it("fuel-refined reads each estimator's refined:<id>", () => {
    expect(fuelRefinedCalculator.id).toBe(FUEL_REFINED);
    expect(FUEL_REFINED).toBe('fuel-refined');
    expect(fuelRefinedCalculator.reads).toEqual(expect.arrayContaining(CASES.map(([id]) => ({ calculator: refinedId(id) }))));
  });

  it("its output is each estimator's live value", () => {
    const view = fuelView({ ...RACE, sc: { laps: [4, 5], factor: 0.6 } });
    let outputs = view.outputs;
    const lives: Record<string, DeepReadonly<LiveOutput>> = {};
    for (const [id] of CASES) {
      const r = runBoth(byId(id), { ...view, outputs });
      outputs = r.outputs;
      lives[id] = r.live;
    }
    const out = value<{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }>(fuelRefinedCalculator.compute({ ...view, outputs }) as Known<DeepReadonly<{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }>>);
    for (const [id, key, profile] of CASES) expect(out.byProfile[profile]?.[key]).toEqual(at(lives[id]!.live, profile, key));
  });
});

describe('with no basis and no live data (R35; design §10)', () => {
  for (const [id, key, profile] of CASES) {
    it(`${key}: the learned value widened by its round and session τ (kind 1, log scale); its τs and the populations unchanged`, () => {
      // the driver's burn factor reads the field's refined value (R84, R88): the field runs first, as the chain does
      const view = fuelView(RACE, { laps: 0 });
      const { live } = runBoth(byId(id), { ...view, outputs: upstreamOf(id, view) });
      const learnedValue = VALUES[profile]![key]!;
      const expected = sessionValue(learnedValue, learnedValue.total ** 2, { tauRound: TAU_ROUND, tauSession: TAU_SESSION, nu: 1000, scale: { unit: 'log' } }, [], 'new');
      const got = at(live.live, profile, key);
      expect(num(got)).toBeCloseTo(num(learnedValue), 9);
      expect(got.total).toBeGreaterThan(learnedValue.total);
      expect(Math.abs(got.total / expected.total - 1)).toBeLessThan(1e-6);
      expect(at(live.live, profile, `${key}.tauRound`)).toEqual(VALUES[profile]![`${key}.tauRound`]);
      const population = profile.startsWith('track:') ? 'track:population' : 'driver:ai-population';
      expect(at(live.live, population, key)).toEqual(VALUES[population]![key]);
    });
  }
});

describe('this session and the basis move the levels (R24a, R30)', () => {
  it("fuel.base: a race burning 1.9 kg a lap moves the live value toward it; a basis practice at 1.9 moves the round level", () => {
    const e = byId('fuel.base');
    const live = runBoth(e, fuelView({ ...RACE, base: 1.9 })).live;
    expect(num(at(live.live, 'track:3', 'fuel.base'))).toBeGreaterThan(1.85);
    const practice = basisOf({ ...RACE, uid: 'fp1', kind: 'practice', base: 1.9 });
    const round = runBoth(e, fuelView(RACE, { laps: 0, basis: [practice] })).round;
    expect(num(at(round.round, 'track:3', 'fuel.base'))).toBeGreaterThan(1.8);
  });

  it('fuel.sc: SC laps at 0.65 × move the live SC factor up from 0.57', () => {
    const live = runBoth(byId('fuel.sc-burn'), fuelView({ ...RACE, sc: { laps: [3, 4, 5], factor: 0.65 } })).live;
    expect(num(at(live.live, 'track:3', 'fuel.sc'))).toBeGreaterThan(0.6);
  });

  it("fuel.burnFactor: a driver burning 5 % above its learned factor moves its live factor up, and no other driver's beyond 1 %", () => {
    const live = runBoth(byId('fuel.burn-factor'), fuelView({ ...RACE, cars: cars((i) => FACTOR(i) * (i === 1 ? 1.05 : 1)) })).live;
    expect(num(at(live.live, 'driver:ai:2', 'fuel.burnFactor'))).toBeGreaterThan(FACTOR(1) * 1.02);
    for (const [i, d] of DRIVERS.entries()) if (i !== 1) expect(Math.abs(num(at(live.live, d, 'fuel.burnFactor')) / FACTOR(i) - 1)).toBeLessThan(0.01);
  });
});

describe("track 3's base burn unknown in the run snapshot (simulator switch, task K; C3, C62a)", () => {
  // a declared default no source holds (C62b): unknown('notApplicable'), spreads 0
  const values: ProfileValues = { ...VALUES, 'track:3': { ...VALUES['track:3'], 'fuel.base': pv(null, 0) } };
  const s: FuelSession = { ...RACE, sc: { laps: [4, 5], factor: 0.6 }, vsc: { laps: [6], factor: 0.65 } };

  it.each([
    ['fuel.sc-burn', 'fuel.sc', 'track:3'],
    ['fuel.vsc-burn', 'fuel.vsc', 'track:3'],
    ['fuel.burn-factor', 'fuel.burnFactor', 'driver:ai:2'],
  ] as const)("%s reads it: the race's laps observe nothing, its refined value is the one without them, no throw", (id, key, profile) => {
    expect(() => runBoth(byId(id), fuelView(s, { values }))).not.toThrow();
    expect(at(runBoth(byId(id), fuelView(s, { values })).live.live, profile, key)).toEqual(at(runBoth(byId(id), fuelView(s, { values, laps: 0 })).live.live, profile, key));
  });

  it('fuel.base itself: unknown in the snapshot stays unknown with laps observed (C3)', () => {
    expect(at(runBoth(byId('fuel.base'), fuelView(s, { values })).live.live, 'track:3', 'fuel.base').value.known).toBe(false);
  });
});

describe('declared reads (C41; batch-5 lesson 2: the guarded view run WITH profiles)', () => {
  for (const [id] of CASES) {
    it(`${id}: its refined calculator reads only what it declares (the guarded view does not throw)`, () => {
      const e = byId(id);
      const plain = fuelView({ ...RACE, sc: { laps: [3, 4], factor: 0.6 }, vsc: { laps: [6], factor: 0.65 } }, { basis: [basisOf({ ...RACE, uid: 'fp1', kind: 'practice' })] });
      const view = { ...plain, outputs: upstreamOf(id, plain) };
      const roundOut = roundCalculator(e).compute(view);
      const calc = refinedCalculator(e, { live: ['laps', 'weather'] });
      const guarded = guardedView({ ...view, outputs: new Map([...view.outputs, [roundId(id), roundOut]]) }, calc.reads, { unit: calc.id });
      expect(fromScratch(calc, guarded).known).toBe(true);
    });
  }
});

describe('rewinds (C30, C31, C33)', () => {
  for (const [id] of CASES) {
    it(`${id}: refined = from scratch after a rewind`, () => {
      const e = byId(id);
      const s = { ...RACE, sc: { laps: [2, 6], factor: 0.6 }, vsc: { laps: [3], factor: 0.65 } };
      const basis = [basisOf({ ...RACE, uid: 'fp1', kind: 'practice', base: 1.85 })];
      const rewoundView = fuelView(s, { laps: 4, basis, delta: { before: { laps: 48 }, after: { laps: 24 }, rewound: { frameId: 450, at: 405_000 } } as unknown as EngineView['delta'] });
      const freshView = fuelView(s, { laps: 4, basis });
      const rewound = { ...rewoundView, outputs: upstreamOf(id, rewoundView) };
      const fresh = { ...freshView, outputs: upstreamOf(id, freshView) };
      expect(runBoth(e, rewound).live).toEqual(runBoth(e, fresh).live);
    });
  }
});

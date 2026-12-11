// `fuel`'s observations with a read value unknown (simulator switch, task K; C3, C62a, C62b): a run snapshot of declared
// defaults holds `unknown('notApplicable')` for a declared default no source holds, and a key missing from a snapshot
// reads its declared default. In a run's refinement such a read gives no observation of the entries that need it (the
// refined value stays what the snapshot gives without one), never a throw and never a stand-in; the profiles that do
// not need it still observe. Learning keeps its check (the chain order guarantees the read values there).
import { describe, expect, it } from 'vitest';
import type { EntryKey, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import type { Estimator, ProfileValues, ReadValue } from '@pitwall/engine/readers';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { FUEL_ESTIMATORS } from '../../src/fuel/estimators.ts';
import { AI_DRIVERS, aiFactorValues, CTX, driverNoiseValues, fuelSlice, mergeValues, NOISE_KEY, otherFactorValues, ref, trackBaseValues, trackNoiseValues, type FuelSession } from './support.ts';

const byId = (id: string): Estimator<unknown> => {
  const e = FUEL_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in FUEL_ESTIMATORS`);
  return e;
};

/** A declared default no source holds (C62b): `unknown('notApplicable')`, spreads 0. */
const UNKNOWN: ProfileValue = pv(null, 0);
const TRACK = 'track:3';

/** Everything the base, SC, VSC and burn-factor observations read: track 3's base, SC and VSC factors and scatters, each AI driver's factor and burn-noise factor. */
const VALUES: ProfileValues = mergeValues(trackBaseValues(), trackNoiseValues(), otherFactorValues('fuel.sc'), otherFactorValues('fuel.vsc'), aiFactorValues(), driverNoiseValues(AI_DRIVERS));

/** A race on track 3 of AI drivers 1–6 at their factors, laps 4–5 under the SC, lap 6 under the VSC, lap 7 partly under both. */
const RACE: FuelSession = {
  uid: 'k-fuel',
  kind: 'race',
  track: TRACK,
  cars: AI_DRIVERS.map((driver, i) => ({ driver, role: 'ai', factor: 0.97 + 0.012 * i, noise: (n: number) => ((n + i) % 2 === 0 ? 1.002 : 1 / 1.002) })),
  laps: 10,
  base: 1.8,
  sc: { laps: [4, 5], factor: 0.57 },
  vsc: { laps: [6], factor: 0.62 },
  mixed: [{ lap: 7, sc: { share: 0.3, factor: 0.57 }, vsc: { share: 0.3, factor: 0.62 } }],
};

const observe = (id: string, read: ReadValue): Record<ValueRef, unknown> => {
  const e = byId(id);
  return e.observe(e.measure(fuelSlice(RACE), CTX), read, CTX).values;
};

const plain: ReadValue = (p, k) => VALUES[p]?.[k];

/** `VALUES` with `profile`'s `key` unknown, or missing altogether (a snapshot without the key). */
const reads = (profile: ProfileId, key: EntryKey): readonly [string, ReadValue][] => [
  [`${key} unknown`, (p, k) => (p === profile && k === key ? UNKNOWN : VALUES[p]?.[k])],
  [`${key} missing`, (p, k) => (p === profile && k === key ? undefined : VALUES[p]?.[k])],
];

describe("the track's burns: a read value unknown or missing gives no observation of the track, never a throw (C3, C62a)", () => {
  it.each(reads(TRACK, NOISE_KEY.base))('fuel.base, %s', (_, read) => {
    expect(observe('fuel.base', plain)[ref(TRACK, 'fuel.base')]).toBeDefined();
    expect(() => observe('fuel.base', read)).not.toThrow();
    expect(observe('fuel.base', read)[ref(TRACK, 'fuel.base')]).toBeUndefined();
  });

  it.each([...reads(TRACK, 'fuel.base'), ...reads(TRACK, NOISE_KEY.sc), ...reads(TRACK, 'fuel.vsc')])('fuel.sc-burn, %s', (_, read) => {
    expect(observe('fuel.sc-burn', plain)[ref(TRACK, 'fuel.sc')]).toBeDefined();
    expect(() => observe('fuel.sc-burn', read)).not.toThrow();
    expect(observe('fuel.sc-burn', read)[ref(TRACK, 'fuel.sc')]).toBeUndefined();
  });

  it.each([...reads(TRACK, 'fuel.base'), ...reads(TRACK, NOISE_KEY.vsc), ...reads(TRACK, 'fuel.sc')])('fuel.vsc-burn, %s', (_, read) => {
    expect(observe('fuel.vsc-burn', plain)[ref(TRACK, 'fuel.vsc')]).toBeDefined();
    expect(() => observe('fuel.vsc-burn', read)).not.toThrow();
    expect(observe('fuel.vsc-burn', read)[ref(TRACK, 'fuel.vsc')]).toBeUndefined();
  });
});

describe("the burn factor: a value it reads unknown or missing gives no observation of the drivers that need it (C3, C62a)", () => {
  const D1 = AI_DRIVERS[0] as ProfileId;
  const others = AI_DRIVERS.slice(1);

  it.each([...reads(TRACK, 'fuel.base'), ...reads(TRACK, NOISE_KEY.fieldBurn)])("a track value every driver's observation reads, %s: no observation, no throw", (_, read) => {
    expect(Object.keys(observe('fuel.burn-factor', plain))).toHaveLength(AI_DRIVERS.length);
    expect(() => observe('fuel.burn-factor', read)).not.toThrow();
    expect(observe('fuel.burn-factor', read)).toEqual({});
  });

  it.each(reads(D1, NOISE_KEY.driverBurn))("AI driver 1's %s: no observation of driver 1, no throw; every other driver observes as before", (_, read) => {
    const before = observe('fuel.burn-factor', plain);
    expect(() => observe('fuel.burn-factor', read)).not.toThrow();
    const after = observe('fuel.burn-factor', read);
    expect(after[ref(D1, 'fuel.burnFactor')]).toBeUndefined();
    for (const d of others) {
      expect(after[ref(d, 'fuel.burnFactor')], d).toBeDefined();
      expect(after[ref(d, 'fuel.burnFactor')], d).toEqual(before[ref(d, 'fuel.burnFactor')]);
    }
  });
});

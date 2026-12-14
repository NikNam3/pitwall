// `imperfectionFrom` on a value that is not finite (simulator switch IMX; C3: a value is a number or unknown): a drawn
// race's imperfection read at Infinity or NaN is unknown for want of a usable value (`insufficientData`), so the race
// model is unknown as for any missing value, never a gamma of infinite shape the forecast's sampler cannot draw.
import { carId, known, unknown, type EntryKey, type ModelRoles } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { imperfectionFrom } from '../../src/driver-noise/from-profiles.ts';
import type { ModelValues } from '../../src/shared/model-values/index.ts';

const DRIVER = 'driver:ai:1';
const CAR = carId(0);

const ROLES: ModelRoles = {
  track: 'track:26',
  cars: [{ car: 'car:1', ai: DRIVER, human: 'driver:defaults', role: 'ai' }],
  tyres: { soft: null, medium: null, hard: null, inter: null, wet: null },
  raceLength: 'unknown',
};

/** The keys `imperfectionFrom` reads, each with a finite value. */
const FINITE: Record<EntryKey, number> = {
  'imperfection.scale': 180,
  'imperfection.shape': 1.4,
  'incident-rates.bigMistake': 0.002,
  'incident-rates.bigMistakeSize': 9000,
  'incident-rates.retirement': 0.0015,
};

/** The driver's values: `FINITE` with `over` laid on it. */
const valuesOf = (over: Record<EntryKey, number> = {}): ModelValues => ({
  read: (profile, key) => {
    const all = { ...FINITE, ...over };
    return profile === DRIVER && Object.hasOwn(all, key) ? known(all[key] as number, 0) : unknown('notApplicable');
  },
});

describe('driver-noise: imperfectionFrom on a value that is not finite (C3)', () => {
  it('finite values give the imperfection', () => {
    expect(imperfectionFrom(valuesOf(), ROLES, CAR).known).toBe(true);
  });

  for (const key of Object.keys(FINITE)) {
    for (const x of [Number.POSITIVE_INFINITY, Number.NaN]) {
      it(`${key} at ${x} → unknown('insufficientData')`, () => {
        expect(imperfectionFrom(valuesOf({ [key]: x }), ROLES, CAR)).toEqual(unknown('insufficientData'));
      });
    }
  }
});

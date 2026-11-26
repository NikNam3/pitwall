// `driver-pace`'s feature (race model Plan 2 E11; C42, C47, C62a, C63; M8): its estimators, M8's round calculator and
// refined calculator per estimator (live tag `laps`), the unit's `driver-pace-refined`; no topic.
import { describe, expect, it } from 'vitest';
import { DRIVER_PACE_ENTRIES, DRIVER_PACE_ESTIMATORS, DRIVER_PACE_REFINED, refinedId, roundId } from '@pitwall/analysis';
import driverPace from '../../../src/features/driver-pace/register.ts';

describe('driver-pace feature (E11)', () => {
  it('declares its estimators (driver-pace.offset among them) and its entries, and binds no topic (C42)', () => {
    expect([...(driverPace.estimators ?? [])].map((e) => e.id)).toContain('driver-pace.offset');
    expect(driverPace.estimators).toBe(DRIVER_PACE_ESTIMATORS);
    expect(driverPace.entries).toBe(DRIVER_PACE_ENTRIES);
    expect(driverPace.topics).toEqual([]);
  });

  it("registers the estimator's round and refined calculator and the unit's driver-pace-refined", () => {
    const registered = driverPace.calculators.map((c) => c.id);
    expect(registered).toContain(roundId('driver-pace.offset'));
    expect(registered).toContain(refinedId('driver-pace.offset'));
    expect(registered).toContain(DRIVER_PACE_REFINED);
  });

  it("the refined calculator reruns on the row's live tag: laps", () => {
    const calc = driverPace.calculators.find((c) => c.id === refinedId('driver-pace.offset'));
    const cadence = calc?.cadence;
    expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : []).toEqual(expect.arrayContaining(['laps']));
  });
});

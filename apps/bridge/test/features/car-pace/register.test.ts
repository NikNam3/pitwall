// `car-pace`'s feature (race model Plan 2 E7; C42, C62a, C63; M8): its estimator, M8's round calculator and refined
// calculator (live tag `laps`), the unit's `car-pace-refined`; no topic.
import { describe, expect, it } from 'vitest';
import { CAR_PACE_ENTRIES, CAR_PACE_ESTIMATORS, CAR_PACE_REFINED, refinedId, roundId } from '@pitwall/analysis';
import carPace from '../../../src/features/car-pace/register.ts';

describe('car-pace feature (E7)', () => {
  it('declares its one estimator (car-pace.offset) and its entries, and binds no topic (C42)', () => {
    expect([...(carPace.estimators ?? [])].map((e) => e.id)).toEqual(['car-pace.offset']);
    expect(carPace.estimators).toBe(CAR_PACE_ESTIMATORS);
    expect(carPace.entries).toBe(CAR_PACE_ENTRIES);
    expect(carPace.topics).toEqual([]);
  });

  it("registers the estimator's round and refined calculator and the unit's car-pace-refined", () => {
    const registered = carPace.calculators.map((c) => c.id);
    expect(registered).toContain(roundId('car-pace.offset'));
    expect(registered).toContain(refinedId('car-pace.offset'));
    expect(registered).toContain(CAR_PACE_REFINED);
  });

  it("the refined calculator reruns on the row's live tag: laps", () => {
    const calc = carPace.calculators.find((c) => c.id === refinedId('car-pace.offset'));
    const cadence = calc?.cadence;
    expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : []).toEqual(expect.arrayContaining(['laps']));
  });
});

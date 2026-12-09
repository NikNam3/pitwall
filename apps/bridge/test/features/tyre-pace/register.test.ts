// `tyre-pace`'s feature (race model Plan 2 E3; C42, C62a, C63; M8): its estimators, per estimator M8's round calculator
// and refined calculator (live tag `laps`), the unit's `tyre-pace-refined`; no topic.
import { describe, expect, it } from 'vitest';
import { TYRE_PACE_ENTRIES, TYRE_PACE_ESTIMATORS, TYRE_PACE_REFINED, refinedId, roundId } from '@pitwall/analysis';
import tyrePace from '../../../src/features/tyre-pace/register.ts';

const ids = (): string[] => (TYRE_PACE_ESTIMATORS ?? []).map((e) => e.id);

describe('tyre-pace feature (E3)', () => {
  it('declares its four estimators and its entries, and binds no topic (C42)', () => {
    expect([...(tyrePace.estimators ?? [])].map((e) => e.id).sort()).toEqual(['tyre-pace.driver-lap-noise', 'tyre-pace.field-lap-noise', 'tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.loss-scale']);
    expect(tyrePace.entries).toBe(TYRE_PACE_ENTRIES);
    expect(tyrePace.topics).toEqual([]);
  });

  it("registers each estimator's round and refined calculator and the unit's tyre-pace-refined", () => {
    const registered = tyrePace.calculators.map((c) => c.id);
    expect(ids().length).toBe(4);
    for (const id of ids()) {
      expect(registered).toContain(roundId(id));
      expect(registered).toContain(refinedId(id));
    }
    expect(registered).toContain(TYRE_PACE_REFINED);
  });

  it("each refined calculator reruns on the row's live tag: laps", () => {
    for (const id of ids()) {
      const calc = tyrePace.calculators.find((c) => c.id === refinedId(id));
      const cadence = calc?.cadence;
      expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : [], id).toEqual(expect.arrayContaining(['laps']));
    }
  });
});

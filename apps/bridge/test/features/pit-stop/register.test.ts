// `pit-stop`'s feature (race model Plan 2 E1; C42, C62a, C63; M8): its estimators, per estimator M8's round calculator
// and refined calculator (live tags `pitStops`, `spans:car-activity-race`), the unit's `pit-stop-refined`; no topic.
import { describe, expect, it } from 'vitest';
import { PIT_STOP_ENTRIES, PIT_STOP_ESTIMATORS, PIT_STOP_REFINED, refinedId, roundId } from '@pitwall/analysis';
import pitStop from '../../../src/features/pit-stop/register.ts';

const ids = PIT_STOP_ESTIMATORS.map((e) => e.id);

describe('pit-stop feature (E1)', () => {
  it('declares its four estimators and its entries, and binds no topic (C42)', () => {
    expect([...(pitStop.estimators ?? [])].map((e) => e.id).sort()).toEqual(['pit-stop.driver-stop-odds', 'pit-stop.release-gap', 'pit-stop.repair', 'pit-stop.stop-levels', 'pit-stop.stop-odds']);
    expect(pitStop.entries).toBe(PIT_STOP_ENTRIES);
    expect(pitStop.topics).toEqual([]);
  });

  it("registers each estimator's round and refined calculator and the unit's pit-stop-refined", () => {
    const registered = pitStop.calculators.map((c) => c.id);
    expect(ids.length).toBe(4);
    for (const id of ids) {
      expect(registered).toContain(roundId(id));
      expect(registered).toContain(refinedId(id));
    }
    expect(registered).toContain(PIT_STOP_REFINED);
  });

  it("each refined calculator reruns on the row's live tags: pitStops and the car-activity-race spans", () => {
    for (const id of ids) {
      const calc = pitStop.calculators.find((c) => c.id === refinedId(id));
      const cadence = calc?.cadence;
      expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : [], id).toEqual(expect.arrayContaining(['pitStops', 'spans:car-activity-race']));
    }
  });
});

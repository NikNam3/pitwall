// `tyre-warmup`'s feature (race model Plan 2 E10; C42, C62a, C63; M8): its two estimators, M8's round calculator and
// refined calculator of each (live tags `laps`, `miniSectors`), the unit's `tyre-warmup-refined`; no topic.
import { describe, expect, it } from 'vitest';
import { refinedId, roundId, TYRE_WARMUP_ENTRIES, TYRE_WARMUP_ESTIMATORS, TYRE_WARMUP_REFINED } from '@pitwall/analysis';
import tyreWarmup from '../../../src/features/tyre-warmup/register.ts';

const IDS = ['tyre-warmup.lap-1', 'tyre-warmup.lap-2'];

describe('tyre-warmup feature (E10)', () => {
  it('declares its two estimators (tyre-warmup.lap-1, .lap-2) and its entries, and binds no topic (C42)', () => {
    expect([...(tyreWarmup.estimators ?? [])].map((e) => e.id).sort()).toEqual(IDS);
    expect(tyreWarmup.estimators).toBe(TYRE_WARMUP_ESTIMATORS);
    expect(tyreWarmup.entries).toBe(TYRE_WARMUP_ENTRIES);
    expect(tyreWarmup.topics).toEqual([]);
  });

  it("registers each estimator's round and refined calculator and the unit's tyre-warmup-refined", () => {
    const registered = tyreWarmup.calculators.map((c) => c.id);
    for (const id of IDS) {
      expect(registered).toContain(roundId(id));
      expect(registered).toContain(refinedId(id));
    }
    expect(registered).toContain(TYRE_WARMUP_REFINED);
  });

  it("each refined calculator reruns on the row's live tags: laps and miniSectors", () => {
    for (const id of IDS) {
      const calc = tyreWarmup.calculators.find((c) => c.id === refinedId(id));
      expect(calc, id).toBeDefined();
      const cadence = calc?.cadence;
      expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : [], id).toEqual(expect.arrayContaining(['laps', 'miniSectors']));
    }
  });
});

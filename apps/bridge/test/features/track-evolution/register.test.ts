// `track-evolution`'s feature (race model Plan 2 E4; C42, C62a, C63; M8): its estimator, M8's round calculator and
// refined calculator (live tag `laps`), the unit's `track-evolution-refined`; no topic.
import { describe, expect, it } from 'vitest';
import { refinedId, roundId, TRACK_EVOLUTION_ENTRIES, TRACK_EVOLUTION_ESTIMATORS, TRACK_EVOLUTION_REFINED } from '@pitwall/analysis';
import trackEvolution from '../../../src/features/track-evolution/register.ts';

const ids = (): string[] => (TRACK_EVOLUTION_ESTIMATORS ?? []).map((e) => e.id);

describe('track-evolution feature (E4)', () => {
  it('declares its one estimator and its entries, and binds no topic (C42)', () => {
    expect([...(trackEvolution.estimators ?? [])].map((e) => e.id)).toEqual(['track-evolution.fuel-evolution']);
    expect(trackEvolution.entries).toBe(TRACK_EVOLUTION_ENTRIES);
    expect(trackEvolution.topics).toEqual([]);
  });

  it("registers the estimator's round and refined calculator and the unit's track-evolution-refined", () => {
    const registered = trackEvolution.calculators.map((c) => c.id);
    expect(ids().length).toBe(1);
    for (const id of ids()) {
      expect(registered).toContain(roundId(id));
      expect(registered).toContain(refinedId(id));
    }
    expect(registered).toContain(TRACK_EVOLUTION_REFINED);
  });

  it("the refined calculator reruns on the row's live tag: laps", () => {
    expect(ids().length).toBe(1);
    for (const id of ids()) {
      const calc = trackEvolution.calculators.find((c) => c.id === refinedId(id));
      const cadence = calc?.cadence;
      expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : [], id).toEqual(expect.arrayContaining(['laps']));
    }
  });
});

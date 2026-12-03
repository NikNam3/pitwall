// `imperfection`'s feature (race model Plan 2 E18; C42, C62a, C63; M8): its estimator, M8's round calculator and refined
// calculator (live tag `miniSectors`, `liveFrom` `mistakes`), the unit's `imperfection-refined`; no topic.
import { describe, expect, it } from 'vitest';
import { IMPERFECTION_ENTRIES, IMPERFECTION_REFINED, refinedId, roundId } from '@pitwall/analysis';
import imperfection from '../../../src/features/imperfection/register.ts';

const DISTRIBUTION = 'imperfection.distribution';

describe('imperfection feature (E18)', () => {
  it('declares its one estimator and its entries, and binds no topic (C42)', () => {
    expect([...(imperfection.estimators ?? [])].map((e) => e.id)).toEqual([DISTRIBUTION]);
    expect(imperfection.entries).toBe(IMPERFECTION_ENTRIES);
    expect(imperfection.topics).toEqual([]);
  });

  it("registers the estimator's round and refined calculator and the unit's imperfection-refined", () => {
    const registered = imperfection.calculators.map((c) => c.id);
    expect(registered).toContain(roundId(DISTRIBUTION));
    expect(registered).toContain(refinedId(DISTRIBUTION));
    expect(registered).toContain(IMPERFECTION_REFINED);
  });

  it("the refined calculator reruns on the row's live tag miniSectors and reads mistakes (C41, C43)", () => {
    const calc = imperfection.calculators.find((c) => c.id === refinedId(DISTRIBUTION));
    const cadence = calc?.cadence;
    expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : []).toEqual(expect.arrayContaining(['miniSectors']));
    expect((calc?.reads ?? []).flatMap((d) => (typeof d === 'object' ? [d.calculator] : []))).toContain('mistakes');
  });
});

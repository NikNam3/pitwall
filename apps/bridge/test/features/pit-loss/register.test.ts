// The `pit-loss` feature (race model Plan 2 Task E2; C42, C62a, C63; M1, M8): its estimators, per estimator M8's round
// and refined calculators with the row's live tags, the unit's `pit-loss-refined`, and today's calculator (its stops'
// observations), entries and config; no topic, no priors (simulator switch Task F: the blend and its `definePriors` go,
// `stop-cost` owns the loss, C43). Checked against the unit's declared estimators, no pinned list.
import { PIT_LOSS_ENTRIES, PIT_LOSS_ESTIMATORS, PIT_LOSS_REFINED, refinedId, roundId } from '@pitwall/analysis';
import { describe, expect, it } from 'vitest';
import pitLoss from '../../../src/features/pit-loss/register.ts';

const IDS = PIT_LOSS_ESTIMATORS.map((e) => e.id);
/** The stretch end's estimator (simulator switch Task J, R94): its exits are read from the crossings and the car-location spans. */
const STRETCH_END = 'pit-loss.stretch-end';

describe('pit-loss feature', () => {
  it('declares PIT_LOSS_ESTIMATORS', () => {
    expect(pitLoss.estimators).toBe(PIT_LOSS_ESTIMATORS);
    expect(IDS.length).toBeGreaterThan(0);
  });

  it('registers round:<id> and refined:<id> per estimator, pit-loss-refined and pit-loss; no topic', () => {
    const ids = pitLoss.calculators.map((c) => c.id);
    for (const id of IDS) expect(ids).toEqual(expect.arrayContaining([roundId(id), refinedId(id)]));
    expect(ids).toEqual(expect.arrayContaining([PIT_LOSS_REFINED, 'pit-loss']));
    expect(pitLoss.topics).toEqual([]);
    expect(pitLoss.entries).toBe(PIT_LOSS_ENTRIES);
  });

  it('registers no priors: the loss blend is gone, stop-cost owns the loss', () => {
    expect(pitLoss.priors ?? []).toEqual([]);
  });

  it("each refined:<id> runs on the row's live tags, pitStops and miniSectors, and on profiles; the stretch end's on the crossings and the car-location spans its exits are read from (R94)", () => {
    for (const id of IDS) {
      const calc = pitLoss.calculators.find((c) => c.id === refinedId(id));
      const cadence = calc?.cadence;
      const tags = id === STRETCH_END ? ['miniSectors', 'profiles', 'spans:car-location'] : ['miniSectors', 'pitStops', 'profiles'];
      expect(cadence !== undefined && typeof cadence === 'object' && 'onChange' in cadence ? [...cadence.onChange].sort() : cadence, id).toEqual(tags);
    }
    expect(IDS).toContain(STRETCH_END);
  });
});

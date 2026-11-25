// The `pit-loss` feature (race model Plan 2 Task E2; C42, C62a, C63; M1, M8): its estimators, per estimator M8's round
// and refined calculators with the row's live tags, the unit's `pit-loss-refined`, and today's calculator, entries,
// config and priors; no topic.
import { PIT_LOSS_ENTRIES, PIT_LOSS_ESTIMATORS, PIT_LOSS_REFINED, refinedId, roundId } from '@pitwall/analysis';
import { describe, expect, it } from 'vitest';
import pitLoss from '../../../src/features/pit-loss/register.ts';

const IDS = ['pit-loss.lane-loss-green', 'pit-loss.lane-loss-vsc', 'pit-loss.lane-loss-sc', 'pit-loss.in-lap-share', 'pit-loss.in-lap-share-noise'];

describe('pit-loss feature', () => {
  it('declares the five estimators of PIT_LOSS_ESTIMATORS', () => {
    expect(pitLoss.estimators).toBe(PIT_LOSS_ESTIMATORS);
    expect((pitLoss.estimators ?? []).map((e) => e.id).sort()).toEqual([...IDS].sort());
  });

  it('registers round:<id> and refined:<id> per estimator, pit-loss-refined and pit-loss; no topic', () => {
    const ids = pitLoss.calculators.map((c) => c.id);
    for (const id of IDS) expect(ids).toEqual(expect.arrayContaining([roundId(id), refinedId(id)]));
    expect(ids).toEqual(expect.arrayContaining([PIT_LOSS_REFINED, 'pit-loss']));
    expect(pitLoss.topics).toEqual([]);
    expect(pitLoss.entries).toBe(PIT_LOSS_ENTRIES);
  });

  it("each refined:<id> runs on the row's live tags, pitStops and miniSectors, and on profiles", () => {
    for (const id of IDS) {
      const calc = pitLoss.calculators.find((c) => c.id === refinedId(id));
      const cadence = calc?.cadence;
      expect(cadence !== undefined && typeof cadence === 'object' && 'onChange' in cadence ? [...cadence.onChange].sort() : cadence, id).toEqual(['miniSectors', 'pitStops', 'profiles']);
    }
  });
});

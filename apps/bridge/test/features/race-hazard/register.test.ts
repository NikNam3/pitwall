// E15 (race model Plan 2, "Every estimator task"; C41, C62a, C63): `race-hazard`'s feature registers its four
// estimators, per estimator M8's round calculator and its refined calculator on the row's live tag (`laps`), and the
// unit calculator `race-hazard-refined`; today's `race-hazard` calculator stays (nothing changes a run's output).
import { RACE_HAZARD, RACE_HAZARD_REFINED, refinedId, roundId } from '@pitwall/analysis';
import { describe, expect, it } from 'vitest';
import feature from '../../../src/features/race-hazard/register.ts';

// the row's four and Q4 A's two scatters (user, 2026-11-24)
const IDS = ['race-hazard.sc', 'race-hazard.vsc', 'race-hazard.sc-duration', 'race-hazard.vsc-duration', 'race-hazard.sc-duration-noise', 'race-hazard.vsc-duration-noise',
  // R83 (FIXRUN5 TERMS): the SC and VSC pace, the SC delta and the SC queue gap
  'race-hazard.sc-pace', 'race-hazard.sc-delta', 'race-hazard.sc-queue', 'race-hazard.vsc-pace'];

describe('race-hazard feature (E15)', () => {
  it('registers the ten estimators', () => {
    expect((feature.estimators ?? []).map((e) => e.id).sort()).toEqual([...IDS].sort());
  });

  it("registers each estimator's round and refined calculators, the unit calculator and today's calculator", () => {
    const ids = feature.calculators.map((c) => c.id);
    for (const id of IDS) {
      expect(ids).toContain(roundId(id));
      expect(ids).toContain(refinedId(id));
    }
    expect(ids).toContain(RACE_HAZARD_REFINED);
    expect(ids).toContain(RACE_HAZARD);
  });

  it("each refined calculator reruns on the row's live tag laps", () => {
    for (const id of IDS) {
      const calc = feature.calculators.find((c) => c.id === refinedId(id));
      const cadence = calc?.cadence;
      expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : []).toContain('laps');
    }
  });
});

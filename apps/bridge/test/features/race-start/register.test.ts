// `race-start`'s feature (race model run5 revision §2.1, R82; C42, C62a, C63): its three estimators and entries, each
// estimator's round and refined calculator (live tags the unit's), the unit's `race-start-refined`; no topic, no
// insight (a calculator unit, as `tyre-warmup`'s).
import { describe, expect, it } from 'vitest';
import { RACE_START_ENTRIES, RACE_START_ESTIMATORS, RACE_START_LIVE, RACE_START_REFINED, refinedId, roundId } from '@pitwall/analysis';
import raceStart from '../../../src/features/race-start/register.ts';

const IDS = ['race-start.lap1', 'race-start.lap2', 'race-start.driver'];

describe('race-start feature (R82)', () => {
  it('declares its three estimators (race-start.lap1, .lap2, .driver) and its entries, and binds no topic (C42)', () => {
    expect([...(raceStart.estimators ?? [])].map((e) => e.id)).toEqual(IDS);
    expect(raceStart.estimators).toBe(RACE_START_ESTIMATORS);
    expect(raceStart.entries).toBe(RACE_START_ENTRIES);
    expect(RACE_START_ENTRIES.map((e) => e.key)).toEqual(expect.arrayContaining(['race-start.lap1Ms', 'race-start.gridSlopeMs', 'race-start.lap2Ms', 'race-start.driverMs']));
    expect(raceStart.topics).toEqual([]);
  });

  it("registers each estimator's round and refined calculator and the unit's race-start-refined", () => {
    const registered = raceStart.calculators.map((c) => c.id);
    for (const id of IDS) {
      expect(registered).toContain(roundId(id));
      expect(registered).toContain(refinedId(id));
    }
    expect(registered).toContain(RACE_START_REFINED);
  });

  it("each refined calculator reruns on the unit's live tags (the laps and the grid facts among them)", () => {
    expect(RACE_START_LIVE).toEqual(expect.arrayContaining(['laps', 'grid']));
    for (const id of IDS) {
      const calc = raceStart.calculators.find((c) => c.id === refinedId(id));
      expect(calc, id).toBeDefined();
      const cadence = calc?.cadence;
      expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : [], id).toEqual(expect.arrayContaining([...RACE_START_LIVE]));
    }
  });
});

// The race model's build speed target (simulator switch Task B; review A13; supervisor ruling): `raceModelOf` on a
// snapshot-sized point set (the 20-car race's role profiles, every key: `withDeclaredProfiles`, then `pointValuesOf`)
// builds 20 cars × 5 compounds in at most 0.5 ms. The figure is the best of several warm passes, so machine load cannot
// flake it (docs/testing.md 6). The timer is in this test only.
import { describe, expect, it } from 'vitest';
import { modelValuesOf } from '../../../src/shared/model-values/index.ts';
import { raceModelOf } from '../../../src/shared/race-model/index.ts';
import { CARS, contextOf, declaredRace } from './support.ts';

const PASSES = 20;
const BUDGET_MS = 0.5;

describe('the race model build budget (A13)', () => {
  it(`budget: raceModelOf for ${CARS} cars × 5 compounds on a snapshot-sized point set ≤ ${BUDGET_MS} ms`, () => {
    const { view, roles, points } = declaredRace();
    const ctx = contextOf(view);
    expect(Object.keys(points).length).toBeGreaterThan(1000);
    const build = () => raceModelOf(modelValuesOf(points), roles, ctx);
    const built = build(); // warm
    expect(built.known && built.value.cars.filter((c) => c !== null)).toHaveLength(CARS);
    let best = Infinity;
    for (let k = 0; k < PASSES; k++) {
      const start = performance.now();
      build();
      best = Math.min(best, performance.now() - start);
    }
    console.info(`[race model budget] raceModelOf ${best.toFixed(3)} ms (target ≤ ${BUDGET_MS} ms)`);
    expect(best).toBeLessThanOrEqual(BUDGET_MS);
  }, 120_000);
});

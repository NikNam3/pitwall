// A stop onto a compound the race model holds no values for (simulator switch, group {C, D, T} fix round; review A8;
// C3): such a compound is `null` in every car's `CarModel.lap` and `wear` (no tyre role names it, C62c), and no builder
// offers it to a policy; a policy that still names one (a committed or saved plan, a hand-made one) is an expected
// problem, never an exception (C3). The forecast makes no stop onto it, as the one set rule drops a stop onto a compound
// without a set left (`followable`, spec §8.2): the car keeps its tyres, so its race is the policy's without that stop.
// Hand-built models (`start.ts`).
import { NOISE_COMPOUNDS, type NoiseCompound, type Policy, type StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceForecast } from '../../src/race-forecast/index.ts';
import { drawn, noStops, PLAIN, startingPoint } from './start.ts';

/** `start` with `compound` unheld: no car's model holds lap values or wear of it (review A8). */
function without(start: StartingPoint, compound: NoiseCompound): StartingPoint {
  const model = start.model!;
  return { ...start, model: { ...model, cars: model.cars.map((m) => (m === null ? null : { ...m, lap: { ...m.lap, [compound]: null }, wear: { ...m.wear, [compound]: null } })) } };
}

/** Three cars 2 s apart on mediums, the race's laps 5 to 15. */
const FIELD = (): StartingPoint =>
  startingPoint({ lap: 5, lapsTotal: 15, cars: [{ gapMs: 0, compound: 'medium' }, { gapMs: 2_000, compound: 'medium' }, { gapMs: 4_000, compound: 'medium' }] });

describe('race-forecast: a stop onto a compound the race model holds no values for (review A8; C3)', () => {
  for (const compound of NOISE_COMPOUNDS.filter((c) => c !== 'medium')) {
    it(`${compound} unheld: no throw; the stop onto it is not made, the car keeps its set (its race the policy's without that stop)`, () => {
      const start = without(FIELD(), compound);
      // car 1 stops onto the unheld compound on lap 8 and onto the medium on lap 11; the others stay out
      const policies: Policy[] = [{ stops: [] }, { stops: [{ lap: 8, compound }, { lap: 11, compound: 'medium' }] }, { stops: [] }];
      const kept: Policy[] = [{ stops: [] }, { stops: [{ lap: 11, compound: 'medium' }] }, { stops: [] }];
      for (const scenario of [PLAIN, drawn(1), drawn(2)]) {
        const run = () => raceForecast(start, policies, scenario, createRng(scenario.id));
        expect(run, `scenario ${scenario.id}`).not.toThrow();
        expect(run(), `scenario ${scenario.id}`).toEqual(raceForecast(start, kept, scenario, createRng(scenario.id)));
      }
      // a policy whose only stop is onto it races as staying out
      const only: Policy[] = [{ stops: [] }, { stops: [{ lap: 8, compound }] }, { stops: [] }];
      expect(raceForecast(start, only, PLAIN, createRng(0))).toEqual(raceForecast(start, noStops(3), PLAIN, createRng(0)));
    });
  }
});

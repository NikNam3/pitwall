// A stop onto a compound the race model holds no values for (the user's ruling 2026-12-12, answer (a); simulator switch
// Task TU2; C3). Ported from the group {C, D, T} fix round's test (review A8), whose rule (such a stop is not made, the
// car keeping its set) is deleted (C82): a type the race model holds no values for is missing data, and every caller
// answers `unknown('notReceived')` before a forecast runs (`notPlannedWhy`, `rivalCompounds` with `hasCompoundValues`).
// A policy that still stops a modelled car onto one is a caller's bug, so the forecast throws (C3: exception = bug).
// A compound without values that no policy stops onto changes nothing. Hand-built models (`start.ts`).
import { NOISE_COMPOUNDS, type NoiseCompound, type Policy, type StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceForecast } from '../../src/race-forecast/index.ts';
import { drawn, PLAIN, startingPoint } from './start.ts';

/** `start` with `compound` unheld: no car's model holds lap values or wear of it. */
function without(start: StartingPoint, compound: NoiseCompound): StartingPoint {
  const model = start.model!;
  return { ...start, model: { ...model, cars: model.cars.map((m) => (m === null ? null : { ...m, lap: { ...m.lap, [compound]: null }, wear: { ...m.wear, [compound]: null } })) } };
}

/** Three cars 2 s apart on mediums, the race's laps 5 to 15. */
const FIELD = (): StartingPoint =>
  startingPoint({ lap: 5, lapsTotal: 15, cars: [{ gapMs: 0, compound: 'medium' }, { gapMs: 2_000, compound: 'medium' }, { gapMs: 4_000, compound: 'medium' }] });

describe('race-forecast: a stop onto a compound the race model holds no values for is a caller\'s bug (user ruling 2026-12-12; C3)', () => {
  for (const compound of NOISE_COMPOUNDS.filter((c) => c !== 'medium')) {
    it(`${compound} without values: a policy stopping onto it throws; one stopping only onto held compounds races as with its values`, () => {
      const start = without(FIELD(), compound);
      // car 1 stops onto the compound without values on lap 8 and onto the medium on lap 11; the others stay out
      const onto: Policy[] = [{ stops: [] }, { stops: [{ lap: 8, compound }, { lap: 11, compound: 'medium' }] }, { stops: [] }];
      const held: Policy[] = [{ stops: [] }, { stops: [{ lap: 11, compound: 'medium' }] }, { stops: [] }];
      for (const scenario of [PLAIN, drawn(1), drawn(2)]) {
        expect(() => raceForecast(start, onto, scenario, createRng(scenario.id)), `scenario ${scenario.id}`).toThrow();
        // nobody stops onto it: the forecast is the one with its values
        expect(raceForecast(start, held, scenario, createRng(scenario.id)), `scenario ${scenario.id}`).toEqual(raceForecast(FIELD(), held, scenario, createRng(scenario.id)));
      }
    });
  }
});

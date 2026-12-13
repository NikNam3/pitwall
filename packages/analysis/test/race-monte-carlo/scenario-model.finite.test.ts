// A scenario's drawn race model holds finite values (simulator switch GM; C3: a value is a number or unknown, never an
// infinity; math §12, R93). Found at the group merge: once the refined values observe the session (its laps dry by its
// weather record, R19), the two-layer draw of `imperfection.distribution` gave a driver role's gamma shape of 1e129 and
// then Infinity, and the race forecast's gamma sampler (`gammaOf`) never accepted a try on an infinite shape: the Monte
// Carlo (and the score job's CRPS) never returned. The cause: the observation's sensitivities to the values it reads
// took a step of 1e-5 · max(1, |x|), not the read's own spread (math §8.1, R18), so near a lap whose ε crosses 0 they
// reached about 1e7 (simulator switch IM). The generator race's view records one dry weather record (`viewOf`), as a
// real session records its weather.
import { describe, expect, it } from 'vitest';
import { caseFrames, prepareScore } from '../../src/forecast-score/job.ts';
import { scenarioModel } from '../../src/race-monte-carlo/model.ts';
import { buildStartingPoint } from '../../src/shared/forecast-field/index.ts';
import { generated, leaderLapFrames, viewOf } from '../forecast-score/support.ts';

/** Every number in `x` that is not finite, by its path. */
function nonFinite(x: unknown, path: string, out: string[]): string[] {
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) out.push(path);
  } else if (x !== null && typeof x === 'object') {
    for (const [k, v] of Object.entries(x)) nonFinite(v, `${path}.${k}`, out);
  }
  return out;
}

const SCENARIOS = 50;

describe('race-monte-carlo: a scenario model on refined values that observe the session', () => {
  it('every drawn value of every scenario model is finite (C3)', () => {
    const race = generated();
    const view = viewOf(race);
    expect(view.history.weather.length, 'the session records its weather').toBeGreaterThan(0);
    const input = structuredClone(prepareScore(view));
    const frames = caseFrames(input);
    const frame = leaderLapFrames(race)[8] as number;
    const { view: asOf, outputs } = frames.at(frame, race.viewAt(frame).live.sessionTime);
    const start = buildStartingPoint(asOf, outputs);
    expect(start.known, 'the starting point is known').toBe(true);
    if (!start.known) return;
    expect(start.value.profileDraws, 'the starting point carries the draw inputs').toBeDefined();
    const found: string[] = [];
    for (let k = 0; k < SCENARIOS; k++) {
      const { model, drawn } = scenarioModel(start.value, 0, k);
      if (drawn) nonFinite(model, `scenario ${k}`, found);
    }
    expect(found, 'non-finite drawn values').toEqual([]);
  });
});

// The score job's race models hold finite values at every case frame (simulator switch IMX; C3: a value is a number or
// unknown, never an infinity; math §12, R93, R95). Found on `lap-time.test.ts`: a generated race of AI cars only, its
// imperfections near-constant (σ 200 ms, no mistakes), where the score job's CRPS never returned. From about lap 5 the
// two-layer draw of `imperfection.distribution` gave driver roles a gamma shape of Infinity (and 1e129 beside a scale
// of 1e-74), and the race forecast's gamma sampler never accepted a try on an infinite shape. The refined point values
// stay finite there; the drawn ones do not.
import { describe, expect, it } from 'vitest';
import { GENERATOR_DEFAULTS, type GeneratorParams } from '../../../../test-support/race-generator/index.ts';
import { FORECAST_SCORE_CONFIG } from '../../src/forecast-score/config.ts';
import { caseFrames } from '../../src/forecast-score/job.ts';
import { scenarioModel } from '../../src/race-monte-carlo/model.ts';
import { buildStartingPoint } from '../../src/shared/forecast-field/index.ts';
import { generated, inputAt, leaderLapFrames } from './support.ts';

/** The defaults' field, every car an AI car with σ 200 ms and no mistakes, one stop on lap 7 onto the hard, 14 laps. */
const PARAMS: GeneratorParams = {
  ...GENERATOR_DEFAULTS,
  laps: 14,
  field: GENERATOR_DEFAULTS.field.map((car) => ({ ...car, human: false, sigmaMs: 200, rho: 0.3, mistakeRate: 0, stops: [{ lap: 7, compound: 'hard' as const }] })),
};

/** Every number in `x` that is not finite, by its path. */
function nonFinite(x: unknown, path: string, out: string[]): string[] {
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) out.push(path);
  } else if (x !== null && typeof x === 'object') {
    for (const [k, v] of Object.entries(x)) nonFinite(v, `${path}.${k}`, out);
  }
  return out;
}

describe('forecast-score: the race models of a race of near-constant imperfections', () => {
  it('at every trigger frame the point model and every scenario model hold finite values (C3)', () => {
    const race = generated(PARAMS, 2);
    const frames = caseFrames(inputAt(race));
    const found: string[] = [];
    for (const frame of leaderLapFrames(race)) {
      const { view, outputs } = frames.at(frame, race.viewAt(frame).live.sessionTime);
      const start = buildStartingPoint(view, outputs);
      expect(start.known, `the starting point at frame ${frame}`).toBe(true);
      if (!start.known) continue;
      nonFinite(start.value.model, `frame ${frame}, point`, found);
      for (let k = 0; k < FORECAST_SCORE_CONFIG.defaults.crpsScenarios; k++) nonFinite(scenarioModel(start.value, 0, k).model, `frame ${frame}, scenario ${k}`, found);
    }
    expect(found, 'non-finite model values').toEqual([]);
  }, 120_000);
});

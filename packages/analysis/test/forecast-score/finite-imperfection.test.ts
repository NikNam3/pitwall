// The score job's race models hold finite values at every case frame (simulator switch IMX; C3: a value is a number or
// unknown, never an infinity; math §12, R93, R95). Found on `lap-time.test.ts`: a generated race of AI cars only, its
// imperfections near-constant (σ 200 ms, no mistakes), where the score job's CRPS never returned. From about lap 5 the
// two-layer draw of `imperfection.distribution` gave driver roles a gamma shape of Infinity (and 1e129 beside a scale
// of 1e-74), and the race forecast's gamma sampler never accepted a try on an infinite shape. The refined point values
// stay finite there; the drawn ones do not. Since IMX a drawn model lacking a car falls back to the point model
// (`drawn: false`); with the log-scale secants (R96) and levels (R97) every scenario is drawn (simulator switch LG).
import type { RaceModel } from '@pitwall/domain';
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

/** Per trigger frame: the starting point's race model and every scenario's (`scenarioModel`), built once for the file. */
type Models = { frame: number; known: boolean; point?: RaceModel; scenarios: { model: RaceModel; drawn: boolean }[] }[];

let models: Models | undefined;
const modelsOfRace = (): Models => {
  if (models !== undefined) return models;
  const race = generated(PARAMS, 2);
  const frames = caseFrames(inputAt(race));
  models = leaderLapFrames(race).map((frame) => {
    const { view, outputs } = frames.at(frame, race.viewAt(frame).live.sessionTime);
    const start = buildStartingPoint(view, outputs);
    if (!start.known) return { frame, known: false, scenarios: [] };
    const scenarios = Array.from({ length: FORECAST_SCORE_CONFIG.defaults.crpsScenarios }, (_, k) => scenarioModel(start.value, 0, k));
    return { frame, known: true, ...(start.value.model !== undefined && { point: start.value.model }), scenarios };
  });
  return models;
};

describe('forecast-score: the race models of a race of near-constant imperfections', () => {
  it('at every trigger frame the point model and every scenario model hold finite values (C3)', () => {
    const found: string[] = [];
    for (const m of modelsOfRace()) {
      expect(m.known, `the starting point at frame ${m.frame}`).toBe(true);
      if (!m.known) continue;
      nonFinite(m.point, `frame ${m.frame}, point`, found);
      m.scenarios.forEach((s, k) => nonFinite(s.model, `frame ${m.frame}, scenario ${k}`, found));
    }
    expect(found, 'non-finite model values').toEqual([]);
  }, 120_000);

  // R96, R97 (simulator switch LG): the drawn values stay finite and known, so no scenario falls back to the point model
  // (IMX Q-A a: a drawn model lacking a car the point model holds is the point model, `drawn: false`)
  it('at every trigger frame every scenario model is drawn and holds every car the point model holds', () => {
    const undrawn: string[] = [];
    let scenarios = 0;
    for (const m of modelsOfRace()) {
      expect(m.known, `the starting point at frame ${m.frame}`).toBe(true);
      if (!m.known || m.point === undefined) continue;
      const point = m.point;
      m.scenarios.forEach((s, k) => {
        scenarios += 1;
        const lacking = point.cars.flatMap((car, i) => (car !== null && s.model.cars[i] === null ? [i] : []));
        if (!s.drawn || lacking.length > 0) undrawn.push(`frame ${m.frame}, scenario ${k}${lacking.length > 0 ? ` (lacks cars ${lacking.join(', ')})` : ''}`);
      });
    }
    expect(scenarios, 'scenarios built').toBeGreaterThan(0);
    expect(undrawn, `${undrawn.length} of ${scenarios} scenario models not drawn`).toEqual([]);
  }, 120_000);
});

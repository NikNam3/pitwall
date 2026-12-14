// A case whose draws are unknown (simulator switch S2; review A24: no silent fallback; C3): when `scenarioModel` cannot
// draw a race (`drawn: false`: the starting point's `profileDraws` absent or unknown, or the drawn model unknown), the
// forecast case gets no samples from the point model in their place; it is counted in the report's `drawnUnknown`
// (each forecast case once: car, predict lap, horizon, basis), and its point forecast is scored as before. Here
// `scenarioModel` is made to report `drawn: false` for every scenario (the module mocked, switchable per run).
import type { ForecastScoreReport, ScoreCase } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { run, type ScoreInput } from '../../src/forecast-score/job.ts';
import type * as ModelModule from '../../src/race-monte-carlo/model.ts';
import { generated, inputAt } from './support.ts';

/** Whether `scenarioModel` reports every race undrawn (the point model, `drawn: false`). */
const undrawn = vi.hoisted(() => ({ on: false }));

vi.mock('../../src/race-monte-carlo/model.ts', async (original) => {
  const actual = await original<typeof ModelModule>();
  return {
    ...actual,
    scenarioModel: (...args: Parameters<typeof actual.scenarioModel>): ReturnType<typeof actual.scenarioModel> => {
      const [start] = args;
      if (undrawn.on && start.model !== undefined) return { model: start.model, drawn: false };
      return actual.scenarioModel(...args);
    },
  };
});

afterEach(() => {
  undrawn.on = false;
});

/** The report's count of cases whose draws were unknown (absent: 0). */
type WithDrawnUnknown = ForecastScoreReport & { drawnUnknown?: number };

const race = generated();

/** `input` scoring horizon 1 only, no CRPS, with `predictiveRaces` drawn races per case. */
const scoring = (input: ScoreInput, predictiveRaces: number): ScoreInput => ({
  ...input,
  config: { ...input.config, 'forecast-score': { ...input.config['forecast-score'], horizons: '1', crpsFirstLap: 1_000, predictiveRaces } },
});

/** Every forecast case of a report once (its lap time's case: car, predict lap, horizon, basis). */
const forecastCases = (report: ForecastScoreReport): { horizon: number; basis: string; c: ScoreCase }[] =>
  report.forecasts.flatMap((f) => f.lapTime.cases.map((c) => ({ horizon: f.horizon, basis: f.basis, c })));

/** Every forecast table's cases, without their samples. */
const pointCases = (report: ForecastScoreReport) =>
  report.forecasts.map((f) => [f.lapTime, f.position, f.baselinePosition].map((t) => t.cases.map(({ predictive: _p, ...c }) => c)));

describe('forecast-score: a case whose draws are unknown (S2; A24)', () => {
  it('is counted in drawnUnknown, gets no samples, and its point forecast is scored as before', () => {
    const input = inputAt(race);
    const drawn = run(scoring(input, 20), createRng(0)) as WithDrawnUnknown;
    undrawn.on = true;
    const unknownDraws = run(scoring(input, 20), createRng(0)) as WithDrawnUnknown;

    const cases = forecastCases(unknownDraws);
    expect(cases.length, 'the race has scored forecast cases').toBeGreaterThan(0);
    expect(unknownDraws.drawnUnknown, 'every forecast case counted once').toBe(new Set(cases.map(({ horizon, basis, c }) => `${c.carId}:${c.lap}:${horizon}:${basis}`)).size);
    for (const f of unknownDraws.forecasts) for (const c of [...f.lapTime.cases, ...f.position.cases]) expect(c.predictive, `h${f.horizon} car ${c.carId} lap ${c.lap}`).toBeUndefined();
    expect(unknownDraws.coverage).toEqual([]);
    expect(unknownDraws.pit).toEqual([]);
    // the point forecast as when the races are drawn
    expect(pointCases(unknownDraws)).toEqual(pointCases(drawn));
    expect(drawn.drawnUnknown ?? 0, 'drawn races: none counted').toBe(0);
  }, 240_000);

  it('predictiveRaces 0 draws nothing: none counted', () => {
    undrawn.on = true;
    const report = run(scoring(inputAt(race), 0), createRng(0)) as WithDrawnUnknown;
    expect(forecastCases(report).length).toBeGreaterThan(0);
    expect(report.drawnUnknown ?? 0).toBe(0);
  }, 240_000);
});

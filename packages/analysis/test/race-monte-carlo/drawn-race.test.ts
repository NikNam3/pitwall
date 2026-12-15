// One drawn race model per scenario (simulator switch Task C; math §12; reviews A13, A23, A24; C2, C43): the Monte Carlo
// draws the learned values once per scenario (`scenarioModel`: the two-layer draw from the `PURPOSE.profiles` sub-stream
// of the scenario's race index, built by `raceModelOf`) and every candidate policy of that scenario runs on that one
// model (`raceForecast`'s `opts.model`); another scenario draws another. Without the draw's inputs the race runs on the
// point model and says so (`drawn: false`, A24). A starting point without any model is a bug (C3). The starting point
// is snapshot-sized (`../race-forecast/snapshot.ts`: a 20-car race on the empty run snapshot, every key).
import type { ForecastResult, Policy, RaceModel, Scenario, StartingPoint } from '@pitwall/domain';
import { createRng, type Rng } from '@pitwall/engine/readers';
import { describe, expect, it, vi } from 'vitest';
import { raceForecast } from '../../src/race-forecast/index.ts';
import { scoreAll } from '../../src/race-monte-carlo/index.ts';
import { scenarioModel } from '../../src/race-monte-carlo/model.ts';
import { HUMAN_SLOT } from '../shared/race-model/support.ts';
import { snapshotStart } from '../race-forecast/snapshot.ts';
import { drawn, noStops, PLAIN } from '../race-forecast/start.ts';
import type * as Forecast from '../../src/race-forecast/index.ts';
import { mcInput, NO_STOP, stopAt } from './support.ts';

/** Every `raceForecast` call the Monte Carlo makes in this file: its scenario id and the model it was handed. */
const calls = vi.hoisted((): { id: number; model: RaceModel | undefined }[] => []);

vi.mock('../../src/race-forecast/index.ts', async (importOriginal) => {
  const real = await importOriginal<typeof Forecast>();
  return {
    ...real,
    raceForecast: (start: StartingPoint, policies: readonly Policy[], scenario: Scenario, rng: Rng, opts?: Parameters<typeof real.raceForecast>[4]): ForecastResult => {
      calls.push({ id: scenario.id, model: opts?.model });
      return real.raceForecast(start, policies, scenario, rng, opts);
    },
  };
});

/** Built once for the file (a snapshot-sized race model and its draw's inputs). */
let cached: StartingPoint | undefined;
const START = (): StartingPoint => (cached ??= snapshotStart({ lap: 10, lapsTotal: 30 }));

const AI_SLOT = 0;

describe('race-monte-carlo: one drawn model per scenario (math §12; review A13)', () => {
  it('same seed and scenario: the same model, drawn', () => {
    const a = scenarioModel(START(), 7, 3);
    const b = scenarioModel(START(), 7, 3);
    expect(a.drawn).toBe(true);
    expect(b.drawn).toBe(true);
    expect(b.model).toEqual(a.model);
  });

  it('another scenario: another model; another base seed: another model', () => {
    const a = JSON.stringify(scenarioModel(START(), 7, 3).model);
    expect(JSON.stringify(scenarioModel(START(), 7, 4).model)).not.toBe(a);
    expect(JSON.stringify(scenarioModel(START(), 8, 3).model)).not.toBe(a);
  });

  it('every candidate policy of a scenario runs on that scenario\'s one drawn model', { timeout: 120_000 }, () => {
    calls.length = 0;
    const input = mcInput(START(), { [AI_SLOT]: [NO_STOP, stopAt(18, 'hard'), stopAt(22, 'medium')] });
    scoreAll(input, createRng(5), 6);
    const byScenario = new Map<number, (RaceModel | undefined)[]>();
    for (const c of calls) byScenario.set(c.id, [...(byScenario.get(c.id) ?? []), c.model]);
    expect(byScenario.size).toBeGreaterThanOrEqual(6);
    for (const [id, models] of byScenario) {
      expect(models.length, `scenario ${id}: one forecast per candidate`).toBeGreaterThanOrEqual(3);
      for (const m of models) {
        expect(m, `scenario ${id}: a drawn model`).toBeDefined();
        expect(m, `scenario ${id}: the same model for every candidate`).toEqual(models[0]);
      }
    }
    const distinct = new Set([...byScenario.values()].map((ms) => JSON.stringify(ms[0])));
    expect(distinct.size, 'every scenario its own model').toBe(byScenario.size);
  });

  // the plan's row says 2 se; five series at 2 se would miss by chance alone about one fixed seed in five, so 3 se
  it('the drawn baseMs and offsets average to the point values within 3 se (additive terms only, A23)', { timeout: 120_000 }, () => {
    const start = START();
    const point = start.model!;
    const N = 1_000;
    const series: Record<string, { point: number; draws: number[] }> = {
      // T: a log-scale draw, moment-matched, so its mean is the point too (R93)
      'baseMs (AI car, medium)': { point: point.cars[AI_SLOT]!.lap.medium!.baseMs, draws: [] },
      'AI car offset (medium)': { point: point.cars[AI_SLOT]!.lap.medium!.car, draws: [] },
      'AI driver offset (medium)': { point: point.cars[AI_SLOT]!.lap.medium!.driver, draws: [] },
      'soft fresh offset (AI car)': { point: point.cars[AI_SLOT]!.lap.soft!.freshOffset, draws: [] },
      'human driver offset (medium)': { point: point.cars[HUMAN_SLOT]!.lap.medium!.driver, draws: [] },
    };
    for (let id = 1; id <= N; id++) {
      const { model, drawn: isDrawn } = scenarioModel(start, 11, id);
      expect(isDrawn).toBe(true);
      series['baseMs (AI car, medium)']!.draws.push(model.cars[AI_SLOT]!.lap.medium!.baseMs);
      series['AI car offset (medium)']!.draws.push(model.cars[AI_SLOT]!.lap.medium!.car);
      series['AI driver offset (medium)']!.draws.push(model.cars[AI_SLOT]!.lap.medium!.driver);
      series['soft fresh offset (AI car)']!.draws.push(model.cars[AI_SLOT]!.lap.soft!.freshOffset);
      series['human driver offset (medium)']!.draws.push(model.cars[HUMAN_SLOT]!.lap.medium!.driver);
    }
    for (const [name, { point: v, draws }] of Object.entries(series)) {
      const mean = draws.reduce((a, b) => a + b, 0) / N;
      const sd = Math.sqrt(draws.reduce((a, b) => a + (b - mean) ** 2, 0) / (N - 1));
      expect(Math.abs(mean - v), `${name}: mean ${mean} against the point ${v} (sd ${sd})`).toBeLessThanOrEqual(Math.max(3 * (sd / Math.sqrt(N)), 1e-12));
    }
  });
});

describe('race-monte-carlo: the point model without the draw\'s inputs (review A24)', () => {
  it('unknown profileDraws: scenarioModel gives the point model, drawn false', () => {
    const { profileDraws: _draws, ...rest } = START();
    const start: StartingPoint = rest;
    const s = scenarioModel(start, 7, 3);
    expect(s.drawn).toBe(false);
    expect(s.model).toEqual(start.model);
  });

  it('a forecast without opts.model runs on start.model and says it is not drawn', () => {
    const start = START();
    const r = raceForecast(start, noStops(start.cars), drawn(1), createRng(1));
    expect(r.drawn).toBe(false);
  });

  it('a forecast handed a scenario\'s drawn model runs on it: another model, another race', () => {
    const start = START();
    const a = raceForecast(start, noStops(start.cars), PLAIN, createRng(1), { model: scenarioModel(start, 7, 3).model });
    const b = raceForecast(start, noStops(start.cars), PLAIN, createRng(1), { model: scenarioModel(start, 7, 4).model });
    expect(Array.from(b.raceTimeMs)).not.toEqual(Array.from(a.raceTimeMs));
    const point = raceForecast(start, noStops(start.cars), PLAIN, createRng(1));
    expect(Array.from(a.raceTimeMs)).not.toEqual(Array.from(point.raceTimeMs));
  });

  it('a starting point without any model is a bug (C3): the forecast throws (the type forbids it since Task Y; the guard stays for untyped input)', () => {
    const { model: _model, ...rest } = START();
    expect(() => raceForecast(rest as unknown as StartingPoint, noStops(rest.cars), PLAIN, createRng(1))).toThrow();
  });
});

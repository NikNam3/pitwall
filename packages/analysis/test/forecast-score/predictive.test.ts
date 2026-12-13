// Predictive scoring (simulator switch S2; review A24; contract C2, C38, C47, C51): with `predictiveRaces` > 0 each
// forecast case runs that many drawn races (`scenarioModel`: one drawn race model per scenario) and sets
// `ScoreCase.predictive` (the actual's PIT, the central 50 % and 90 % intervals), so the report holds coverage and PIT
// rows for the forecast tables; with 0 (the default) no case has samples and the report none. The point forecast is
// scored as before either way, and the report is the same twice (C38). A generator race with the declared run
// snapshot (`withDeclaredProfiles`); behaviour, no number of today's output.
import type { ForecastScoreReport, ScoreCase } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { run, type ScoreInput } from '../../src/forecast-score/job.ts';
import { generated, inputAt } from './support.ts';

/** Computed once, on first use (a throw fails the test that asked, not the file). */
const once = <T>(f: () => T): (() => T) => {
  let v: { value: T } | undefined;
  return () => (v ??= { value: f() }).value;
};

const race = generated();

/** `input` scoring horizon 1 only, no CRPS (its first lap past the race), with `predictiveRaces` drawn races per case. */
const scoring = (input: ScoreInput, predictiveRaces: number): ScoreInput => ({
  ...input,
  config: { ...input.config, 'forecast-score': { ...input.config['forecast-score'], horizons: '1', crpsFirstLap: 1_000, predictiveRaces } },
});

const inputOnce = once(() => inputAt(race));
const pointOnce = once(() => run(scoring(inputOnce(), 0), createRng(0)));
const drawnOnce = once(() => run(scoring(inputOnce(), 20), createRng(0)));

/** The forecast tables of a report scored with samples: every forecast's lap time and position. */
const forecastTables = (report: ForecastScoreReport) => report.forecasts.flatMap((f) => [f.lapTime, f.position]);

/** Every scored case of a report: the experiments' and every forecast table's. */
const allCases = (report: ForecastScoreReport): ScoreCase[] => [
  ...(['rejoin', 'undercut', 'scStop'] as const).flatMap((k) => report.experiments[k].cases),
  ...report.forecasts.flatMap((f) => [...f.lapTime.cases, ...f.position.cases, ...f.baselinePosition.cases]),
];

/** A case without its samples. */
const pointOf = ({ predictive: _p, ...c }: ScoreCase): ScoreCase => c;

describe('forecast-score: predictiveRaces 20 (S2; A24)', () => {
  it('predictiveRaces 20: every forecast case has its predictive; coverage and PIT rows per forecast table', () => {
    const report = drawnOnce();
    const tables = forecastTables(report).filter((t) => t.cases.length > 0);
    expect(tables.length, 'the race has scored forecast cases').toBeGreaterThan(0);
    for (const t of tables) {
      for (const c of t.cases) {
        const p = c.predictive;
        expect(p, `${t.name} car ${c.carId} lap ${c.lap}: its samples`).toBeDefined();
        if (p === undefined) continue;
        expect(p.pit).toBeGreaterThanOrEqual(0);
        expect(p.pit).toBeLessThanOrEqual(1);
        // the 50 % interval inside the 90 % one
        expect(p.interval90[0]).toBeLessThanOrEqual(p.interval50[0]);
        expect(p.interval50[0]).toBeLessThanOrEqual(p.interval50[1]);
        expect(p.interval50[1]).toBeLessThanOrEqual(p.interval90[1]);
      }
      const coverage = report.coverage.filter((r) => r.row === t.name);
      expect(coverage.map((r) => r.level).sort(), `${t.name}: its coverage rows`).toEqual([0.5, 0.9]);
      for (const r of coverage) {
        expect(r.ai.n, `${t.name} ${r.level} ai`).toBe(t.cases.filter((c) => c.driver === 'ai').length);
        expect(r.human.n, `${t.name} ${r.level} human`).toBe(t.cases.filter((c) => c.driver === 'human').length);
      }
      const pit = report.pit.find((r) => r.row === t.name);
      expect(pit, `${t.name}: its PIT row`).toBeDefined();
      expect(pit!.bins.reduce((a, b) => a + b, 0)).toBe(t.cases.length);
    }
    // the drawn races differ: some lap time's 90 % interval has a width
    const lapTimes = report.forecasts.flatMap((f) => f.lapTime.cases);
    expect(lapTimes.some((c) => c.predictive !== undefined && c.predictive.interval90[1] > c.predictive.interval90[0])).toBe(true);
  }, 240_000);

  it('the point forecast is scored as with 0: every case equal but its samples', () => {
    const point = pointOnce();
    const drawn = drawnOnce();
    expect(allCases(drawn).map(pointOf)).toEqual(allCases(point));
    for (const k of ['rejoin', 'undercut', 'scStop'] as const) for (const c of drawn.experiments[k].cases) expect(c.predictive, `${k} car ${c.carId}`).toBeUndefined();
  }, 240_000);

  it('the report is the same twice (C38)', () => {
    expect(run(scoring(inputOnce(), 20), createRng(0))).toEqual(drawnOnce());
  }, 240_000);
});

describe('forecast-score: predictiveRaces 0 (the default)', () => {
  it('predictiveRaces 0: no case has samples, no coverage or PIT row', () => {
    const report = pointOnce();
    expect(forecastTables(report).some((t) => t.cases.length > 0), 'the race has scored forecast cases').toBe(true);
    for (const c of allCases(report)) expect(c.predictive).toBeUndefined();
    expect(report.coverage).toEqual([]);
    expect(report.pit).toEqual([]);
  }, 240_000);
});

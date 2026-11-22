// `forecast-score`'s breakdown (race-model Plan 1 Task F4; design §13, math §13; C26, C45): every sliced row (the
// rejoin, undercut and SC-stop experiments, every forecast's `lapTime` and `position`) split by the lap of the race,
// the laps since the car's last stop, its actual compound, its slot's driver name and whether the session was
// neutralised, each case sliced by only what was known at its predict frame; per row the coverage of the 50 % and
// 90 % intervals and the PIT histogram (10 bins) of the cases whose forecast has samples.
import { carId, type CaseSlices, type ForecastScoreReport, type ScoreCase, type ScoreTable, type SliceKey } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { naturalExperiments } from '../../src/forecast-score/experiments.ts';
import { forecastCases } from '../../src/forecast-score/forecasts.ts';
import { run } from '../../src/forecast-score/job.ts';
import {
  breakdownRows,
  coverageRows,
  lapOfRaceBucket,
  lapsSinceStopBucket,
  pitRow,
  slicesAt,
  summary,
} from '../../src/forecast-score/tables.ts';
import { CONFIG, frameAt, generated, inputAt, plannedRace, spacedField } from './support.ts';

const SLICES: readonly SliceKey[] = ['lapOfRace', 'lapsSinceStop', 'compound', 'driver', 'neutralised'];
/** The slot's driver names of the planned races here. */
const NAMES = ['VER', 'NOR', 'LEC', 'HAM'];
const AT = 0;

const DEFAULT_SLICES: CaseSlices = { lapOfRace: '6-15', lapsSinceStop: '3-5', compound: 'C3', driver: 'VER', neutralised: 'no' };

/** A synthetic scored case: `error` = actual − predicted. */
function scoreCase(over: Partial<Omit<ScoreCase, 'slices' | 'error'>> & { slices?: Partial<CaseSlices> } = {}): ScoreCase {
  const { slices, ...rest } = over;
  const c = { carId: carId(0), driver: 'ai' as const, lap: 8, predicted: 90_000, actual: 90_400, ...rest };
  return { ...c, error: c.actual - c.predicted, slices: { ...DEFAULT_SLICES, ...slices } };
}

describe('forecast-score breakdown: the buckets', () => {
  it('lap of race 1–5, 6–15, 16–30, 31+', () => {
    expect([1, 5, 6, 15, 16, 30, 31, 70].map(lapOfRaceBucket)).toEqual(['1-5', '1-5', '6-15', '6-15', '16-30', '16-30', '31+', '31+']);
  });

  it('laps since stop 0 (in-lap), 1 (out-lap), 2, 3–5, 6–15, 16+', () => {
    expect([0, 1, 2, 3, 5, 6, 15, 16, 40].map(lapsSinceStopBucket)).toEqual(['0', '1', '2', '3-5', '3-5', '6-15', '6-15', '16+', '16+']);
  });
});

describe('forecast-score breakdown: a case is sliced at its predict frame', () => {
  it('a rejoin on an out-lap lands in lapsSinceStop 1', () => {
    // Car 0 stops at the end of lap 5 (onto medium) and again at the end of lap 7 (onto hard): the second stop's rejoin
    // is predicted from its lap-6 record, its out-lap.
    const race = plannedRace({ laps: 20, cars: spacedField(4, 1_000, { 0: { stops: [{ lap: 5 }, { lap: 7, compound: 'hard' }] } }) });
    const rejoins = naturalExperiments(race.history, CONFIG).rejoin.filter((c) => c.carId === 0);
    const second = rejoins.find((c) => c.lap === 7)!;
    expect(second.predictFrame).toBe(race.lapOf(0, 6).frame);
    expect(slicesAt({ history: race.history }, carId(0), second.predictFrame, NAMES)).toEqual({
      lapOfRace: '6-15',
      lapsSinceStop: '1',
      compound: 'C2',
      driver: 'VER',
      neutralised: 'no',
    });
    // The first stop's rejoin is predicted from lap 4, four laps after the start, on the starting soft.
    const first = rejoins.find((c) => c.lap === 5)!;
    expect(slicesAt({ history: race.history }, carId(0), first.predictFrame, NAMES)).toEqual({
      lapOfRace: '1-5',
      lapsSinceStop: '3-5',
      compound: 'C3',
      driver: 'VER',
      neutralised: 'no',
    });
    // After the first stop's pit exit, before the out-lap ends, the newest lap is the in-lap: laps since stop 0.
    const afterExit = frameAt(race.completedAt(0, 5) + 20_000);
    expect(afterExit).toBeLessThan(race.lapOf(0, 6).frame);
    expect(slicesAt({ history: race.history }, carId(0), afterExit, NAMES).lapsSinceStop).toBe('0');
  });

  it("a slice uses the case's predict-frame state, not a later one", () => {
    // The same race with and without car 0's stop at the end of lap 9 (onto hard), and with a safety car from lap 10.
    const plain = plannedRace({ laps: 20, cars: spacedField(4, 1_000) });
    const stopLater = plannedRace({ laps: 20, cars: spacedField(4, 1_000, { 0: { stops: [{ lap: 9, compound: 'hard' }] } }) });
    const scLater = plannedRace({ laps: 20, cars: spacedField(4, 1_000), neutralisation: { fromMs: plain.completedAt(0, 10) - 30_000, toMs: plain.completedAt(0, 12) } });
    const frame = plain.lapOf(0, 8).frame;
    expect(stopLater.lapOf(0, 8).frame).toBe(frame);
    const expected: CaseSlices = { lapOfRace: '6-15', lapsSinceStop: '6-15', compound: 'C3', driver: 'VER', neutralised: 'no' };
    expect(slicesAt({ history: plain.history }, carId(0), frame, NAMES)).toEqual(expected);
    // The stop on lap 9 and the safety car after lap 9 come after the predict frame: no bucket changes.
    expect(slicesAt({ history: stopLater.history }, carId(0), frame, NAMES)).toEqual(expected);
    expect(slicesAt({ history: scLater.history }, carId(0), frame, NAMES)).toEqual(expected);
    // Car 0's forecast case of lap 7, horizon 1 (its horizon lap 8, before the in-lap) is the same case in both races
    // and is sliced the same: on the starting soft, no stop known.
    const caseOf = (history: typeof plain.history) => forecastCases(history, [1]).find((c) => c.carId === 0 && c.lap === 7)!;
    expect(caseOf(stopLater.history).predictFrame).toBe(caseOf(plain.history).predictFrame);
    expect(slicesAt({ history: stopLater.history }, carId(0), caseOf(stopLater.history).predictFrame, NAMES)).toEqual(
      slicesAt({ history: plain.history }, carId(0), caseOf(plain.history).predictFrame, NAMES),
    );
    // Under the safety car the slice is neutralised; after its end it is not.
    expect(slicesAt({ history: scLater.history }, carId(0), scLater.lapOf(0, 11).frame, NAMES).neutralised).toBe('yes');
    expect(slicesAt({ history: scLater.history }, carId(0), scLater.lapOf(0, 14).frame, NAMES).neutralised).toBe('no');
  });
});

describe('forecast-score breakdown: the rows', () => {
  it("slices sum to the row's n", () => {
    const cases = [
      scoreCase({ actual: 90_100 }),
      scoreCase({ actual: 89_700, slices: { compound: 'C2', lapsSinceStop: '1' } }),
      scoreCase({ actual: 90_900, slices: { compound: 'C2', lapOfRace: '16-30', neutralised: 'yes' } }),
      scoreCase({ carId: carId(1), actual: 90_000, slices: { driver: 'NOR', lapOfRace: '31+' } }),
      scoreCase({ carId: carId(2), driver: 'human', actual: 91_000, slices: { driver: 'LEC' } }),
      scoreCase({ carId: carId(2), driver: 'human', actual: 89_000, slices: { driver: 'LEC', compound: 'C1', lapsSinceStop: '16+' } }),
      scoreCase({ carId: carId(3), driver: 'human', actual: 90_250, slices: { driver: 'HAM', lapsSinceStop: '0' } }),
    ];
    const rows = breakdownRows('h1.wear.lapTime', 1, cases, AT);
    for (const r of rows) expect(r).toMatchObject({ row: 'h1.wear.lapTime', horizon: 1 });
    for (const slice of SLICES) {
      const of = rows.filter((r) => r.slice === slice);
      // one line per value the cases have, each line the summary of exactly the cases of that value
      expect(of.map((r) => r.value).sort(), slice).toEqual([...new Set(cases.map((c) => c.slices[slice]))].sort());
      expect(of.reduce((n, r) => n + r.ai.n, 0), slice).toBe(4);
      expect(of.reduce((n, r) => n + r.human.n, 0), slice).toBe(3);
      for (const r of of) {
        const ofValue = cases.filter((c) => c.slices[slice] === r.value);
        expect(r.ai, `${slice} ${r.value}`).toEqual(summary(ofValue.filter((c) => c.driver === 'ai'), AT));
        expect(r.human, `${slice} ${r.value}`).toEqual(summary(ofValue.filter((c) => c.driver === 'human'), AT));
      }
    }
    // the C2 line: two AI cases, errors −300 and +900
    const c2 = rows.find((r) => r.slice === 'compound' && r.value === 'C2')!;
    expect(c2.ai).toMatchObject({ n: 2, meanAbs: { known: true, value: 600 }, bias: { known: true, value: 300 } });
    expect(c2.human.n).toBe(0);
    // an experiment's row has no horizon; a row without cases has no line
    expect(breakdownRows('rejoin', null, cases, AT).every((r) => r.horizon === null)).toBe(true);
    expect(breakdownRows('scStop', null, [], AT)).toEqual([]);
  });

  it("the job's report: every sliced row's slices sum to its table's n, each case sliced", () => {
    // no CRPS: only the experiments and the point forecasts run
    const input = inputAt(generated());
    const report = run({ ...input, config: { ...input.config, 'forecast-score': { crpsFirstLap: 1_000 } } }, createRng(0));
    const sliced: { table: ScoreTable; horizon: number | null }[] = [
      ...(['rejoin', 'undercut', 'scStop'] as const).map((k) => ({ table: report.experiments[k], horizon: null })),
      ...report.forecasts.flatMap((f) => [{ table: f.lapTime, horizon: f.horizon }, { table: f.position, horizon: f.horizon }]),
    ];
    expect(sliced.some((s) => s.table.cases.length > 0)).toBe(true);
    for (const { table, horizon } of sliced) {
      for (const c of table.cases) for (const slice of SLICES) expect(typeof c.slices[slice], `${table.name} car ${c.carId} lap ${c.lap} ${slice}`).toBe('string');
      for (const slice of SLICES) {
        const of = report.breakdown.filter((r) => r.row === table.name && r.slice === slice);
        for (const r of of) expect(r.horizon, table.name).toBe(horizon);
        expect(of.reduce((n, r) => n + r.ai.n, 0), `${table.name} ${slice} ai`).toBe(table.ai.n);
        expect(of.reduce((n, r) => n + r.human.n, 0), `${table.name} ${slice} human`).toBe(table.human.n);
      }
    }
    // the baseline is not sliced
    const rowNames = new Set(sliced.map((s) => s.table.name));
    expect(report.breakdown.every((r) => rowNames.has(r.row))).toBe(true);
    // a PIT row only where a row's forecast has samples, its bins summing to those cases
    for (const p of report.pit) {
      const table = sliced.find((s) => s.table.name === p.row)!.table;
      expect(p.bins).toHaveLength(10);
      expect(p.bins.reduce((n, b) => n + b, 0), p.row).toBe(table.cases.filter((c) => c.predictive !== undefined).length);
    }
    expect(report.pit.every((p) => p.bins.some((b) => b > 0))).toBe(true);
    void (report satisfies ForecastScoreReport);
  });

  it('coverage counts a case inside its 50 % interval', () => {
    const predictive = { pit: 0.5, interval50: [4, 6] as const, interval90: [2, 8] as const };
    const cases = [
      // inside both intervals
      scoreCase({ predicted: 5, actual: 5, predictive }),
      // outside the 50 % interval, inside the 90 % one
      scoreCase({ predicted: 5, actual: 7, predictive: { ...predictive, pit: 0.85 } }),
      // a human case on the 50 % interval's lower bound (bounds count as inside)
      scoreCase({ driver: 'human', predicted: 5, actual: 4, predictive: { ...predictive, pit: 0.25 } }),
      // a human case outside both
      scoreCase({ driver: 'human', predicted: 5, actual: 9, predictive: { ...predictive, pit: 0.98 } }),
      // without samples: not counted
      scoreCase({ predicted: 5, actual: 5 }),
    ];
    expect(coverageRows('h3.wear.position', 3, cases)).toEqual([
      { row: 'h3.wear.position', horizon: 3, level: 0.5, ai: { n: 2, covered: 1 }, human: { n: 2, covered: 1 } },
      { row: 'h3.wear.position', horizon: 3, level: 0.9, ai: { n: 2, covered: 2 }, human: { n: 2, covered: 1 } },
    ]);
  });

  it('pit bins sum to n', () => {
    const at = (pit: number) => scoreCase({ predictive: { pit, interval50: [0, 1], interval90: [0, 1] } });
    const cases = [at(0), at(0.05), at(0.1), at(0.55), at(0.99), at(1), scoreCase({ driver: 'human' })];
    const row = pitRow('h5.age.position', cases)!;
    expect(row.row).toBe('h5.age.position');
    expect(row.bins).toEqual([2, 1, 0, 0, 0, 1, 0, 0, 0, 2]);
    // n: the cases with samples
    expect(row.bins.reduce((n, b) => n + b, 0)).toBe(6);
    // no case with samples: no histogram
    expect(pitRow('rejoin', [scoreCase(), scoreCase({ driver: 'human' })])).toBeUndefined();
  });
});

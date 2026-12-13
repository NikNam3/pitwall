// Value type of the `forecast-score` analysis (SP4.3a spec 7.1): the natural experiments and the plain forecasts scored against what happened, AI and human apart.
import type { CarId } from '../ids.ts';
import type { Known } from '../known.ts';

/**
 * The slices of the breakdown (race-model design §13, Plan 1 Task F4): the car's lap of the race, its laps since its
 * last stop, its actual compound, its slot's driver name, whether the session was neutralised.
 */
export type SliceKey = 'lapOfRace' | 'lapsSinceStop' | 'compound' | 'driver' | 'neutralised';

/**
 * A case's value of every slice, from only what was known at its predict frame (design §13): of the car's newest lap
 * record at that frame, `lapOfRace` its lap number's bucket (`1-5`, `6-15`, `16-30`, `31+`), `lapsSinceStop` the laps
 * since the car's last stop known then (`0` for an in-lap, `1` for an out-lap, `2`, `3-5`, `6-15`, `16+`; the race
 * start counts as a stop), `compound` the actual compound the car is on (`C3`, `inter`, …); `driver` the slot's driver
 * name; `neutralised` `yes` when an SC, VSC or red-flag span covers the frame, else `no`.
 */
export type CaseSlices = Record<SliceKey, string>;

/**
 * Where the forecast has samples: the PIT value of the actual (the forecast's probability of a value below it, ties
 * counted half; 0 … 1) and the forecast's central 50 % and 90 % intervals, `[low, high]`.
 */
export type Predictive = { pit: number; interval50: readonly [number, number]; interval90: readonly [number, number] };

/**
 * One scored case: the car, who drove it at the case's frame, the lap, predicted against actual, its slices (known at
 * its predict frame) and, where the forecast has samples, its predictive distribution's PIT and intervals.
 */
export type ScoreCase = {
  carId: CarId;
  driver: 'ai' | 'human';
  lap: number;
  predicted: number;
  actual: number;
  error: number;
  slices: CaseSlices;
  predictive?: Predictive;
};

/** One table: per driver type the number of cases, the mean absolute error and the bias, and every case. */
export type ScoreTable = {
  name: string;
  unit: 'ms' | 'places';
  ai: { n: number; meanAbs: Known<number>; bias: Known<number> };
  human: { n: number; meanAbs: Known<number>; bias: Known<number> };
  cases: ScoreCase[];
};

/** One driver type's summary of a table: its number of cases, its mean (absolute error; for the CRPS the mean score) and its bias. */
export type Summary = ScoreTable['ai'];

/**
 * One line of the breakdown: of the row (a table's name: `rejoin`, `undercut`, `scStop`, `h<h>.<basis>.lapTime`,
 * `h<h>.<basis>.position`) and its horizon (`null` for an experiment), the cases whose slice `slice` has `value`, per
 * driver type summarised. Each slice's values partition the row's cases.
 */
export type BreakdownRow = { row: string; horizon: number | null; slice: SliceKey; value: string; ai: Summary; human: Summary };

/** Of a row's cases that have samples, per driver type how many and how many lie inside the central interval of `level`. */
export type CoverageRow = {
  row: string;
  horizon: number | null;
  level: 0.5 | 0.9;
  ai: { n: number; covered: number };
  human: { n: number; covered: number };
};

/** The PIT histogram of a row's cases that have samples: 10 bins of width 0.1 (a PIT of 1 in the last). */
export type PitRow = { row: string; bins: number[] };

/**
 * `forecastScore.report`: the three experiments, and per horizon and basis the forecast's errors beside the baseline,
 * and the CRPS of the field's position pmf (the mean ranked probability score over whole places, SP4.3b spec §8.4);
 * the breakdown of every sliced row (the experiments, every forecast's `lapTime` and `position`), their coverage and,
 * where the forecast has samples, their PIT histograms (race-model Plan 1 Task F4).
 */
export type ForecastScoreReport = {
  experiments: { rejoin: ScoreTable; undercut: ScoreTable; scStop: ScoreTable };
  forecasts: {
    horizon: 1 | 3 | 5 | 10;
    basis: 'wear' | 'age';
    lapTime: ScoreTable;
    position: ScoreTable;
    baselinePosition: ScoreTable;
    crps: { ai: Summary; human: Summary };
    /**
     * Like for like (SP4.3b Task 27): on exactly the cases that have both a CRPS and a point score, the CRPS, the point
     * forecast's and the baseline's ("gaps stay") mean absolute position error; a point's CRPS is its absolute error.
     */
    sameCases: { crps: { ai: Summary; human: Summary }; position: { ai: Summary; human: Summary }; baseline: { ai: Summary; human: Summary } };
  }[];
  breakdown: BreakdownRow[];
  coverage: CoverageRow[];
  pit: PitRow[];
  /**
   * Cases left out because their predict frame lies before a later snapshot-chosen, basis-chosen or association decision
   * in the projection (simulator switch S1 ruling Q1 b: a job sees only the run inputs in force now, C39, C51). Absent: 0.
   */
  casesBeforeDecision?: number;
  /**
   * The forecast cases (car, predict lap, horizon, basis) scored with `predictiveRaces` > 0 whose drawn races were
   * unknown, any of their scenarios undrawn (A24; they carry no samples); absent = 0, as `casesBeforeDecision`.
   */
  drawnUnknown?: number;
};

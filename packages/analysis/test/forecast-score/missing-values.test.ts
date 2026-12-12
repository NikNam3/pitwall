// `forecast-score` and a tyre type the race model holds no values for (the user's ruling 2026-12-12, answer (a);
// simulator switch Task TU2; C3, C43, C62c): such a type is missing data, so a case whose forecast would need its values
// is `unknown('notReceived')` and left out of the score, as the unit leaves out its other unknown cases (a starting point
// it cannot build); never forecast with the type's stops silently dropped. A forecast table's (and the CRPS's) forecast
// needs a type when any rival may fit it there (`rivalCompounds`, the rivals' plain policies' compounds) and the race
// model holds no values of it for that rival (`hasCompoundValues`); a natural experiment's forecast needs a type when a
// modelled car's policy (its actual stops) stops onto it. With the type's values present the same cases are scored.
// The small generator race (every car stops medium → hard on laps 8 to 10): with the hard's tyre role taken out of the
// run snapshot's association (C62c: the run snapshot in force before an association decision names it), the race
// model holds no hard values; on the leader's lap 9 rivals still owe their stop onto the hard (their plain policy fits
// it), from lap 10 cars run on it (no starting point), and natural experiments around the stops have cars stop onto it.
import { ActualCompound, actualCompoundFromCode, ourCars, type FrameNumber, type SessionTime, type StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { FORECAST_SCORE_CONFIG } from '../../src/forecast-score/config.ts';
import { naturalExperiments, type Case } from '../../src/forecast-score/experiments.ts';
import { forecastCases, type ForecastCase, type Horizon } from '../../src/forecast-score/forecasts.ts';
import { caseFrames, run, type ScoreInput } from '../../src/forecast-score/job.ts';
import { hasCompoundValues } from '../../src/race-forecast/index.ts';
import { rivalCompounds } from '../../src/race-monte-carlo/index.ts';
import { buildStartingPoint } from '../../src/shared/forecast-field/index.ts';
import { CONFIG, generated, inputAt } from './support.ts';

const HORIZONS: readonly Horizon[] = [1, 3, 5, 10];
/**
 * Fewer CRPS scenarios than the default (the test checks which cases are scored, not the score); the CRPS predict laps
 * 9, 14 and 19: on lap 9 rivals still owe their stop onto the hard (`rival-stops` gives a stop ahead), and from lap 10
 * cars run on the hard.
 */
const SCORE_CONFIG = { ...FORECAST_SCORE_CONFIG.defaults, crpsScenarios: 20, crpsFirstLap: 9, crpsEveryLaps: 5 };

/** Computed once, on first use (a throw fails the test that asked, not the file). */
const once = <T>(f: () => T): (() => T) => {
  let v: { value: T } | undefined;
  return () => (v ??= { value: f() }).value;
};

/** `input` with the scoring config above. */
const scored = (input: ScoreInput): ScoreInput => ({ ...input, config: { ...input.config, [FORECAST_SCORE_CONFIG.key]: SCORE_CONFIG } }) as ScoreInput;

/** `input` with no tyre role for actual compound `compound` in its run snapshot's association (C62c). */
function withoutTyreRole(input: ScoreInput, compound: ActualCompound): ScoreInput {
  const profiles = input.profiles;
  if (!profiles.known) throw new Error(`withoutTyreRole: the input's profiles are unknown (${profiles.reason})`);
  const association = profiles.value.association;
  const tyre = Object.fromEntries(Object.entries(association.tyre).filter(([code]) => actualCompoundFromCode(Number(code)) !== compound));
  return { ...input, profiles: { ...profiles, value: { ...profiles.value, association: { ...association, tyre } } } } as ScoreInput;
}

/** The generator's hard (`test-support/race-generator/record.ts`): C1. */
const HARD = ActualCompound.C1;

const NAMED = once(() => scored(inputAt(generated())));
const UNNAMED = once(() => withoutTyreRole(NAMED(), HARD));
const NAMED_REPORT = once(() => run(structuredClone(NAMED()), createRng(0)));
const UNNAMED_REPORT = once(() => run(structuredClone(UNNAMED()), createRng(0)));

/** The starting point the job builds at a predict frame of `input` (its own as-of rebuild), per frame once. */
function startsOf(input: ScoreInput): (frame: FrameNumber, at: SessionTime) => StartingPoint | null {
  const frames = caseFrames(input);
  const memo = new Map<FrameNumber, StartingPoint | null>();
  return (frame, at) => {
    if (!memo.has(frame)) {
      const { view, outputs } = frames.at(frame, at);
      const start = buildStartingPoint(view, outputs);
      memo.set(frame, start.known ? start.value : null);
    }
    return memo.get(frame) ?? null;
  };
}
const UNNAMED_STARTS = once(() => startsOf(UNNAMED()));

/** Our cars of `input` (their policies are their actual stops, never a rival's plain policy). */
function oursOf(input: ScoreInput): ReadonlySet<number> {
  const f = input.fixed;
  return new Set(f.playerCar.known ? ourCars({ playerCar: f.playerCar.value, teammateCar: f.teammateCar.known ? f.teammateCar.value : undefined }) : []);
}

/** Whether a rival of `start` may fit a type the race model holds no values for it of. */
function rivalNeedsMissing(start: StartingPoint, ours: ReadonlySet<number>): boolean {
  for (let k = 0; k < start.cars; k++) {
    if (ours.has(k)) continue;
    if (rivalCompounds(start, k).some((c) => !hasCompoundValues(start.model, k, c))) return true;
  }
  return false;
}

/** Whether a modelled car's policy of `c` stops onto a type the race model holds no values for it of. */
function policyNeedsMissing(start: StartingPoint, c: Case): boolean {
  return c.policy.some((p, k) => start.model?.cars[k] != null && p.stops.some((s) => s.lap < start.lapsTotal && !hasCompoundValues(start.model, k, s.compound)));
}

const key = (car: number, lap: number, horizon: number, basis: string) => `${car}:${lap}:h${horizon}:${basis}`;
const caseKey = (c: ForecastCase) => key(c.carId, c.lap, c.horizon, c.basis);

/** The keys of every case of the forecast tables (position, lap time, baseline) of `report`. */
function scoredKeys(report: ReturnType<typeof run>): Set<string> {
  return new Set(report.forecasts.flatMap((f) => [f.position, f.lapTime, f.baselinePosition].flatMap((t) => t.cases.map((c) => key(c.carId, c.lap, f.horizon, f.basis)))));
}

/** The CRPS cases scored by `report`, over every table and driver type. */
const crpsCount = (report: ReturnType<typeof run>): number => report.forecasts.reduce((n, f) => n + f.crps.ai.n + f.crps.human.n, 0);

/** The forecast cases of the unnamed input whose starting point is known and has a rival needing the hard. */
const NEEDY = once((): ForecastCase[] => {
  const input = UNNAMED();
  const ours = oursOf(input);
  const starts = UNNAMED_STARTS();
  return forecastCases(input.history, HORIZONS, SCORE_CONFIG.minPredictLap).filter((c) => {
    const start = starts(c.predictFrame, c.predictAt);
    return start !== null && rivalNeedsMissing(start, ours);
  });
});

describe("forecast-score: a case needing a tyre type without values is unknown('notReceived'), not scored (user ruling 2026-12-12; C3)", { timeout: 120_000 }, () => {
  it('the precondition: on a predict lap before the rivals stop, the starting point is known, holds no hard values, and rivals may fit the hard', () => {
    const needy = NEEDY();
    expect(needy.length, 'forecast cases whose rivals may fit the hard').toBeGreaterThan(0);
    const first = needy[0]!;
    const start = UNNAMED_STARTS()(first.predictFrame, first.predictAt)!;
    for (let k = 0; k < start.cars; k++) if (start.model?.cars[k] != null) expect(hasCompoundValues(start.model, k, 'hard'), `car ${k}: no hard values`).toBe(false);
  });

  it('the forecast tables: a case whose rival may fit the hard is not scored; with the hard values present it is', () => {
    const needy = NEEDY().map(caseKey);
    const unnamed = scoredKeys(UNNAMED_REPORT());
    for (const k of needy) expect(unnamed.has(k), `case ${k} scored without hard values`).toBe(false);
    const named = scoredKeys(NAMED_REPORT());
    expect(needy.filter((k) => named.has(k)).length, 'the same cases scored with the hard values').toBeGreaterThan(0);
  });

  it('the CRPS: no predict lap whose rivals may fit the hard is scored; with the hard values present they are', () => {
    const input = UNNAMED();
    const ours = oursOf(input);
    const starts = UNNAMED_STARTS();
    const crpsLaps = forecastCases(input.history, HORIZONS, SCORE_CONFIG.crpsFirstLap).filter((c) => (c.lap - SCORE_CONFIG.crpsFirstLap) % SCORE_CONFIG.crpsEveryLaps === 0);
    const needy = crpsLaps.filter((c) => {
      const start = starts(c.predictFrame, c.predictAt);
      return start !== null && rivalNeedsMissing(start, ours);
    });
    expect(needy.length, 'CRPS cases whose rivals may fit the hard').toBeGreaterThan(0);
    // every CRPS predict lap here either needs the hard or has no starting point (the cars run on the hard)
    const scorable = crpsLaps.filter((c) => starts(c.predictFrame, c.predictAt) !== null && !needy.includes(c));
    expect(scorable, 'the precondition: no CRPS case without the hard').toEqual([]);
    expect(crpsCount(UNNAMED_REPORT())).toBe(0);
    expect(crpsCount(NAMED_REPORT())).toBeGreaterThan(0);
  });

  it("the natural experiments: a case whose policy stops a car onto the hard is not scored; with the hard values present it is", () => {
    const input = UNNAMED();
    const starts = UNNAMED_STARTS();
    const experiments = naturalExperiments(input.history, CONFIG, input.situation);
    const report = UNNAMED_REPORT();
    const named = NAMED_REPORT();
    let needing = 0;
    for (const kind of ['rejoin', 'undercut', 'scStop'] as const) {
      const keyOf = (c: { carId: number; lap: number }) => `${c.carId}:${c.lap}`;
      const needy = new Set(
        experiments[kind].filter((c) => {
          const start = starts(c.predictFrame, c.predictAt);
          return start !== null && policyNeedsMissing(start, c);
        }).map(keyOf),
      );
      needing += needy.size;
      for (const c of report.experiments[kind].cases) expect(needy.has(keyOf(c)), `${kind} case car ${c.carId} lap ${c.lap} scored without hard values`).toBe(false);
      if (needy.size > 0) expect(named.experiments[kind].cases.some((c) => needy.has(keyOf(c))), `${kind}: scored with the hard values`).toBe(true);
    }
    expect(needing, 'experiments whose policies stop onto the hard').toBeGreaterThan(0);
  });
});

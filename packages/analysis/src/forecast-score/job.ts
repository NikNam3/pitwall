// `forecast-score`'s job (C51; SP4.3a spec 7.1): `prepare` takes what the scoring needs from the view, structured-
// cloneable (the projection with its append frames, so `projectionAsOf` can cut it in the worker); `run` rebuilds the
// starting point at every case's frame (`forecast-field`: the projection cut, the forecast units run as of it, the
// build, as `startingPointAt` does; the forecast tables' policies are the rivals' plain policies on it), runs the plain
// forecast (`raceForecast`) and scores it against what happened. No state between runs (C31).
import { carDriverSpans, unknown } from '@pitwall/domain';
import type {
  CarId,
  ForecastScoreReport,
  ForecastTrace,
  FrameNumber,
  Known,
  MachineId,
  Policy,
  Scenario,
  ScoreCase,
  SessionTime,
  StartingPoint,
} from '@pitwall/domain';
import {
  asOfNow,
  projectionAsOf,
  situationAt,
  runAsOf,
  type AsOfView,
  type CalculatorId,
  type DeepReadonly,
  type EngineView,
  type Projection,
  type Rng,
  type Situation,
} from '@pitwall/engine/readers';
import { raceForecast } from '../race-forecast/index.ts';
import { fieldPositions } from '../race-monte-carlo/field.ts';
import type { FieldInput } from '../race-monte-carlo/types.ts';
import { RACE_INTERACTION_CONFIG } from '../race-interaction/config.ts';
import { buildStartingPoint, FORECAST_UNITS } from '../shared/forecast-field/index.ts';
import { leaderLapAt } from '../gaps/index.ts';
import { neutralisationKind, neutralisedSpans, isClosed } from '../shared/neutralised.ts';
import { ourCars } from '@pitwall/domain';
import { mcSettingsFrom } from '../shared/strategy-input/settings.ts';
import { FORECAST_SCORE_CONFIG } from './config.ts';
import { crpsSummary, rankedProbabilityScore } from './crps.ts';
import { actualStops, naturalExperiments, type Case, type ForecastScoreConfig } from './experiments.ts';
import { forecastCases, forecastPolicies, HORIZONS, type ForecastCase, type Horizon } from './forecasts.ts';
import { raceLaps } from './laps.ts';
import { breakdownRows, coverageRows, pitRow, scored, scoreTable, slicer, summary } from './tables.ts';

/**
 * The job's input: the projection (its `appendedAt` included) and the open spans now, the run's fixed inputs, and the
 * session's values an as-of view needs (`fixed`, with `setsNow` and `weatherNow` null: a past frame has none, R17), and
 * each slot's driver name by car slot (the breakdown's `driver` slice, race-model Plan 1 Task F4).
 */
export type ScoreInput = {
  history: Projection;
  situation: Situation;
  config: EngineView['config'];
  priors: EngineView['priors'];
  drivers: EngineView['drivers'];
  track: EngineView['track'];
  basis: EngineView['basis'];
  fixed: AsOfView['fixed'];
  names: string[];
};

/** What the job rebuilds as of one case frame (simulator switch S1): the as-of view there and every output as of it. */
export type CaseFrame = { view: AsOfView; outputs: ReadonlyMap<CalculatorId, unknown> };

/**
 * The job's as-of rebuild over one input (simulator switch S1; user B1 a; reviews N3, N4; C39, C51): `ROUND_AS_OF`'s
 * outputs computed once (on the input's run snapshot and basis, the ones in force now), and per case frame the rest of
 * `REFINED_AS_OF` and `FORECAST_UNITS` through `runAsOf`, seeded with them; nothing carried from one frame to another.
 */
export type CaseFrames = { rounds: ReadonlyMap<CalculatorId, unknown>; at(frame: FrameNumber, time: SessionTime): CaseFrame };

/** Type-only stub of the test phase (simulator switch S1): the implement phase defines it. */
export declare function caseFrames(input: ScoreInput): CaseFrames;

/** The sub-machines whose spans the job reads (its declared `spans:<machine>` reads, C41). */
export const SCORE_MACHINES: readonly MachineId[] = ['car-driver', 'session-phase-race', 'weekend-phase', 'car-status', 'compound-rule'];

/** The fact lists the job reads (`miniSectors` is the change tag of `crossings`); the others stay empty. */
const SCORE_LISTS = ['laps', 'stints', 'pitStops', 'crossings', 'events', 'decisions'] as const;

/**
 * The job's input from the view (`FORECAST_SCORE_JOB.prepare`): plain data only, no getters, no functions. Each list is
 * a copy of the projection's (its entries are facts, never changed, C24), so the engine's later appends never reach
 * an input already prepared.
 */
export function prepareScore(view: EngineView): ScoreInput {
  const h = view.history as DeepReadonly<Projection>;
  const spans: Record<MachineId, unknown[]> = {};
  const open: Record<MachineId, unknown[]> = {};
  for (const m of SCORE_MACHINES) {
    const closed = h.spans[m];
    if (closed !== undefined) spans[m] = [...closed];
    const now = view.situation.byMachine[m];
    if (now !== undefined) open[m] = [...now];
  }
  // the append frames of the declared lists and sub-machines only (C41: another list's are an undeclared read)
  const appendedAt: Record<string, FrameNumber[]> = {};
  for (const list of [...SCORE_LISTS, ...SCORE_MACHINES.map((m) => `spans:${m}`)]) {
    const frames = h.appendedAt?.[list];
    if (frames !== undefined) appendedAt[list] = [...(frames as readonly FrameNumber[])];
  }
  const lists = Object.fromEntries(SCORE_LISTS.map((list) => [list, [...(h[list] as readonly unknown[])]]));
  const history = { ...lists, penalties: [], clock: [], weather: [], grid: [], spans, appendedAt } as unknown as Projection;
  const fixed = asOfNow(view).fixed;
  return {
    history,
    situation: { weekendPhase: view.situation.weekendPhase, byMachine: open } as Situation,
    config: view.config,
    priors: view.priors,
    drivers: view.drivers,
    track: view.track,
    basis: view.basis,
    names: namesOf(view),
    fixed: { totalLaps: fixed.totalLaps, playerCar: fixed.playerCar, teammateCar: fixed.teammateCar, aiDifficulty: fixed.aiDifficulty, safetyCar: fixed.safetyCar, raceLength: fixed.raceLength, carKeys: fixed.carKeys, session: fixed.session, equalCars: fixed.equalCars, setsNow: null, weatherNow: null },
  };
}

/** Each slot's driver name, by car slot (`identity`); a slot without a car has none (`''`). */
function namesOf(view: EngineView): string[] {
  const names: string[] = [];
  for (const car of view.live.cars) names[car.id] = car.identity.name;
  return Array.from(names, (n) => n ?? '');
}

/** The horizons of the config (`horizons`, comma-separated), those the report has a table for. */
function horizonsOf(config: ForecastScoreConfig): Horizon[] {
  const given = new Set(String(config.horizons).split(',').map((s) => Number(s.trim())));
  return HORIZONS.filter((h) => given.has(h));
}

/** A starting point as of a frame (it carries `rival-stops`' plans of the rivals, SP4.3c O9). */
type Built = { start: Known<StartingPoint> };

/**
 * The scoreboard over `input` (runs in a worker). The plain forecast draws nothing, so `rng` is unused in 4.3a and the
 * report is deterministic. Each table splits its cases AI and human by the car's `car-driver` span at the case's
 * predict frame (membership, C26); a case's `lap` is its predict lap (rejoin, undercut, SC stop: the stop lap; a
 * forecast: L).
 */
export function run(input: ScoreInput, rng: Rng): ForecastScoreReport {
  const { history, situation } = input;
  const config = { ...FORECAST_SCORE_CONFIG.defaults, ...input.config[FORECAST_SCORE_CONFIG.key] } as ForecastScoreConfig;
  const race = raceLaps(history);
  let at: SessionTime = 0;
  for (const l of history.laps) at = Math.max(at, l.completedAt);

  // no run snapshot reaches the job yet (C62a; race-model Plan 2): its as-of units read none
  const base: AsOfView = { ...input, profiles: unknown('notApplicable'), frame: 'now', at, outputs: new Map() };
  // within this run only: the cases predicted on one frame share its build
  const builds = new Map<FrameNumber, Built>();
  const buildAt = (frame: FrameNumber, time: SessionTime): Built => {
    let b = builds.get(frame);
    if (b === undefined) {
      const cut = projectionAsOf({ history, situation }, frame);
      const asOf: AsOfView = { ...base, history: cut.history, situation: cut.situation, frame, at: time };
      const outputs = runAsOf(FORECAST_UNITS, asOf);
      b = { start: buildStartingPoint(asOf, outputs) };
      builds.set(frame, b);
    }
    return b;
  };
  // who drove each car at a frame: its car-driver span covering the frame (membership, C26), once per frame
  const source = { history, situation };
  const humansAt = new Map<FrameNumber, Set<CarId>>();
  const driverAt = (frame: FrameNumber, car: CarId): ScoreCase['driver'] => {
    let humans = humansAt.get(frame);
    if (humans === undefined) {
      humans = new Set();
      for (const span of situationAt(source, frame)[carDriverSpans.machine] ?? []) if (span.kind === 'human' && span.carId !== undefined) humans.add(span.carId);
      humansAt.set(frame, humans);
    }
    return humans.has(car) ? 'human' : 'ai';
  };

  // the actual SC and VSC periods (an experiment's scenario: it isolates the stop, every other event as it happened)
  const periods = neutralisedSpans(history, situation).filter((s) => neutralisationKind(s) !== 'red');
  const scenarioFrom = (frame: FrameNumber, lapsTotal: number): Scenario => ({
    id: 0,
    plain: true,
    neutralisations: periods
      .filter((s) => !isClosed(s) || s.endFrame > frame)
      .map((s) => ({
        kind: neutralisationKind(s) === 'VSC' ? ('vsc' as const) : ('sc' as const),
        fromLap: leaderLapAt(history.laps, s.startFrame),
        toLap: isClosed(s) ? leaderLapAt(history.laps, s.endFrame - 1) : lapsTotal,
      })),
  });
  // what was known of a car at a case's predict frame (design §13): its slices
  const sliceAt = slicer(source, input.names);
  const traceAt = (trace: ForecastTrace | undefined, lap: number) => trace?.find((e) => e.lap === lap);

  // the natural experiments: each its own forecast, every car on its actual stops (P7)
  const experiment = (c: Case): ScoreCase | undefined => {
    const { start } = buildAt(c.predictFrame, c.predictAt);
    if (!start.known) return undefined;
    const sp = start.value;
    const result = raceForecast(sp, c.policy, scenarioFrom(c.predictFrame, sp.lapsTotal), rng, { trace: true, toLap: c.targetLap });
    const entry = traceAt(result.trace, c.targetLap);
    const car = c.carId;
    if (entry === undefined || (entry.position[car] ?? 0) === 0) return undefined;
    let predicted: number;
    if (c.otherCarId === undefined) predicted = entry.position[car] as number;
    else {
      const o = c.otherCarId;
      if ((entry.position[o] ?? 0) === 0) return undefined;
      const startGap = (sp.gapMs[o] ?? 0) - (sp.gapMs[car] ?? 0);
      predicted = Math.round((entry.gapMs[o] as number) - (entry.gapMs[car] as number) - startGap);
    }
    return scored({ carId: car, driver: driverAt(c.predictFrame, car), lap: c.lap, predicted, actual: c.measure(history), slices: sliceAt(car, c.predictFrame) });
  };
  const experiments = naturalExperiments(history, { ...config, closeGapMs: RACE_INTERACTION_CONFIG.read(input).closeGapMs }, situation);
  const scoreAll = (cases: readonly Case[]) => cases.flatMap((c) => experiment(c) ?? []);

  // the plain forecasts: one forecast per leader lap, rivals on rival-stops' windows, our cars on their actual stops
  const horizons = horizonsOf(config);
  const byLap = new Map<number, ForecastCase[]>();
  for (const c of forecastCases(history, horizons, config.minPredictLap)) {
    const of = byLap.get(c.lap);
    if (of === undefined) byLap.set(c.lap, [c]);
    else of.push(c);
  }
  type Scored = { c: ForecastCase; lapTime: ScoreCase; position: ScoreCase; baseline: ScoreCase };
  const forecasts: Scored[] = [];
  const fixed = input.fixed;
  const ours = fixed.playerCar.known ? ourCars({ playerCar: fixed.playerCar.value, teammateCar: fixed.teammateCar.known ? fixed.teammateCar.value : undefined }) : [];
  for (const [lap, cases] of byLap) {
    const first = cases[0] as ForecastCase;
    const { start } = buildAt(first.predictFrame, first.predictAt);
    if (!start.known) continue;
    const sp = start.value;
    const policies: Policy[] = forecastPolicies(sp);
    if (ours.length > 0) {
      const actual = actualStops(history, race, first.predictFrame, sp.cars);
      for (const car of ours) if (car < sp.cars) policies[car] = actual[car] as Policy;
    }
    const toLap = lap + Math.max(...cases.map((c) => c.horizon));
    const result = raceForecast(sp, policies, { id: 0, plain: true, neutralisations: [] }, rng, { trace: true, toLap });
    for (const c of cases) {
      // no stop of the car's own forecast policy in L…L+h before the race's last lap (SP4.3b Task 11g): the baseline
      // never predicts a stop, and stop timing is scored by the experiments
      const own = policies[c.carId]?.stops ?? [];
      if (own.some((s) => lap <= s.lap && s.lap <= lap + c.horizon && s.lap < sp.lapsTotal)) continue;
      const entry = traceAt(result.trace, c.targetLap);
      const position = entry?.position[c.carId] ?? 0;
      if (entry === undefined || position === 0) continue;
      const common = { carId: c.carId, driver: driverAt(c.predictFrame, c.carId), lap, slices: sliceAt(c.carId, c.predictFrame) };
      forecasts.push({
        c,
        lapTime: scored({ ...common, predicted: entry.lapTimeMs[c.carId] as number, actual: c.actualLapTimeMs }),
        position: scored({ ...common, predicted: position, actual: c.actualPosition }),
        baseline: scored({ ...common, predicted: c.baselinePosition, actual: c.actualPosition }),
      });
    }
  }

  // the CRPS (SP4.3b spec §8.4): one `fieldPositions` run per predict lap (every `crpsEveryLaps` from `crpsFirstLap`)
  // over the plain plans, at the laps predict lap + each horizon, with a zero hazard (a scored case holds no SC or VSC
  // lap, F1), the rivals' rule from `strategy`'s config; each case scores its car's pmf at its target lap
  const { rivalRules } = mcSettingsFrom(input.config);
  const crpsByLap = new Map<number, ForecastCase[]>();
  for (const c of forecastCases(history, horizons, config.crpsFirstLap)) {
    if ((c.lap - config.crpsFirstLap) % config.crpsEveryLaps !== 0) continue;
    const of = crpsByLap.get(c.lap);
    if (of === undefined) crpsByLap.set(c.lap, [c]);
    else of.push(c);
  }
  const crpsScores: { c: ForecastCase; driver: ScoreCase['driver']; score: number }[] = [];
  for (const [lap, cases] of crpsByLap) {
    const first = cases[0] as ForecastCase;
    const { start } = buildAt(first.predictFrame, first.predictAt);
    if (!start.known) continue;
    const sp = start.value;
    const policies: Policy[] = forecastPolicies(sp);
    if (ours.length > 0) {
      const actual = actualStops(history, race, first.predictFrame, sp.cars);
      for (const car of ours) if (car < sp.cars) policies[car] = actual[car] as Policy;
    }
    const plans: FieldInput['plans'] = {};
    policies.forEach((p, car) => (plans[car as CarId] = p));
    const n = Math.max(0, sp.lapsTotal - sp.lap + 1);
    const hazard: FieldInput['hazard'] = { byLap: new Float64Array(n), vscByLap: new Float64Array(n), scDur: Float64Array.of(1), vscDur: Float64Array.of(1), active: null };
    const laps = horizons.map((h) => lap + h).filter((l) => l <= sp.lapsTotal);
    const result = fieldPositions({ start: sp, plans, hazard, rivalRules, scenarios: config.crpsScenarios, laps }, rng);
    for (const c of cases) {
      const pmf = result.positionPmf[c.carId]?.[laps.indexOf(c.targetLap)];
      if (pmf === undefined) continue;
      crpsScores.push({ c, driver: driverAt(c.predictFrame, c.carId), score: rankedProbabilityScore(pmf, c.actualPosition) });
    }
  }
  const crpsOf = (horizon: Horizon, basis: ForecastCase['basis'], driver: ScoreCase['driver']) =>
    crpsSummary(crpsScores.filter((s) => s.c.horizon === horizon && s.c.basis === basis && s.driver === driver).map((s) => s.score), at);

  // like for like (SP4.3b1 Task 27): the cases with both a CRPS and a point score, matched by car, predict lap, horizon
  // and basis; per driver type the CRPS, the point forecast's and the baseline's mean absolute position error
  const caseKey = (c: ForecastCase) => `${c.carId}:${c.lap}:${c.horizon}:${c.basis}`;
  const crpsByKey = new Map(crpsScores.map((s) => [caseKey(s.c), s.score]));
  const sameCasesOf = (of: readonly Scored[]): ForecastScoreReport['forecasts'][number]['sameCases'] => {
    const shared = of.filter((f) => crpsByKey.has(caseKey(f.c)));
    const ofDriver = (driver: ScoreCase['driver']) => shared.filter((f) => f.position.driver === driver);
    const crps = (driver: ScoreCase['driver']) => crpsSummary(ofDriver(driver).map((f) => crpsByKey.get(caseKey(f.c)) as number), at);
    return {
      crps: { ai: crps('ai'), human: crps('human') },
      position: { ai: summary(ofDriver('ai').map((f) => f.position), at), human: summary(ofDriver('human').map((f) => f.position), at) },
      baseline: { ai: summary(ofDriver('ai').map((f) => f.baseline), at), human: summary(ofDriver('human').map((f) => f.baseline), at) },
    };
  };

  const experimentTables: ForecastScoreReport['experiments'] = {
    rejoin: scoreTable('rejoin', 'places', scoreAll(experiments.rejoin), at),
    undercut: scoreTable('undercut', 'ms', scoreAll(experiments.undercut), at),
    scStop: scoreTable('scStop', 'ms', scoreAll(experiments.scStop), at),
  };
  const forecastTables: ForecastScoreReport['forecasts'] = horizons.flatMap((horizon) =>
    (['wear', 'age'] as const).map((basis) => {
      const of = forecasts.filter((f) => f.c.horizon === horizon && f.c.basis === basis);
      const name = `h${horizon}.${basis}`;
      return {
        horizon,
        basis,
        lapTime: scoreTable(`${name}.lapTime`, 'ms', of.map((f) => f.lapTime), at),
        position: scoreTable(`${name}.position`, 'places', of.map((f) => f.position), at),
        baselinePosition: scoreTable(`${name}.baselinePosition`, 'places', of.map((f) => f.baseline), at),
        crps: { ai: crpsOf(horizon, basis, 'ai'), human: crpsOf(horizon, basis, 'human') },
        sameCases: sameCasesOf(of),
      };
    }),
  );

  // the breakdown (race-model Plan 1 Task F4): the experiments and every forecast's lap time and position, not the
  // baseline; each row's coverage and PIT histogram where its forecast has samples
  const sliced = [
    ...(['rejoin', 'undercut', 'scStop'] as const).map((k) => ({ table: experimentTables[k], horizon: null })),
    ...forecastTables.flatMap((f) => [
      { table: f.lapTime, horizon: f.horizon },
      { table: f.position, horizon: f.horizon },
    ]),
  ];
  return {
    experiments: experimentTables,
    forecasts: forecastTables,
    breakdown: sliced.flatMap(({ table, horizon }) => breakdownRows(table.name, horizon, table.cases, at)),
    coverage: sliced.flatMap(({ table, horizon }) => coverageRows(table.name, horizon, table.cases)),
    pit: sliced.flatMap(({ table }) => pitRow(table.name, table.cases) ?? []),
  };
}

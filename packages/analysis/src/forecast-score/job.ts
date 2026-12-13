// `forecast-score`'s job (C51; SP4.3a spec 7.1; simulator switch S1): `prepare` takes what the scoring needs from the
// view, structured-cloneable (the projection's declared lists and span machines with their append frames, so
// `projectionAsOf` can cut it in the worker, the run snapshot and basis in force now, the session's fixed values); `run`
// rebuilds every case frame's as-of view and outputs (`caseFrames`: the round outputs once per input, per frame the rest
// of the refined values and the forecast units, `runAsOf`), builds the starting point there (`forecast-field`; the
// forecast tables' policies are the rivals' plain policies on it), runs the plain forecast (`raceForecast`) and scores
// it against what happened; with `predictiveRaces` > 0 each forecast case also over that many drawn races (S2, A24). A
// case whose forecast needs values of a tyre type the race model holds none of
// (`needsMissingValues`) is `unknown('notReceived')`, not scored (the user's ruling 2026-12-12; C3). No state between
// runs (C31).
import { carDriverSpans, unknown } from '@pitwall/domain';
import type {
  CarId,
  DecisionRecord,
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
  type AsOfUnit,
  type AsOfView,
  type CalculatorId,
  type Dependency,
  type DeepReadonly,
  type EngineView,
  type Projection,
  type Rng,
  type Situation,
} from '@pitwall/engine/readers';
import { raceForecast } from '../race-forecast/index.ts';
import { fieldPositions } from '../race-monte-carlo/field.ts';
import { scenarioModel } from '../race-monte-carlo/model.ts';
import type { FieldInput } from '../race-monte-carlo/types.ts';
import { RACE_INTERACTION_CONFIG } from '../race-interaction/config.ts';
import { buildStartingPoint, FORECAST_UNITS } from '../shared/forecast-field/index.ts';
import { setsAsOf } from '../shared/model-values/index.ts';
import { REFINED_AS_OF, refinedAsOfReads, ROUND_AS_OF } from '../shared/refine/as-of.ts';
import { leaderLapAt } from '../gaps/index.ts';
import { neutralisationKind, neutralisedSpans, isClosed } from '../shared/neutralised.ts';
import { ourCars } from '@pitwall/domain';
import { mcSettingsFrom } from '../shared/strategy-input/settings.ts';
import { FORECAST_SCORE_CONFIG } from './config.ts';
import { crpsSummary, rankedProbabilityScore } from './crps.ts';
import { actualStops, naturalExperiments, type Case, type ForecastScoreConfig } from './experiments.ts';
import { forecastCases, forecastPolicies, HORIZONS, needsMissingValues, type ForecastCase, type Horizon } from './forecasts.ts';
import { raceLaps } from './laps.ts';
import { breakdownRows, coverageRows, pitRow, predictiveOf, scored, scoreTable, slicer, summary } from './tables.ts';

/**
 * The job's input: the projection's declared lists and span machines (their `appendedAt` included) and their open spans
 * now, the run's fixed inputs, the run snapshot and basis in force now (C39, C51: the view's; supervisor ruling Q1 b),
 * the session's values an as-of view needs (`fixed`, with `setsNow` and `weatherNow` null: each case frame takes its
 * sets from the cut projection, `setsAsOf`; a past frame has no weather now, R17), and each slot's driver name by car
 * slot (the breakdown's `driver` slice, race-model Plan 1 Task F4). No old priors or linked drivers (simulator switch
 * S2): the forecast reads the run snapshot only.
 */
export type ScoreInput = {
  history: Projection;
  situation: Situation;
  config: EngineView['config'];
  profiles: EngineView['profiles'];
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

/** The round units of `REFINED_AS_OF` (the shared unit objects, ruling Q2 a): frame-independent, run once per input. */
const ROUND_UNITS: readonly AsOfUnit[] = REFINED_AS_OF.filter((u) => ROUND_AS_OF.includes(u.id));

/** What each case frame runs: the forecast units (which hold `REFINED_AS_OF`'s shared unit objects, Task D) without the round ones. */
const FRAME_UNITS: readonly AsOfUnit[] = FORECAST_UNITS.filter((u) => !ROUND_AS_OF.includes(u.id));

/**
 * The job's as-of rebuild over `input` (see `CaseFrames`). The as-of view of a case frame: the input's projection cut
 * there (`projectionAsOf`), the race clock then, the run snapshot, basis and config of the input (in force now), the
 * session's fixed values with the sets each car held as of the frame (`setsAsOf` of the cut projection's laps; S1 Q2,
 * ruled at S2) and no weather now (a past frame has none, R17). No old priors or linked drivers (S2): the run snapshot only.
 */
export function caseFrames(input: ScoreInput): CaseFrames {
  const { history, situation } = input;
  let now: SessionTime = 0;
  for (const l of history.laps) now = Math.max(now, l.completedAt);
  const asOfView = (h: Projection, s: Situation, frame: FrameNumber | 'now', at: SessionTime, fixed: AsOfView['fixed'], outputs: ReadonlyMap<CalculatorId, unknown>): AsOfView => ({
    config: input.config,
    priors: unknown('notApplicable'),
    drivers: [],
    profiles: input.profiles,
    track: input.track,
    basis: input.basis,
    fixed,
    history: h,
    situation: s,
    frame,
    at,
    outputs,
  });
  const rounds = runAsOf(ROUND_UNITS, asOfView(history, situation, 'now', now, input.fixed, new Map()));
  return {
    rounds,
    at(frame, time) {
      const cut = projectionAsOf({ history, situation }, frame);
      const view = asOfView(cut.history, cut.situation, frame, time, { ...input.fixed, setsNow: setsAsOf(cut.history.laps) }, rounds);
      const outputs = runAsOf(FRAME_UNITS, view);
      return { view: { ...view, outputs }, outputs };
    },
  };
}

/** The run-input decisions (C62, C62a, C62c, C76): a case predicted before the newest one reads inputs no longer in the view. */
const RUN_INPUT_DECISIONS: ReadonlySet<DecisionRecord['kind']> = new Set(['basisChosen', 'snapshotChosen', 'association']);

/** The frame of the projection's newest run-input decision, or none (ruling Q1 b). */
function newestRunInputDecision(history: Projection): FrameNumber | undefined {
  let frame: FrameNumber | undefined;
  for (const d of history.decisions) if (RUN_INPUT_DECISIONS.has(d.kind) && (frame === undefined || d.frame > frame)) frame = d.frame;
  return frame;
}

/** The change tag of a projection list (C40): its own name, but `crossings`, whose tag is `miniSectors`. */
const tagOfList = (list: string): string => (list === 'crossings' ? 'miniSectors' : list);

/** The sub-machines the job's own code reads (who drove, the neutralised periods, the weekend phase). */
const OWN_MACHINES: readonly MachineId[] = ['car-driver', 'session-phase-race', 'weekend-phase'];

/**
 * The job's reads (C41): the lists, live areas and span machines it and the forecast units read, and every list and span
 * machine the refined values as of a frame read (`refinedAsOfReads`). Not `drivers` (simulator switch S2): the job
 * hands its as-of views no linked drivers, the run snapshot only.
 */
export const SCORE_READS: Dependency[] = (() => {
  const own: Dependency[] = ['laps', 'stints', 'pitStops', 'miniSectors', 'events', 'decisions', 'session', 'identity', ...OWN_MACHINES.map((m) => `spans:${m}` as Dependency)];
  const units = [...FORECAST_UNITS.flatMap((u) => u.reads), ...refinedAsOfReads].filter((r): r is Exclude<Dependency, object> => typeof r === 'string' && r !== 'drivers');
  return [...new Set<Dependency>([...own, ...units])];
})();

/** The sub-machines whose spans the job reads (its declared `spans:<machine>` reads, C41). */
export const SCORE_MACHINES: readonly MachineId[] = SCORE_READS.flatMap((r) => (typeof r === 'string' && r.startsWith('spans:') ? [r.slice('spans:'.length)] : []));

/** The declared tags among `SCORE_READS`. */
const SCORE_TAGS: ReadonlySet<string> = new Set(SCORE_READS.filter((r) => typeof r === 'string'));

/**
 * The job's input from the view (`FORECAST_SCORE_JOB.prepare`): plain data only, no getters, no functions. Each list is
 * a copy of the projection's (its entries are facts, never changed, C24), so the engine's later appends never reach
 * an input already prepared. A list the job does not declare stays empty (C41).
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
  // the declared lists and their append frames only (C41: another list's are an undeclared read)
  const lists: Record<string, unknown[]> = {};
  const appendedAt: Record<string, FrameNumber[]> = {};
  const copyFrames = (key: string): void => {
    const frames = h.appendedAt?.[key];
    if (frames !== undefined) appendedAt[key] = [...(frames as readonly FrameNumber[])];
  };
  for (const list of Object.keys(h)) {
    if (list === 'spans' || list === 'appendedAt') continue;
    const declared = SCORE_TAGS.has(tagOfList(list));
    lists[list] = declared ? [...((h as unknown as Record<string, readonly unknown[]>)[list] ?? [])] : [];
    if (declared) copyFrames(list);
  }
  for (const m of SCORE_MACHINES) copyFrames(`spans:${m}`);
  const history = { ...lists, spans, appendedAt } as unknown as Projection;
  const fixed = asOfNow(view).fixed;
  return {
    history,
    situation: { weekendPhase: view.situation.weekendPhase, byMachine: open } as Situation,
    config: view.config,
    profiles: view.profiles,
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
 * The scoreboard over `input` (runs in a worker). The plain forecast draws nothing; the CRPS and, with `predictiveRaces`
 * > 0, each forecast case's drawn races (`predictiveSamples`, after every point score) draw from `rng`, so the report
 * is the same for the same generator (C2, C38). A case with any undrawn race carries no samples and is counted in
 * `drawnUnknown` (A24). Each table splits its cases AI and human by the car's `car-driver` span at the case's
 * predict frame (membership, C26); a case's `lap` is its predict lap (rejoin, undercut, SC stop: the stop lap; a
 * forecast: L).
 */
export function run(input: ScoreInput, rng: Rng): ForecastScoreReport {
  const { history, situation } = input;
  const config = { ...FORECAST_SCORE_CONFIG.defaults, ...input.config[FORECAST_SCORE_CONFIG.key] } as ForecastScoreConfig;
  const race = raceLaps(history);
  let at: SessionTime = 0;
  for (const l of history.laps) at = Math.max(at, l.completedAt);

  // the round outputs once per input (N4); each case frame's view and outputs rebuilt as of it (C39, C51)
  const frames = caseFrames(input);
  // within this run only: the cases predicted on one frame share its build
  const builds = new Map<FrameNumber, Built>();
  const buildAt = (frame: FrameNumber, time: SessionTime): Built => {
    let b = builds.get(frame);
    if (b === undefined) {
      const { view, outputs } = frames.at(frame, time);
      b = { start: buildStartingPoint(view, outputs) };
      builds.set(frame, b);
    }
    return b;
  };
  // a case predicted before the newest run-input decision reads inputs the view no longer holds (C3; ruling Q1 b): it
  // is left out, and counted where it would otherwise have been scored (ruling Q1 a)
  const decided = newestRunInputDecision(history);
  const inForce = (predictFrame: FrameNumber): boolean => decided === undefined || predictFrame >= decided;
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
    // every car on its actual stops: a stop onto a type without values is `unknown('notReceived')`, not scored (C3)
    if (needsMissingValues(sp, c.policy, () => false)) return undefined;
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
  let leftOut = 0;
  const scoreAll = (cases: readonly Case[]): ScoreCase[] =>
    cases.flatMap((c) => {
      const s = experiment(c);
      if (s === undefined) return [];
      if (inForce(c.predictFrame)) return [s];
      leftOut++;
      return [];
    });

  // the plain forecasts: one forecast per leader lap, rivals on rival-stops' windows, our cars on their actual stops
  const horizons = horizonsOf(config);
  const byLap = new Map<number, ForecastCase[]>();
  for (const c of forecastCases(history, horizons, config.minPredictLap)) {
    const of = byLap.get(c.lap);
    if (of === undefined) byLap.set(c.lap, [c]);
    else of.push(c);
  }
  type Scored = { c: ForecastCase; lapTime: ScoreCase; position: ScoreCase; baseline: ScoreCase };
  const allForecasts: Scored[] = [];
  // per predict lap its forecast's inputs and scored cases: the drawn races (`predictiveRaces`) run the same forecast
  type Group = { sp: StartingPoint; policies: Policy[]; toLap: number; scored: Scored[] };
  const groups: Group[] = [];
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
    // the rivals on their plain policies, our cars on their actual stops: a forecast needing a type without values is
    // `unknown('notReceived')`, its cases not scored (the user's ruling 2026-12-12; C3)
    if (needsMissingValues(sp, policies, (k) => !ours.includes(k as CarId))) continue;
    const toLap = lap + Math.max(...cases.map((c) => c.horizon));
    const result = raceForecast(sp, policies, { id: 0, plain: true, neutralisations: [] }, rng, { trace: true, toLap });
    const group: Group = { sp, policies, toLap, scored: [] };
    groups.push(group);
    for (const c of cases) {
      // no stop of the car's own forecast policy in L…L+h before the race's last lap (SP4.3b Task 11g): the baseline
      // never predicts a stop, and stop timing is scored by the experiments
      const own = policies[c.carId]?.stops ?? [];
      if (own.some((s) => lap <= s.lap && s.lap <= lap + c.horizon && s.lap < sp.lapsTotal)) continue;
      const entry = traceAt(result.trace, c.targetLap);
      const position = entry?.position[c.carId] ?? 0;
      if (entry === undefined || position === 0) continue;
      const common = { carId: c.carId, driver: driverAt(c.predictFrame, c.carId), lap, slices: sliceAt(c.carId, c.predictFrame) };
      const s: Scored = {
        c,
        lapTime: scored({ ...common, predicted: entry.lapTimeMs[c.carId] as number, actual: c.actualLapTimeMs }),
        position: scored({ ...common, predicted: position, actual: c.actualPosition }),
        baseline: scored({ ...common, predicted: c.baselinePosition, actual: c.actualPosition }),
      };
      allForecasts.push(s);
      group.scored.push(s);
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
  const allCrps: { c: ForecastCase; driver: ScoreCase['driver']; score: number }[] = [];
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
    // the cars with sets on their plans (`fieldPositions`), every other one drawn as a rival: a run needing a type
    // without values is `unknown('notReceived')`, its cases not scored (the user's ruling 2026-12-12; C3)
    if (needsMissingValues(sp, policies, (k) => sp.sets[k as CarId] === undefined)) continue;
    const plans: FieldInput['plans'] = {};
    policies.forEach((p, car) => (plans[car as CarId] = p));
    const n = Math.max(0, sp.lapsTotal - sp.lap + 1);
    const hazard: FieldInput['hazard'] = { byLap: new Float64Array(n), vscByLap: new Float64Array(n), scDur: Float64Array.of(1), vscDur: Float64Array.of(1), active: null };
    const laps = horizons.map((h) => lap + h).filter((l) => l <= sp.lapsTotal);
    const result = fieldPositions({ start: sp, plans, hazard, rivalRules, scenarios: config.crpsScenarios, laps }, rng);
    for (const c of cases) {
      const pmf = result.positionPmf[c.carId]?.[laps.indexOf(c.targetLap)];
      if (pmf === undefined) continue;
      allCrps.push({ c, driver: driverAt(c.predictFrame, c.carId), score: rankedProbabilityScore(pmf, c.actualPosition) });
    }
  }

  // a forecast case (by car, predict lap, horizon and basis) scored by a point forecast or the CRPS before the newest
  // run-input decision is left out and counted once (ruling Q1 a, b)
  const caseKey = (c: ForecastCase) => `${c.carId}:${c.lap}:${c.horizon}:${c.basis}`;
  leftOut += new Set([...allForecasts, ...allCrps].flatMap((s) => (inForce(s.c.predictFrame) ? [] : [caseKey(s.c)]))).size;
  const forecasts = allForecasts.filter((f) => inForce(f.c.predictFrame));
  const crpsScores = allCrps.filter((s) => inForce(s.c.predictFrame));
  const crpsOf = (horizon: Horizon, basis: ForecastCase['basis'], driver: ScoreCase['driver']) =>
    crpsSummary(crpsScores.filter((s) => s.c.horizon === horizon && s.c.basis === basis && s.driver === driver).map((s) => s.score), at);

  // like for like (SP4.3b1 Task 27): the cases with both a CRPS and a point score, matched by car, predict lap, horizon
  // and basis; per driver type the CRPS, the point forecast's and the baseline's mean absolute position error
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
  // the drawn races, after every point score (the generator's other draws as with none): each forecast case's samples
  const drawnUnknown = new Set<string>();
  if (config.predictiveRaces > 0) {
    for (const g of groups) {
      const scoredNow = g.scored.filter((s) => inForce(s.c.predictFrame));
      if (scoredNow.length === 0) continue;
      const samples = predictiveSamples(g.sp, g.policies, g.toLap, scoredNow.map((s) => s.c), config.predictiveRaces, rng);
      scoredNow.forEach((s, i) => {
        const of = samples?.[i];
        if (samples === undefined) drawnUnknown.add(caseKey(s.c));
        else if (of !== undefined) {
          s.lapTime.predictive = predictiveOf(of.lapTimeMs, s.lapTime.actual);
          s.position.predictive = predictiveOf(of.position, s.position.actual);
        }
      });
    }
  }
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
    ...(leftOut > 0 && { casesBeforeDecision: leftOut }),
    ...(drawnUnknown.size > 0 && { drawnUnknown: drawnUnknown.size }),
  };
}

/** One forecast case's samples over the drawn races: its car's lap time and position at its target lap in each. */
type CaseSamples = { lapTimeMs: number[]; position: number[] };

/**
 * The forecast of `sp` under `policies` to `toLap` run on `races` drawn races (review A24; C2, C50): race `i` the
 * scenario `i` with no neutralisation (as the point forecast), its lap draws and its drawn race model (`scenarioModel`),
 * under one base seed from `rng`. Per case of `cases`, its car's lap time and position at the case's target lap in each
 * race it still runs then. `undefined` when any race is undrawn (A24: never a point model in a drawn one's place).
 */
function predictiveSamples(sp: StartingPoint, policies: readonly Policy[], toLap: number, cases: readonly ForecastCase[], races: number, rng: Rng): (CaseSamples | undefined)[] | undefined {
  const base = rng.int(0, 2_147_483_647);
  const forecastRng: Rng = { next: () => 0, int: () => base };
  const out = cases.map((): CaseSamples => ({ lapTimeMs: [], position: [] }));
  for (let i = 0; i < races; i++) {
    const { model, drawn } = scenarioModel(sp, base, i);
    if (!drawn) return undefined;
    const result = raceForecast(sp, policies, { id: i, plain: false, neutralisations: [] }, forecastRng, { trace: true, toLap, model });
    cases.forEach((c, k) => {
      const entry = result.trace?.find((e) => e.lap === c.targetLap);
      const position = entry?.position[c.carId] ?? 0;
      if (entry === undefined || position === 0) return;
      const of = out[k] as CaseSamples;
      of.lapTimeMs.push(entry.lapTimeMs[c.carId] as number);
      of.position.push(position);
    });
  }
  return out.map((of) => (of.position.length > 0 ? of : undefined));
}

// The DP's input from the strategy input (SP4.3b spec §6, §8.1; moved from `strategy/job.ts`, SP4.3b2 Task 6; SP4.3c
// Task 19): the field the job plans (our cars not planned modelled like rivals), `race-hazard`'s tables per lap, the
// weather worlds (`weather-paths`' `weatherWorlds`, `strategy-dp`'s config `worlds`, O3b), per world the plain
// forecast's road and the traffic cost of a rejoin per lap, and the starting point's point race model with its build
// context (every lap, tyre, fuel and stop value the DP reads; math §12, A12 a, simulator switch Task E); and per car of
// ours its SC/VSC reaction table from its heaviest world's solve (SP4.3d spec §5.2), which every job that builds a Monte
// Carlo input passes. Pure (C2).
import { NOISE_COMPOUNDS, type CarId, type NoiseCompound, type Policy, type RaceHazard, type Scenario, type StartingPoint } from '@pitwall/domain';
import { createRng, type Rng } from '@pitwall/engine/readers';
import { hasCompoundValues, raceForecast, rejoinOnRoad, startLapOf } from '../../race-forecast/index.ts';
import { rivalCompounds, rivalPlainPolicy, type McInput, type Reactions } from '../../race-monte-carlo/index.ts';
import { rejoinLossMs } from '../../stop-cost/index.ts';
import { heaviest, reactionTable, solveWorld, STRATEGY_DP_CONFIG, type DpInput, type DpSolution, type DpWorld, type ReactionTable } from '../../strategy-dp/index.ts';
import { weatherPath, weatherWorlds, type WeatherLap, type WeatherWorld } from '../../weather-paths/index.ts';
import { configOf } from '../config-of.ts';
import type { StrategyInput } from './input.ts';
import { newSetsOf } from './sets-used.ts';
import { strategyConfigOf } from './settings.ts';

type Hazard = McInput['hazard'];

/**
 * Why the job does not plan car `car`, or `null` when it does: by the behaviour table, running, in the field, with its
 * sets and its race model known and a lap left to plan (C3: a car without a model is not planned, review A8); and with
 * the values of every compound its plans and its forecast may need (`valuesMissing`).
 */
export function notPlannedWhy(input: StrategyInput, start: StartingPoint, car: CarId): 'notApplicable' | 'insufficientData' | 'notReceived' | null {
  const applicable = input.planned.includes(car) && car < start.cars && start.retired[car] !== 1 && startLapOf(start, car) <= start.lapsTotal;
  if (!applicable) return 'notApplicable';
  if (start.sets[car] === undefined || modelOf(start, car) === null) return 'insufficientData';
  return valuesMissing(start, car) ? 'notReceived' : null;
}

/**
 * Whether car `car`'s plans or their forecast need values of a tyre type the race model holds none of (no tyre role
 * names it yet; the user's ruling 2026-12-12, answer (a); C3): a set of it the car holds (the best plan might use it),
 * or a compound any other car may fit as a rival (`rivalCompounds`: our other car is one wherever a call models it like
 * a rival). Holding a set is the sets' fact; this checks values only, and its answer is `unknown('notReceived')`.
 */
function valuesMissing(start: StartingPoint, car: CarId): boolean {
  const model = start.model;
  if ((start.sets[car] ?? []).some((s) => !hasCompoundValues(model, car, s.compound))) return true;
  for (let k = 0; k < start.cars; k++) {
    if (k === car) continue;
    if (rivalCompounds(start, k).some((c) => !hasCompoundValues(model, k, c))) return true;
  }
  return false;
}

/** Car `car`'s point model in the starting point, `null` where it holds none. */
const modelOf = (start: StartingPoint, car: CarId) => start.model?.cars[car] ?? null;

/** The field the job plans: the starting point with only the planned cars' sets (a car of ours not planned is modelled like a rival). */
export function plannedField(start: StartingPoint, planned: Iterable<CarId>): StartingPoint {
  const sets: StartingPoint['sets'] = {};
  for (const car of planned) sets[car] = start.sets[car] ?? [];
  return { ...start, sets };
}

/** `race-hazard`'s tables per lap from the leader's lap (index 0 = `start.lap`); without them, no neutralisation drawn. */
export function hazardOf(start: Pick<StartingPoint, 'lap' | 'lapsTotal'>, hazard: RaceHazard): Hazard {
  const n = Math.max(0, start.lapsTotal - start.lap + 1);
  const byLap = new Float64Array(n);
  const vscByLap = new Float64Array(n);
  if (!hazard.known) return { byLap, vscByLap, scDur: Float64Array.of(1), vscDur: Float64Array.of(1), active: null };
  const h = hazard.value;
  for (const entry of h.byLap) {
    const i = entry.lap - start.lap;
    if (i < 0 || i >= n) continue;
    byLap[i] = entry.sc;
    vscByLap[i] = entry.vsc;
  }
  const active = h.active === null ? null : { condition: h.active.condition, remaining: Float64Array.from(h.active.remainingLaps) };
  return { byLap, vscByLap, scDur: Float64Array.from(h.durationLaps.sc), vscDur: Float64Array.from(h.durationLaps.vsc), active };
}

/** The plain forecast's road: per lap from `start.lap` each car's gap to the leader at that lap's line (0 = retired). */
export type PlainRoad = Map<number, { gapMs: Float64Array; position: Int8Array }>;

/**
 * The plain forecast's road in a weather world (`weather`, laps from `start.lap`; `null`: the starting point's wetness on
 * every lap); it draws one seed from `rng`, which a plain scenario's noise never reads.
 */
export function plainRoad(start: StartingPoint, rng: Rng, weather: readonly WeatherLap[] | null = null): PlainRoad {
  const ours = new Set(Object.keys(start.sets).map(Number));
  // the rivals on their plain policy in the world (race-monte-carlo's one rival policy, O9); our cars without a stop
  const policies: Policy[] = Array.from({ length: start.cars }, (_, k): Policy => (ours.has(k) ? { stops: [] } : rivalPlainPolicy(start, k, weather)));
  const scenario: Scenario = { id: 0, plain: true, neutralisations: [] };
  if (weather !== null) scenario.wetnessByLap = Float64Array.from(weather, (w) => w.wetnessMs);
  const result = raceForecast(start, policies, scenario, rng, { trace: true });
  return new Map((result.trace ?? []).map((t) => [t.lap, { gapMs: t.gapMs, position: t.position }]));
}

/** One weather world with the plain forecast's road in it. */
export type RoadWorld = WeatherWorld & { road: PlainRoad };

/**
 * The field's weather worlds for the DP (`weatherWorlds(field, worlds)`, O3b), each with its plain road; one road draw
 * from `rng` per world. One world (no rain between the quantiles, or no forecast): its road without a weather world, at
 * the starting point's wetness.
 */
export function roadWorlds(field: StartingPoint, rng: Rng, worlds: number): RoadWorld[] {
  const all = weatherWorlds(field, worlds);
  return all.map((w) => ({ ...w, road: plainRoad(field, rng, all.length > 1 ? weatherPath(field, w.u) : null) }));
}

/**
 * Per lap from `fromLap` the traffic cost of a rejoin at its end: the shortfall to `trafficGapMs` of each car ahead
 * within it. The rejoin time is `race-forecast`'s `rejoinOnRoad` with the loss to pit exit of the car's green stop
 * (`rejoinLossMs`: lane loss + its role's mean stationary time; review B14).
 */
function trafficOf(start: StartingPoint, road: PlainRoad, car: CarId, fromLap: number, trafficGapMs: number): Float64Array {
  const out = new Float64Array(start.lapsTotal - fromLap + 1);
  const model = modelOf(start, car);
  if (model === null) throw new Error(`dp-input: car ${car} has no race model`);
  const costMs = rejoinLossMs(model.stop.green);
  for (let i = 0; i < out.length; i++) {
    const line = road.get(fromLap + i);
    if (line === undefined || (line.position[car] ?? 0) === 0) continue;
    const retired = Uint8Array.from(line.position, (p) => (p === 0 ? 1 : 0));
    const { rejoinMs: rejoin } = rejoinOnRoad({ timeMs: line.gapMs, retired }, car, costMs, start.interaction.minGapMs);
    let cost = 0;
    for (let k = 0; k < start.cars; k++) {
      if (k === car || (line.position[k] ?? 0) === 0) continue;
      const d = rejoin - (line.gapMs[k] ?? 0);
      if (d >= 0 && d < trafficGapMs) cost += trafficGapMs - d;
    }
    out[i] = cost;
  }
  return out;
}

/**
 * The DP's input for car `car` of the planned field `field` from its lap on (spec §6), the hazard and the worlds with
 * their roads given: the field's point race model and its build context, and of the car's state only what the model
 * does not hold (compound, set age, mean wear, fuel). A grid start (the field's `start` set) carries the standing
 * start on race laps 1 and 2 (R82; supervisor ruling Q2 a). A field without a race model is a caller's bug (C3: the job
 * plans no such car, `notPlannedWhy`).
 */
export function dpInputOn(field: StartingPoint, car: CarId, hazard: Hazard, worlds: readonly RoadWorld[], trafficGapMs: number): DpInput {
  const { model, context } = field;
  if (model === undefined || context === undefined) throw new Error(`dp-input: car ${car}'s starting point holds no race model`);
  const fromLap = startLapOf(field, car);
  const n = field.lapsTotal - fromLap + 1;
  const shifted = (a: Float64Array): Float64Array => Float64Array.from({ length: n }, (_, i) => a[fromLap + i - field.lap] ?? 0);
  // new sets only (spec §6, K5), counted by the one set rule (`newSetsOf`, C43): the DP's free start takes one of them
  const sets = newSetsOf(field, car);
  const dpWorlds: DpWorld[] = worlds.map((w) => ({ u: w.u, weight: w.weight, wetnessByLap: shifted(w.path), trafficMsByLap: trafficOf(field, w.road, car, fromLap, trafficGapMs) }));
  const compound = NOISE_COMPOUNDS[field.compound[car] ?? 1] ?? 'medium';
  return {
    car,
    // the grid start's free compound (SP4.3d spec §7.2): the DP picks it; else the car is on its tyres
    startCompound: field.start?.freeCompound[car] === 1 ? null : compound,
    fromLap,
    totalLaps: field.lapsTotal,
    grid: field.start !== null,
    model,
    context,
    carParams: { compound, tyreAge: field.tyreAge[car] ?? 0, wearPct: field.wearPct[car] ?? 0, fuelKg: field.fuelKg[car] ?? 0 },
    sets,
    owesSecondCompound: field.owesStop[car] === 1,
    hazard: { byLap: shifted(hazard.byLap), vscByLap: shifted(hazard.vscByLap), scDur: hazard.scDur, vscDur: hazard.vscDur },
    active: hazard.active,
    worlds: dpWorlds,
  };
}

/** The planned cars of `input` on its known starting point `start`. */
export function plannedCars(input: StrategyInput, start: StartingPoint): CarId[] {
  return input.ourCars.filter((car) => notPlannedWhy(input, start, car) === null);
}

/** The number of weather worlds the DP solves: `strategy-dp`'s config (C47). */
export const worldsOf = (input: Pick<StrategyInput, 'config'>): number => configOf(STRATEGY_DP_CONFIG, input).worlds;

/**
 * Car `car`'s DP input as the job builds it (spec §6, §8.1): on the planned field, with the hazard, the weather worlds
 * and each world's plain forecast's traffic. The plain forecast's noise reads no draw, so its seed here is fixed.
 */
export function toDpInput(input: StrategyInput, car: CarId): DpInput {
  if (!input.start.known) throw new Error(`toDpInput: car ${car} has no starting point (${input.start.reason})`);
  const field = plannedField(input.start.value, plannedCars(input, input.start.value));
  return dpInputOn(field, car, hazardOf(field, input.hazard), roadWorlds(field, createRng(0), worldsOf(input)), strategyConfigOf(input.config).trafficGapMs);
}

/**
 * A car's SC/VSC reaction table (SP4.3d spec §5.2): its DP input's heaviest weather world's solve (`boxThisLap`'s);
 * `solutions` the solves `solveAll` gives. On a free start (§7.2) the solve of start compound `start` (the DP's best
 * plan's), else the heaviest world's first.
 */
export function reactionOf(dp: DpInput, solutions: readonly DpSolution[], start: NoiseCompound | null = null): ReactionTable {
  const w = heaviest(dp);
  const solution = solutions.find((s) => s.world === w && s.start === start) ?? solutions.find((s) => s.world === w);
  if (solution === undefined) throw new Error(`reactionOf: no solve of car ${dp.car}'s heaviest world`);
  return reactionTable(solution);
}

/**
 * The reaction tables of a call's cars of ours (`cars`: its field's `sets`, spec §5.2): each car's heaviest world's
 * solve, `solved(car)` where the job already holds it (its first world's, the heaviest in `toDpInput`'s order), else
 * solved here on `toDpInput`. A car the job does not plan has none.
 */
export function reactionsOf(input: StrategyInput, start: StartingPoint, cars: Iterable<CarId>, solved: (car: CarId) => DpSolution | null = () => null): Reactions {
  const out: Reactions = {};
  for (const car of cars) {
    if (notPlannedWhy(input, start, car) !== null) continue;
    const held = solved(car);
    if (held !== null) {
      out[car] = reactionTable(held);
      continue;
    }
    const dp = toDpInput(input, car);
    out[car] = reactionTable(solveWorld(dp, heaviest(dp)));
  }
  return out;
}

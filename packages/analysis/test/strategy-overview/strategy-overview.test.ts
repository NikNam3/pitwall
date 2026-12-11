// `strategy-overview` (SP4.3d spec §6.4, SP4.3d1 Task 9): per our car the competing cars within one green pit loss ahead
// or behind it, plus its teammate always, in race order. The loss is the whole green stop of our car's stop (simulator
// switch Task F; C43: `stop-cost`'s values through `stopLapsMs` against the green laps, never `pit-loss`'s blend), the
// gaps `gaps`', a rival's window and next-compound odds `rival-stops`' (C43: no own copy); our rows carry the plans from
// the projection's decisions (A = the active slot). Built races (the `rejoin` field: every car laps at one pace from its
// own start offset, so the gap of any two cars at the same point of the road is the difference of their offsets, exact
// to the ms); `gaps` runs on the crossings; the race model's values are the declared run snapshot's with their refined
// outputs (`../rejoin/stop-model.ts`), the green lane loss planted so that our whole stop is `LOSS`; every case runs
// through the guarded view (C41).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  carId,
  known,
  unknown,
  type CarId,
  type DecisionRecord,
  type Known,
  type Ms,
  type OverviewRow,
  type Policy,
  type RivalStop,
  type RivalStops,
  type StopCosts,
  type StopTimeMixture,
  type StrategyOverview,
} from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { GAPS } from '../../src/gaps/index.ts';
import { PIT_LOSS } from '../../src/pit-loss/index.ts';
import { RIVAL_STOPS } from '../../src/rival-stops/index.ts';
import { STOP_COST } from '../../src/stop-cost/index.ts';
import { strategyOverviewCalculator } from '../../src/strategy-overview/calculator.ts';
import { STRATEGY_OVERVIEW, type StrategyOverviewOutput } from '../../src/strategy-overview/index.ts';
import { carsFor, run, viewOf, type StatusKind } from '../gaps/race.ts';
import { fieldCrossings, type Field } from '../rejoin/field.ts';
import { laneBy, levelsBy, plants, warmupBy, withStopModel, type Plant } from '../rejoin/stop-model.ts';
import { guardedQuick } from '../situated.ts';
import { loadUnitFolders } from '../units.ts';

const calc = guardedQuick(strategyOverviewCalculator);

/** Our car: the player's. */
const US = 0;
/** Our teammate, 40 s behind us. */
const TEAMMATE = 5;
/** The green pit loss. */
const LOSS: Ms = 21_800;
const NOW = 230_000;

/**
 * The field (start offsets, ms; ours 30 000): car 1 30 s ahead (out), car 2 20 s ahead (in), car 6 10 s behind but
 * retired (out), car 3 21 s behind (in), car 4 23 s behind (out), our teammate car 5 40 s behind (in).
 */
const FIELD: Field = { 1: 0, 2: 10_000, 0: 30_000, 6: 40_000, 3: 51_000, 4: 53_000, 5: 70_000 };
const RETIRED = 6;

/** A rival's next stop as `rival-stops` gives it. */
const rivalStop = (lowLap: number, midLap: number, highLap: number, odds: RivalStop['nextCompound']): RivalStop => ({
  owesStop: known(true, 0),
  window: known({ lowLap, midLap, highLap, toFlag: false }, 0),
  nextCompound: odds,
  basis: 'peers',
  switchLap: unknown('insufficientData'),
  switchTo: unknown('insufficientData'),
});

/** `rival-stops`' output: car 3 stops laps 16–23, likeliest 19, then hards at 80 %; car 2 laps 12–15. */
const RIVAL_STOPS_OUT: RivalStops = {
  [carId(2)]: rivalStop(12, 13, 15, known({ hard: 0.6, medium: 0.4 }, 0)),
  [carId(3)]: rivalStop(16, 19, 23, known({ hard: 0.8, medium: 0.2 }, 0)),
} as RivalStops;

const PLAN_A: Policy = { stops: [{ lap: 22, compound: 'hard' }] };
const PLAN_B: Policy = { stops: [{ lap: 15, compound: 'hard' }, { lap: 30, compound: 'medium' }] };

/** Our plans: A and B saved, then B committed as the active plan. */
const DECISIONS: DecisionRecord[] = [
  { kind: 'planSaved', carId: carId(US), slot: 'A', policy: PLAN_A, frame: 1 },
  { kind: 'planSaved', carId: carId(US), slot: 'B', policy: PLAN_B, frame: 2 },
  { kind: 'planCommitted', carId: carId(US), slot: 'B', policy: PLAN_B, frame: 3 },
];

/** What an overview view is built from. */
type OverviewCase = { status?: Record<number, StatusKind>; decisions?: DecisionRecord[]; plant?: Plant };

/**
 * The view the overview sees: the field's crossings, car 6 retired, `gaps` over them, `rival-stops`, our decisions, and
 * the race model's values (our car a person's, the rest AI) with `plant`, `stop-cost`'s output on them.
 */
function modelView(o: OverviewCase = {}): EngineView {
  const ms = fieldCrossings(FIELD, NOW);
  const base = viewOf(ms, { cars: carsFor(ms), playerCar: US, teammateCar: TEAMMATE, status: o.status ?? { [RETIRED]: 'retired' } });
  const withUpstream: EngineView = {
    ...base,
    history: { ...base.history, decisions: o.decisions ?? DECISIONS },
    outputs: new Map<string, unknown>([
      [GAPS, run(base)],
      [RIVAL_STOPS, RIVAL_STOPS_OUT],
    ]),
  };
  return withStopModel(withUpstream, { human: [US], ...(o.plant !== undefined && { plant: o.plant }) });
}

/** Our car's green loss in the overview of `view`; it must be known. */
const lossOf = (view: EngineView, car: number = US): Ms => {
  const loss = overviewOf(calc.compute(view), car).lossMs;
  if (!loss.known) throw new Error(`the whole stop of car ${car} is unknown: ${loss.reason}`);
  return loss.value;
};

/** The planted lane loss that makes our whole green stop `LOSS` (it moves the stop one for one), found once. */
let toLoss: number | undefined;
const calibration = (): number => (toLoss ??= LOSS - lossOf(modelView()));

/** The overview's view with our whole green stop `LOSS`. */
function overviewView(o: Omit<OverviewCase, 'plant'> = {}): EngineView {
  return modelView({ ...o, plant: laneBy('green', calibration()) });
}

/** Car `car`'s overview; it must be present. */
const overviewOf = (out: StrategyOverviewOutput, car: number = US): StrategyOverview => {
  const o = out.cars[carId(car)];
  if (o === undefined) throw new Error(`no overview of car ${car}`);
  return o;
};

const rowsOf = (o: { status?: Record<number, StatusKind> } = {}): OverviewRow[] => overviewOf(calc.compute(overviewView(o))).rows;

const rowOf = (rows: readonly OverviewRow[], car: number): OverviewRow => {
  const row = rows.find((r) => r.carId === carId(car));
  if (row === undefined) throw new Error(`no row of car ${car}`);
  return row;
};

const ids = (rows: readonly OverviewRow[]): number[] => rows.map((r) => r.carId as CarId as number);

describe('strategy-overview analysis', () => {
  it('is the quick analysis `strategy-overview` over stop-cost, gaps, rival-stops, the stints, the decisions, session phase and car status', () => {
    expect(strategyOverviewCalculator.id).toBe(STRATEGY_OVERVIEW);
    expect(strategyOverviewCalculator.kind).toBe('quick');
    expect(strategyOverviewCalculator.reads).toEqual(
      expect.arrayContaining([{ calculator: STOP_COST }, { calculator: GAPS }, { calculator: RIVAL_STOPS }, 'stints', 'decisions', 'spans:session-phase-race', 'spans:car-status']),
    );
    // the loss is stop-cost's (C43, simulator switch Task F): pit-loss's blend is no longer read
    expect(strategyOverviewCalculator.reads).not.toContainEqual({ calculator: PIT_LOSS });
  });

  it('exports its behaviour table over session-phase-race, car-status, and car-driver and car-location for the whole stop (C44)', async () => {
    const folder = (await loadUnitFolders()).find((f) => f.unit === STRATEGY_OVERVIEW);
    expect(folder?.table).toBeDefined();
    // the loss's whole stop (simulator switch Task F): the stop of the car's driver role (C62c), the pit-exit stretch
    expect(Object.keys(folder?.table ?? {}).sort()).toEqual(['car-driver', 'car-location', 'car-status', 'session-phase-race']);
  });

  it('gives each of our cars an overview with its whole green stop', () => {
    const out = calc.compute(overviewView());
    expect(Object.keys(out.cars).map(Number).sort((a, b) => a - b)).toEqual([US, TEAMMATE]);
    expect(overviewOf(out).carId).toBe(carId(US));
    expect(overviewOf(out).lossMs.known).toBe(true);
    expect(lossOf(overviewView())).toBeCloseTo(LOSS, 6);
  });

  it('a car 21 s behind with a 21.8 s loss is in, its gap +21.0 s', () => {
    const row = rowOf(rowsOf(), 3);
    expect(row.gapMs).toMatchObject({ known: true, value: 21_000 });
  });

  it('a car 20 s ahead is in, its gap −20.0 s', () => {
    expect(rowOf(rowsOf(), 2).gapMs).toMatchObject({ known: true, value: -20_000 });
  });

  it('a car 23 s behind is out; a car 30 s ahead is out', () => {
    const rows = ids(rowsOf());
    expect(rows).not.toContain(4);
    expect(rows).not.toContain(1);
  });

  it('the teammate 40 s away is in', () => {
    expect(ids(rowsOf())).toContain(TEAMMATE);
  });

  it('a retired car is out, though 10 s behind (Review Focus 5)', () => {
    expect(ids(rowsOf())).not.toContain(RETIRED);
  });

  it('the same car competing 10 s behind is in', () => {
    expect(ids(rowsOf({ status: {} }))).toContain(RETIRED);
  });

  it('the rows are in race order, our own car among them', () => {
    expect(ids(rowsOf())).toEqual([2, US, 3, TEAMMATE]);
    const positions = rowsOf().map((r) => r.position);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("a rival's window and next-compound odds equal `rival-stops`'", () => {
    const row = rowOf(rowsOf(), 3);
    expect(row.window).toMatchObject({ known: true, value: { lowLap: 16, midLap: 19, highLap: 23 } });
    expect(row.nextCompound).toEqual(RIVAL_STOPS_OUT[carId(3)]!.nextCompound);
    expect(rowOf(rowsOf(), 2).window).toMatchObject({ known: true, value: { lowLap: 12, midLap: 13, highLap: 15 } });
  });

  it("our row's plan A is the active slot; a rival's row has no plan", () => {
    const rows = rowsOf();
    const ours = rowOf(rows, US);
    expect(ours.plan).not.toBeNull();
    expect(ours.plan?.a).toEqual(PLAN_B);
    expect(rowOf(rows, 3).plan).toBeNull();
  });
});

// Simulator switch Task F (reviews A1, A15; R87; C3, C43): the loss is our car's whole green stop, `stopLapsMs` over
// `stop-cost`'s values for its driver role against the green laps: the lane loss, the mixture's mean stationary time
// and the out-lap's remainder (the new set's lap-1 warm-up whole, review A1). Each term is planted where every reader
// reads it (the refined outputs) and moves the loss one for one.
describe('strategy-overview: the loss is the whole green stop (simulator switch Task F)', () => {
  /** A mixture's mean stationary time: Σ p_i · level_i (by hand). */
  const meanOf = (m: StopTimeMixture): number => m.levelMs.reduce((s, level, i) => s + (m.probabilities[i] ?? 0) * level, 0);
  /** Car `car`'s green stop mixture in `stop-cost`'s output of `view`. */
  const mixtureOf = (view: EngineView, car: number): StopTimeMixture => {
    const costs = view.outputs.get(STOP_COST) as Known<StopCosts>;
    const stationary = costs.known ? costs.value[carId(car)]?.green.stationary : undefined;
    if (stationary?.known !== true) throw new Error(`no green stop mixture of car ${car}`);
    return stationary.value;
  };

  it('moves one for one with the green lane loss and with the mean stationary time', () => {
    const base = lossOf(modelView());
    expect(lossOf(modelView({ plant: laneBy('green', 1_000) })) - base).toBeCloseTo(1_000, 6);
    expect(lossOf(modelView({ plant: levelsBy(500) })) - base).toBeCloseTo(500, 6);
    // the VSC and SC lanes are not the green stop's
    expect(lossOf(modelView({ plant: plants(laneBy('vsc', 4_000), laneBy('sc', 4_000)) }))).toBeCloseTo(base, 6);
  });

  it("holds the out-lap's remainder: the new set's lap-1 warm-up counts whole (the loss to pit exit leaves it out)", () => {
    const base = lossOf(modelView());
    expect(lossOf(modelView({ plant: warmupBy(700) })) - base).toBeCloseTo(700, 6);
  });

  it("each of our cars its own role's stop: a person's and the AI teammate's whole stops differ by their mixtures' means", () => {
    // the person's level odds planted far from the AI's, so their mixtures differ (R87)
    const odds: Plant = (profile, key, v) => (profile === 'driver:defaults' && key === 'pit-stop.driverLevelOdds.1' && v.value.known ? { ...v, value: known(v.value.value + 3, 0) } : v);
    const view = modelView({ plant: odds });
    const expected = meanOf(mixtureOf(view, TEAMMATE)) - meanOf(mixtureOf(view, US));
    expect(Math.abs(expected)).toBeGreaterThan(50);
    expect(lossOf(view, TEAMMATE) - lossOf(view, US)).toBeCloseTo(expected, 6);
  });

  it('the green lane loss unknown: the loss carries its reason (C3), only our cars are in', () => {
    const none: Plant = (profile, key, v) => (key === 'pit-loss.laneMs.green' ? { ...v, value: unknown('notApplicable') } : v);
    const overview = overviewOf(calc.compute(modelView({ plant: none })));
    expect(overview.lossMs.known).toBe(false);
    expect(ids(overview.rows).sort((a, b) => a - b)).toEqual([US, TEAMMATE]);
  });
});

// SP4.3d1 Task 5 F1, ruling R32 (C43): plan A is `activePlan`'s policy and B the first saved slot other than its slot
// (R4), the same answer the strategy job gives; the overview keeps no own matching.
describe('strategy-overview: plan A is activePlan (R32)', () => {
  const us = carId(US);
  const planOf = (decisions: DecisionRecord[]): OverviewRow['plan'] => rowOf(overviewOf(calc.compute(overviewView({ decisions }))).rows, US).plan;

  it("slot A saved, activated, then saved again with another policy → A is the committed policy, B is slot A's new one", () => {
    const plan = planOf([
      { kind: 'planSaved', carId: us, slot: 'A', policy: PLAN_A, frame: 1 },
      { kind: 'planCommitted', carId: us, slot: 'A', policy: PLAN_A, frame: 2 },
      { kind: 'planSaved', carId: us, slot: 'A', policy: PLAN_B, frame: 3 },
    ]);
    expect(plan).toEqual({ a: PLAN_A, b: PLAN_B });
  });

  it("a plan committed without a slot equal to slot B's policy → A is it, in slot B; B is not slot B (slot A)", () => {
    const plan = planOf([
      { kind: 'planSaved', carId: us, slot: 'A', policy: PLAN_A, frame: 1 },
      { kind: 'planSaved', carId: us, slot: 'B', policy: PLAN_B, frame: 2 },
      { kind: 'planCommitted', carId: us, policy: PLAN_B, frame: 3 },
    ]);
    expect(plan).toEqual({ a: PLAN_B, b: PLAN_A });
  });

  it('source: the calculator reads activePlan, never activeSlot or latestPlan', () => {
    const src = readFileSync(join(import.meta.dirname, '../../src/strategy-overview/calculator.ts'), 'utf8');
    expect(src).not.toContain('activeSlot(');
    expect(src).not.toContain('latestPlan(');
    expect(src).toContain('activePlan(');
  });
});

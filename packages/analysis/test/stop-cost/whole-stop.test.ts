// The whole stop against the green laps, `stop-cost`'s (simulator switch Task F2; Task F ruling Q1 b; reviews A1, A15;
// R87, R94; C3, C41, C43): `wholeStopMs` (the lane loss, the stop mixture's mean stationary time and the out-lap's
// remainder; no wait, no base laps), `wholeStopsOf` (per car its green stop for its driver role, on the view's race
// model), `stretchEndFractionOf` (the track's refined `pit-loss.stretchEnd`). Moved from `pit-loss/whole-stop.ts` to the
// one owner of a stop's cost; behaviour unchanged. The readers' cases (crossover's payback, strategy-overview's loss
// before the first stop, R94) moved here from `test/pit-loss/stretch-readers.test.ts`. Values are planted and read back
// (no research value is pinned); the stop views are the race model's (`withStopModel`, track 26, declared profiles).
import {
  carId,
  known,
  unknown,
  type ActualCompound,
  type CarId,
  type Crossover,
  type Known,
  type LapRecord,
  type Ms,
  type PerStopLevel,
  type RivalStops,
  type StopCost,
  type StopValues,
  type StrategyOverview,
} from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { lap } from '../../../../test-support/builders/index.ts';
import { crossoverCalculator } from '../../src/crossover/calculator.ts';
import { GAPS } from '../../src/gaps/index.ts';
import { outLapRemainderMs, type SetValues } from '../../src/lap-model/from-profiles.ts';
import { PIT_LOSS_REFINED } from '../../src/pit-loss/refined.ts';
import { RIVAL_STOPS } from '../../src/rival-stops/index.ts';
import { meanStationaryMs, STOP_COST, stopCostOverLaps } from '../../src/stop-cost/index.ts';
import { noiseCompound, stretchEndFractionOf, stretchEndReads, wholeStopMs, wholeStopReads, wholeStopsOf } from '../../src/stop-cost/whole-stop.ts';
import { strategyOverviewCalculator } from '../../src/strategy-overview/calculator.ts';
import { TRACK_WETNESS } from '../../src/track-wetness/index.ts';
import { carsFor, run, viewOf } from '../gaps/race.ts';
import { STRETCH_END_KEY } from '../pit-loss/stretch-support.ts';
import { fieldCrossings, type Field } from '../rejoin/field.ts';
import { laneBy, levelsBy, moved, STOP_TRACK, withStopModel, type Plant } from '../rejoin/stop-model.ts';
import { guardedQuick, RACE, situatedView } from '../situated.ts';

const US = 0;

/** A planted stop: lane loss, in-lap share, a three-level mixture, release gap. */
const STOP: StopValues = {
  laneMs: 17_300 as Ms,
  inLapShare: 0.35,
  stationary: { levelMs: [2_400, 2_900, 3_600] as unknown as PerStopLevel<Ms>, probabilities: [0.5, 0.25, 0.25] as unknown as PerStopLevel<number>, jitterMs: 40 as Ms },
  releaseGapMs: 2_000 as Ms,
};
const LAP = { baseMs: 91_000 as Ms };
const NEW_SET: SetValues = { freshOffset: -0.012, warmupMs: [1_400, 350] };

/** `STOP` as `stop-cost`'s output holds it (every value known). */
const costOf = (s: StopValues): StopCost => ({ laneMs: known(s.laneMs, 0), inLapShare: known(s.inLapShare, 0), stationary: known(s.stationary, 0), releaseGapMs: known(s.releaseGapMs, 0) });

const valueOf = <T>(k: Known<T>): T => {
  if (!k.known) throw new Error(`unknown: ${k.reason}`);
  return k.value;
};

/** The stretch end the run snapshot holds unknown (C3): every reader of the whole stop is unknown with it. */
const noStretchEnd: Plant = (profile, key, v) => (profile === STOP_TRACK && key === STRETCH_END_KEY ? { ...v, value: unknown('notApplicable') } : v);

/** The track's stretch end moved by `by`. */
const stretchEndBy =
  (by: number): Plant =>
  (profile, key, v) =>
    profile === STOP_TRACK && key === STRETCH_END_KEY ? moved(v, by) : v;

describe('wholeStopMs: the whole stop against the green laps (ruling Q1 b)', () => {
  it("the lane loss + the mixture's mean stationary time + the out-lap's remainder: stopCostOverLaps' total at no wait", () => {
    for (const f of [0, 0.2, 0.65]) {
      const whole = wholeStopMs(STOP, LAP, NEW_SET, f);
      expect(whole, `stretch end ${f}`).toBeCloseTo(STOP.laneMs + meanStationaryMs(STOP.stationary) + outLapRemainderMs(LAP, NEW_SET, f), 6);
      const overLaps = valueOf(stopCostOverLaps(costOf(STOP), { ...LAP } as never, NEW_SET, NEW_SET, 0 as Ms, known(f, 0)));
      expect(whole, `stretch end ${f}`).toBeCloseTo(overLaps.totalMs, 6);
    }
  });

  it('the in-lap share and the release gap move no whole stop (they split the lane loss and wait in a double stack)', () => {
    const other: StopValues = { ...STOP, inLapShare: 0.8, releaseGapMs: 9_000 as Ms };
    expect(wholeStopMs(other, LAP, NEW_SET, 0.2)).toBeCloseTo(wholeStopMs(STOP, LAP, NEW_SET, 0.2), 6);
  });
});

describe('noiseCompound: a visual compound to its noise compound', () => {
  it('soft, medium, hard, inter, wet map to themselves; anything else to none', () => {
    for (const c of ['soft', 'medium', 'hard', 'inter', 'wet']) expect(noiseCompound(c)).toBe(c);
    expect(noiseCompound('C3')).toBeUndefined();
    expect(noiseCompound('')).toBeUndefined();
  });
});

describe('stretchEndFractionOf: the track\'s refined pit-loss.stretchEnd (R94)', () => {
  const viewWith = (plant?: Plant): EngineView => withStopModel(situatedView({ phase: RACE }), { ...(plant !== undefined && { plant }) });

  it('reads the unit refined values and the run snapshot (C41)', () => {
    expect(stretchEndReads).toContainEqual({ calculator: PIT_LOSS_REFINED });
    expect(stretchEndReads).toContain('decisions');
  });

  it('a stretch end planted in the refined values comes back', () => {
    const base = valueOf(stretchEndFractionOf(viewWith()));
    expect(valueOf(stretchEndFractionOf(viewWith(stretchEndBy(0.15)))) - base).toBeCloseTo(0.15, 9);
  });

  it('unknown with its reason, never a stand-in (C3): no profiles, no refined output, the value unknown', () => {
    const view = viewWith();
    expect(stretchEndFractionOf({ ...view, profiles: unknown('notApplicable') })).toEqual(unknown('notApplicable'));
    const outputs = new Map(view.outputs);
    outputs.delete(PIT_LOSS_REFINED);
    expect(stretchEndFractionOf({ ...view, outputs })).toEqual(unknown('insufficientData'));
    expect(stretchEndFractionOf(viewWith(noStretchEnd))).toEqual(unknown('notApplicable'));
  });
});

describe("wholeStopsOf: per car its green whole stop for its driver role (C43, C62c)", () => {
  /** A built field: our car (a person) and two AI cars, nobody stopped. */
  const viewWith = (plant?: Plant): EngineView => {
    const ms = fieldCrossings({ 1: 0, 0: 10_000, 2: 20_000 }, 230_000);
    return withStopModel(viewOf(ms, { cars: carsFor(ms), playerCar: US }), { human: [US], ...(plant !== undefined && { plant }) });
  };
  const AI_CAR: CarId = carId(1);
  const wholeOf = (view: EngineView, car: CarId): number => valueOf(wholeStopsOf(view)(car, 'medium', stretchEndFractionOf(view)));

  it("reads stop-cost's output, the race model and the stretch end (C41)", () => {
    expect(wholeStopReads).toContainEqual({ calculator: STOP_COST });
    for (const d of stretchEndReads) expect(wholeStopReads).toContainEqual(d);
  });

  it('every stop level moved by d moves each car\'s whole stop by d (the mixture\'s mean), a human\'s and an AI car\'s', () => {
    const base = viewWith();
    const movedView = viewWith(levelsBy(400));
    for (const car of [carId(US), AI_CAR]) expect(wholeOf(movedView, car) - wholeOf(base, car), String(car)).toBeCloseTo(400, 6);
  });

  it("the green lane loss moves it; another condition's does not (the whole stop is green)", () => {
    const base = viewWith();
    const car = carId(US);
    expect(wholeOf(viewWith(laneBy('green', 700)), car) - wholeOf(base, car)).toBeCloseTo(700, 6);
    expect(wholeOf(viewWith(laneBy('vsc', 700)), car)).toBeCloseTo(wholeOf(base, car), 6);
  });

  it('unknown with its reason (C3): the stretch end unknown, no stop-cost output, a car without a stop cost', () => {
    const view = viewWith();
    const car = carId(US);
    expect(wholeStopsOf(view)(car, 'medium', unknown('notApplicable'))).toEqual(unknown('notApplicable'));
    const outputs = new Map(view.outputs);
    outputs.delete(STOP_COST);
    expect(wholeStopsOf({ ...view, outputs })(car, 'medium', known(0.1, 0))).toEqual(unknown('insufficientData'));
    expect(wholeStopsOf(view)(carId(19), 'medium', known(0.1, 0))).toEqual(unknown('notApplicable'));
  });
});

describe("crossover's payback before the first stop (R94)", () => {
  const calc = guardedQuick(crossoverCalculator);

  /** Lap `n` of car `car` in `ms` on `compound`, completed at `n · 100 000 + car · 100`. */
  const L = (car: number, n: number, ms: number, compound: ActualCompound = 'C3'): LapRecord => {
    const completedAt = n * 100_000 + car * 100;
    return lap({ carId: carId(car), lapNumber: n, lapTimeMs: ms, actualCompound: compound, completedAt, frame: completedAt });
  };
  /** We run inters at 99 800 on lap 12, the slicks' lap 12 median is 97 800: a switch pays back. No car has stopped. */
  const LAPS = (): LapRecord[] =>
    [L(1, 11, 91_500), L(2, 11, 92_000), L(3, 11, 92_500), L(US, 12, 99_800, 'inter'), L(1, 12, 97_700), L(2, 12, 97_800), L(3, 12, 97_900)].sort((a, b) => a.completedAt - b.completedAt);
  const wetness = {
    byLap: [],
    state: known({ wetnessMs: 0, sdMs: 300 }, 0),
    wet: known(false, 0),
    dryRefMs: unknown('insufficientData'),
    dryRefSource: { kind: 'session', sessionShare: 1, parts: 'slick laps' },
    slickScale: unknown('insufficientData'),
  };
  const viewWith = (plant?: Plant): EngineView =>
    withStopModel(situatedView({ phase: RACE, history: { laps: LAPS(), spans: {} }, outputs: new Map<string, unknown>([[TRACK_WETNESS, wetness]]) }), {
      human: [US],
      ...(plant !== undefined && { plant }),
    });
  const ours = (v: EngineView): Crossover => {
    const out = calc.compute(v)[carId(US)];
    if (out === undefined) throw new Error('no crossover for our car');
    return out;
  };

  it('reads the unit refined values (C41)', () => {
    expect(crossoverCalculator.reads).toContainEqual({ calculator: PIT_LOSS_REFINED });
  });

  it('known with no stop in the race: the stretch end is the profile entry, not a measure of the race', () => {
    const view = viewWith();
    expect(view.history.pitStops).toHaveLength(0);
    const payback = ours(view).payback;
    expect(payback.known, payback.known ? '' : payback.reason).toBe(true);
  });

  it('the stretch end unknown in the run snapshot: the payback unknown (C3)', () => {
    expect(ours(viewWith(noStretchEnd)).payback.known).toBe(false);
  });
});

describe("strategy-overview's loss before the first stop (R94)", () => {
  const calc = guardedQuick(strategyOverviewCalculator);
  /** Our car and two rivals within a stop; nobody has stopped. */
  const FIELD: Field = { 1: 0, 0: 10_000, 2: 20_000 };
  const NOW = 230_000;
  const viewWith = (plant?: Plant): EngineView => {
    const ms = fieldCrossings(FIELD, NOW);
    const base = viewOf(ms, { cars: carsFor(ms), playerCar: US });
    const withUpstream: EngineView = { ...base, outputs: new Map<string, unknown>([[GAPS, run(base)], [RIVAL_STOPS, {} as RivalStops]]) };
    return withStopModel(withUpstream, { human: [US], ...(plant !== undefined && { plant }) });
  };
  const ours = (v: EngineView): StrategyOverview => {
    const o = calc.compute(v).cars[carId(US)];
    if (o === undefined) throw new Error('no overview of our car');
    return o;
  };

  it('reads the unit refined values (C41)', () => {
    expect(strategyOverviewCalculator.reads).toContainEqual({ calculator: PIT_LOSS_REFINED });
  });

  it('known with no stop in the race', () => {
    const view = viewWith();
    expect(view.history.pitStops).toHaveLength(0);
    const loss = ours(view).lossMs;
    expect(loss.known, loss.known ? '' : loss.reason).toBe(true);
  });

  it('the stretch end unknown in the run snapshot: the loss unknown (C3)', () => {
    expect(ours(viewWith(noStretchEnd)).lossMs.known).toBe(false);
  });
});

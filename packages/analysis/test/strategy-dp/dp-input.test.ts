// The DP's input from a starting point (simulator switch Task E; A12 a, B14; C43, C50): `dpInputOn` hands the DP the
// starting point's point race model and its build context, and of the car's state only what the model does not hold
// (compound, set age, mean wear, fuel); every lap, tyre, fuel-burn and stop value the DP reads is the model's. The traffic
// cost of a rejoin (`trafficOf`) measures from the rejoin time the model gives: the car's gap plus `rejoinLossMs` of its
// green stop (lane loss + its role's mean stationary time, R87), so a car's stationary mixture moves its rejoin.
import { carId, unknown, type StartingPoint, type StopTimeMixture } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { startLapOf } from '../../src/race-forecast/index.ts';
import { dpInputOn, hazardOf, plannedField, type PlainRoad } from '../../src/shared/strategy-input/dp-input.ts';
import { fixedStationary, startingPoint } from '../race-forecast/start.ts';
import { oneWorld } from '../shared/strategy-input/worlds.ts';

const CAR = carId(1);
const LOSSES = { green: 21_000, vsc: 13_000, sc: 10_000, inLapShare: 0.4 };
const TRAFFIC_GAP_MS = 2_000;

/** Slot 0 leads, our car (slot 1) 2 s behind, slot 2 at 21.5 s; our car's green lane loss 18.5 s. */
function fieldOf(car: { human?: boolean; stationary?: StopTimeMixture } = {}): StartingPoint {
  const start = startingPoint({
    lap: 5,
    lapsTotal: 20,
    ours: [CAR],
    cars: [{ gapMs: 0 }, { gapMs: 2_000, compound: 'hard', tyreAge: 6, wearPct: 12, fuelKg: 40, ...car }, { gapMs: 21_500 }],
    pitLossMs: LOSSES,
  });
  return plannedField(start, [CAR]);
}

/** A plain road with every lap from `fromLap` at the starting point's gaps. */
function roadOf(start: StartingPoint, fromLap: number): PlainRoad {
  const road: PlainRoad = new Map();
  for (let lap = fromLap; lap <= start.lapsTotal; lap++) road.set(lap, { gapMs: Float64Array.from(start.gapMs), position: Int8Array.from([1, 2, 3]) });
  return road;
}

const inputOf = (start: StartingPoint, road: PlainRoad = new Map()) => dpInputOn(start, CAR, hazardOf(start, unknown('notReceived')), oneWorld(start, road), TRAFFIC_GAP_MS);

describe('the DP input on the point race model (simulator switch Task E, A12 a)', () => {
  it("carries the starting point's model and context, and of the car's state only its compound, set age, mean wear and fuel", () => {
    const start = fieldOf();
    const input = inputOf(start);
    expect(input.model).toEqual(start.model);
    expect(input.context).toEqual(start.context);
    expect(input.carParams).toEqual({ compound: 'hard', tyreAge: 6, wearPct: 12, fuelKg: 40 });
  });
});

describe("the DP's traffic cost of a rejoin measures from rejoinLossMs (review B14; R87)", () => {
  it("the rejoin is the car's gap plus its green lane loss and its role's mean stationary time", () => {
    for (const [label, car, expected] of [
      // 2 000 + 18 500 + 2 500 = 23 000: slot 2 1 500 ahead, 2 000 − 1 500
      ['an AI car at the fixed 2.5 s', {}, 500],
      // a slow crew: 2 000 + 18 500 + 2 800 = 23 300, slot 2 1 800 ahead
      ['an AI car at a fixed 2.8 s', { stationary: fixedStationary(2_800) }, 200],
      // a human's mixture of mean 0.6 · 1 000 + 0.3 · 2 000 + 0.1 · 4 000 = 1 600: 22 100, slot 2 600 ahead
      ['a human car of mean 1.6 s', { human: true, stationary: { levelMs: [1_000, 2_000, 4_000], probabilities: [0.6, 0.3, 0.1], jitterMs: 300 } }, 1_400],
    ] as const) {
      const start = fieldOf(car);
      const input = inputOf(start, roadOf(start, startLapOf(start, CAR)));
      expect(input.worlds[0]!.trafficMsByLap[0], label).toBeCloseTo(expected, 6);
    }
  });
});

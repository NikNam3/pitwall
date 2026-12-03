// An AI car's live fuel in a networked session (contract C3, C8, C11, C12, C13; AIFUEL round 2, user decision
// 2026-12-02, option a): step 1 writes every car's Car Status fuel as received, AI-driven or human-driven, online or
// offline; MEASUREQ round 2's step-1 rule (an AI-driven car's fuel unknown in a networked session) is removed. Whether an
// online AI lap's fuel is its tank is the laps recorder's judgement, per lap (laps-online-ai-fuel.test.ts). Realism and
// a human's restricted telemetry still mask as before (realism.test.ts). The readings here include a rise of 5 kg and a
// fall of 40 kg between two frames on track: a networked AI car's fuel stays as received through them.
import { describe, expect, it } from 'vitest';
import { known, type CarState } from '@pitwall/domain';
import { initialState, step, type Frame } from '../../src/index.ts';
import { STATE_UPDATE } from '../../src/step/step.ts';
import { ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { inOrder } from '../support/module-order.ts';
import { initFor } from '../support/run.ts';

/** Car 0 the player, car 2 another human (public telemetry), cars 1 and 3 AI (the builder's default). */
const CARS = 4;
const HUMAN_RIVAL = 2;
/** Kilograms a car's reading falls per frame. */
const BURN = 0.0005;
const RISE = 5;
const DROP = 40;

/** Car `car`'s reading on frame `k`: a steady fall, AI car 1 up by 5 kg and AI car 3 down by 40 kg from frame 5 on. */
const fuelOf = (car: number, k: number): number => 100 - 10 * car - BURN * k + (k >= 5 ? (car === 1 ? RISE : car === 3 ? -DROP : 0) : 0);

const withFuel = (d: FrameDraft): void => {
  for (let car = 0; car < CARS; car++) {
    Object.assign(d.status.carStatusData[car]!, { fuelInTank: fuelOf(car, d.index), fuelCapacity: 110, fuelRemainingLaps: 20 - car, fuelMix: 1 });
    Object.assign(d.lapData.lapData[car]!, { pitStatus: 0, driverStatus: 4 });
  }
};

const session = (networkGame: 0 | 1) =>
  new ScenarioBuilder({ cars: CARS }).session({ networkGame }).participants({ participants: { [HUMAN_RIVAL]: { aiControlled: 0, networkId: 3 } } });

/** Steps every frame; after each, every car's energy as step 1 left it. */
const energyPerFrame = (frames: Frame[]): Array<Array<CarState['energy']>> => {
  const st = initialState(initFor(frames));
  return frames.map((f) => {
    step(st, f);
    return st.cars.slice(0, CARS).map((c) => structuredClone(c.energy));
  });
};

/** Every car's fuel on every frame as received: the whole object (kg as the decoder reads it, capacity, remaining laps, mix). */
const expectAsReceived = (frames: Frame[], energy: Array<Array<CarState['energy']>>): void => {
  for (const [k, cars] of energy.entries()) {
    for (let car = 0; car < CARS; car++) {
      expect([k, car, cars[car]!.fuel]).toEqual([k, car, known({ kg: Math.fround(fuelOf(car, k)), capacityKg: 110, remainingLaps: 20 - car, mix: 'standard' }, frames[k]!.sessionTime)]);
    }
  }
};

describe('step 1: every car\'s fuel as received, online and offline', () => {
  it('the scenario: Session says networkGame 1 on the first frame; cars 1 and 3 are AI-driven, 0 and 2 human-driven', () => {
    const frames = session(1).frames(3, withFuel).build();
    expect(frames[0]!.session?.networkGame).toBe(1);
    expect(frames[0]!.participants?.participants.slice(0, CARS).map((p) => p.aiControlled)).toEqual([0, 1, 0, 1]);
  });

  it('networked: every car\'s fuel is known as received on every frame, the AI cars\' rise and fall included', () => {
    const frames = session(1).frames(12, withFuel).build();
    expectAsReceived(frames, energyPerFrame(frames));
  });

  it('offline (networkGame 0): every car\'s fuel is known as received on every frame', () => {
    const frames = session(0).frames(12, withFuel).build();
    expectAsReceived(frames, energyPerFrame(frames));
  });

  it('a networked AI car\'s ERS and power stay as received', () => {
    const energy = energyPerFrame(session(1).frames(6, withFuel).build());
    for (const [k, cars] of energy.entries()) expect([k, cars[1]!.ers.known, cars[1]!.power.known, cars[3]!.ers.known, cars[3]!.power.known]).toEqual([k, true, true, true, true]);
  });

  it('whatever order the step-1 modules run in (here reversed, C11)', () => {
    const frames = session(1).frames(12, withFuel).build();
    const reversed = inOrder(STATE_UPDATE, [...STATE_UPDATE].reverse(), () => energyPerFrame(frames));
    expect(reversed).toEqual(energyPerFrame(frames));
    expectAsReceived(frames, reversed);
  });
});

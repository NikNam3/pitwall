// An AI car's fuel in a networked session (contract C3, C8, C12, C13; MEASUREQ round 2, cause A; user decision
// 2026-12-01, rule (a)): in an online session the game sends Car Status for every car, but an AI car's fuel there is not
// its tank (the 25 Nov online race: several AI cars hold one fuel reading for minutes while their remaining laps climb).
// No game field marks which AI cars, so in a networked session (Session `networkGame`, a value) step 1 writes every
// AI-driven car's fuel as `unknown('notReceived')`; a human-driven car's fuel stays as received (the player's and every
// other human's). AI-driven = the car's `aiControlled` as step 1 knows it this frame (C8), followed frame by frame.
// Only the fuel: ERS and power stay as received.
import { describe, expect, it } from 'vitest';
import { known, unknown, type CarState } from '@pitwall/domain';
import { initialState, step, type Frame } from '../../src/index.ts';
import { STATE_UPDATE } from '../../src/step/step.ts';
import { ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { inOrder } from '../support/module-order.ts';
import { initFor } from '../support/run.ts';

const NOT_RECEIVED = unknown('notReceived');
/** Car 0 the player, car 2 another human (public telemetry), cars 1 and 3 AI (the builder's default). */
const CARS = 4;
const HUMAN_RIVAL = 2;
const AI = [1, 3] as const;
const HUMANS = [0, HUMAN_RIVAL] as const;
/** Each car's tank on frame `k`: distinct per car and per frame. */
const fuelOf = (car: number, k: number): number => 100 - 10 * car - 0.25 * k;

const withFuel = (d: FrameDraft): void => {
  for (let car = 0; car < CARS; car++) d.status.carStatusData[car]!.fuelInTank = fuelOf(car, d.index);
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

const kgOf = (fuel: CarState['energy']['fuel']): number | undefined => (fuel.known ? fuel.value.kg : undefined);

describe('step 1: an AI car\'s fuel in a networked session', () => {
  it('the scenario: Session says networkGame 1 on the first frame', () => {
    const frames = session(1).frames(3, withFuel).build();
    expect(frames[0]!.session?.networkGame).toBe(1);
  });

  it('networked: every AI car\'s fuel is unknown(notReceived) on every frame, the first included', () => {
    const energy = energyPerFrame(session(1).frames(5, withFuel).build());
    for (const [k, cars] of energy.entries()) for (const car of AI) expect([k, car, cars[car]!.fuel]).toEqual([k, car, NOT_RECEIVED]);
  });

  it('networked: the player\'s and the other human\'s fuel stay as received', () => {
    const frames = session(1).frames(5, withFuel).build();
    const energy = energyPerFrame(frames);
    for (const [k, cars] of energy.entries()) {
      for (const car of HUMANS) expect([k, car, kgOf(cars[car]!.fuel)]).toEqual([k, car, Math.fround(fuelOf(car, k))]);
    }
  });

  it('networked: an AI car\'s ERS and power stay as received (only the fuel is withheld)', () => {
    const energy = energyPerFrame(session(1).frames(3, withFuel).build());
    for (const cars of energy) for (const car of AI) expect([car, cars[car]!.ers.known, cars[car]!.power.known]).toEqual([car, true, true]);
  });

  it('offline (networkGame 0): every car\'s fuel stays as received, AI and human', () => {
    const frames = session(0).frames(5, withFuel).build();
    const energy = energyPerFrame(frames);
    for (const [k, cars] of energy.entries()) {
      for (let car = 0; car < CARS; car++) expect([k, car, cars[car]!.fuel]).toEqual([k, car, known(expect.objectContaining({ kg: Math.fround(fuelOf(car, k)) }), frames[k]!.sessionTime)]);
    }
  });

  it('a car whose driver changes mid-session follows the change frame by frame: AI, then human, then AI again', () => {
    // car 1: AI on frames 0-2, a human takes it over on frame 3 (Participants aiControlled 0), the AI again from frame 6
    const frames = session(1).frames(3, withFuel)
      .participants({ participants: { 1: { aiControlled: 0, networkId: 4 }, [HUMAN_RIVAL]: { aiControlled: 0, networkId: 3 } } }).frames(3, withFuel)
      .participants({ participants: { 1: { aiControlled: 1, networkId: 255 }, [HUMAN_RIVAL]: { aiControlled: 0, networkId: 3 } } }).frames(3, withFuel)
      .build();
    expect(frames.map((f) => f.participants?.participants[1]!.aiControlled)).toEqual([1, undefined, undefined, 0, undefined, undefined, 1, undefined, undefined]);
    const car1 = energyPerFrame(frames).map((cars) => kgOf(cars[1]!.fuel));
    expect(car1).toEqual([undefined, undefined, undefined, ...[3, 4, 5].map((k) => Math.fround(fuelOf(1, k))), undefined, undefined, undefined]);
  });

  it('whatever order the step-1 modules run in (here reversed, C11)', () => {
    const frames = session(1).frames(3, withFuel).build();
    const energy = inOrder(STATE_UPDATE, [...STATE_UPDATE].reverse(), () => energyPerFrame(frames));
    for (const cars of energy) {
      for (const car of AI) expect(cars[car]!.fuel).toEqual(NOT_RECEIVED);
      for (const car of HUMANS) expect(cars[car]!.fuel.known).toBe(true);
    }
  });
});

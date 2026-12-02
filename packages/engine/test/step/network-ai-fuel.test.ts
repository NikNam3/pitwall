// An AI car's fuel in a networked session (contract C3, C8, C11, C12, C13, C27, C33; AIFUEL, replacing MEASUREQ round 2's
// blanket rule; user decision 2026-12-02, option a): in an online session the game's Car Status fuel of an AI car is its
// tank on some feeds and not on others (a car jumps back to its start value, or from it down to a plausible reading),
// per feed and per car. So in a networked session (Session `networkGame`, a value) step 1 writes an AI-driven car's fuel
// as received while its readings behave, and as `unknown('notReceived')` from its first bad reading on, for the rest of
// the session. A bad reading, between two consecutive Car Status readings of the car, both taken with the car on track
// (LapData `pitStatus` none and `driverStatus` not in the garage, signals step 1 writes, C8): the fuel rises (a tank
// refills only in the pit lane or the garage), or it falls by more than any car burns between two readings. The
// thresholds are step 1's constants (C47, C90); the readings here lie far from any of them: a steady fall of 0.0005 kg
// per 16 ms frame (about 0.03 kg/s, more than an F1 car burns), a rise of 5 kg, a fall of 40 kg. The judgement is step
// 1's own state per car, so a flashback restores it (C27, C33). Unchanged: offline sessions and human-driven cars (fuel
// as received), the whole fuel object withheld (kg, capacity, remaining laps, mix), ERS and power as received.
import { describe, expect, it } from 'vitest';
import { known, unknown, type CarState } from '@pitwall/domain';
import { initialState, SessionRunner, step, type Frame } from '../../src/index.ts';
import { STATE_UPDATE } from '../../src/step/step.ts';
import { ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { inOrder } from '../support/module-order.ts';
import { initFor } from '../support/run.ts';
import { after, runAll, STEP, undoneTick } from '../support/runner.ts';

const NOT_RECEIVED = unknown('notReceived');
/** Car 0 the player, car 2 another human (public telemetry), cars 1 and 3 AI (the builder's default). */
const CARS = 4;
const HUMAN_RIVAL = 2;
const AI = [1, 3] as const;
const HUMANS = [0, HUMAN_RIVAL] as const;
/** Kilograms a car's reading falls per frame: steady, about 0.03 kg/s at 16 ms a frame. */
const BURN = 0.0005;
/** A rise no burn explains: the tank refills only in the pit lane or the garage. */
const RISE = 5;
/** A fall no burn explains between two readings (a jump from the start value down to a plausible one). */
const DROP = 40;

/** Each car's steady tank on frame `k`: distinct per car, falling every frame. */
const steady = (car: number, k: number): number => 100 - 10 * car - BURN * k;

/** Every car's fuel on frame `d.index` as `fuelOf` gives it, on track (no pit lane, no garage) unless `where` says otherwise. */
const withFuel = (fuelOf: (car: number, k: number) => number = steady, where: (car: number, k: number) => { pitStatus?: number; driverStatus?: number } = () => ({})) =>
  (d: FrameDraft): void => {
    for (let car = 0; car < CARS; car++) {
      d.status.carStatusData[car]!.fuelInTank = fuelOf(car, d.index);
      Object.assign(d.lapData.lapData[car]!, { pitStatus: 0, driverStatus: 4 }, where(car, d.index));
    }
  };

/** `car`'s steady tank, plus `by` from frame `from` on (a step up or down that then falls steadily again). */
const steppedAt = (stepped: number, from: number, by: number) => (car: number, k: number): number => steady(car, k) + (car === stepped && k >= from ? by : 0);

const session = (networkGame: 0 | 1, stepMs?: number) =>
  new ScenarioBuilder({ cars: CARS, ...(stepMs !== undefined && { stepMs }) })
    .session({ networkGame })
    .participants({ participants: { [HUMAN_RIVAL]: { aiControlled: 0, networkId: 3 } } });

/** Steps every frame; after each, every car's energy as step 1 left it. */
const energyPerFrame = (frames: Frame[]): Array<Array<CarState['energy']>> => {
  const st = initialState(initFor(frames));
  return frames.map((f) => {
    step(st, f);
    return st.cars.slice(0, CARS).map((c) => structuredClone(c.energy));
  });
};

const kgOf = (fuel: CarState['energy']['fuel']): number | undefined => (fuel.known ? fuel.value.kg : undefined);
/** `car`'s fuel in kg per frame, `undefined` where unknown. */
const kgPerFrame = (energy: Array<Array<CarState['energy']>>, car: number) => energy.map((cars) => kgOf(cars[car]!.fuel));
/** `n` frames from `from` of `fuelOf(car, k)` as the decoder reads it back (f32). */
const expectedKg = (fuelOf: (car: number, k: number) => number, car: number, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => Math.fround(fuelOf(car, from + i)));
const unknownFor = (n: number) => Array.from({ length: n }, () => undefined);

describe('step 1: an AI car\'s fuel in a networked session', () => {
  it('the scenario: Session says networkGame 1 on the first frame', () => {
    const frames = session(1).frames(3, withFuel()).build();
    expect(frames[0]!.session?.networkGame).toBe(1);
  });

  it('readings that fall steadily on track: every AI car\'s fuel stays known as received, the first frame included', () => {
    const frames = session(1).frames(40, withFuel()).build();
    const energy = energyPerFrame(frames);
    for (const [k, cars] of energy.entries()) {
      for (const car of AI) expect([k, car, cars[car]!.fuel]).toEqual([k, car, known(expect.objectContaining({ kg: Math.fround(steady(car, k)) }), frames[k]!.sessionTime)]);
    }
  });

  it('a rise on track turns the AI car\'s fuel unknown(notReceived) from that frame on, for the rest of the session, though its readings fall steadily again', () => {
    const fuelOf = steppedAt(1, 5, RISE);
    const energy = energyPerFrame(session(1).frames(20, withFuel(fuelOf)).build());
    expect(kgPerFrame(energy, 1)).toEqual([...expectedKg(fuelOf, 1, 0, 5), ...unknownFor(15)]);
    for (const [k, cars] of energy.entries()) if (k >= 5) expect([k, cars[1]!.fuel]).toEqual([k, NOT_RECEIVED]);
  });

  it('a jump back to a higher reading after many steady ones (the start value) fires as well', () => {
    // car 3 falls steadily for 30 frames, then reads its first frame's value again
    const fuelOf = (car: number, k: number): number => (car === 3 && k >= 30 ? steady(3, 0) : steady(car, k));
    const energy = energyPerFrame(session(1).frames(40, withFuel(fuelOf)).build());
    expect(kgPerFrame(energy, 3)).toEqual([...expectedKg(fuelOf, 3, 0, 30), ...unknownFor(10)]);
  });

  it('a fall on track no burn explains turns the AI car\'s fuel unknown(notReceived) from that frame on, for the rest of the session', () => {
    const fuelOf = steppedAt(3, 5, -DROP);
    const energy = energyPerFrame(session(1).frames(20, withFuel(fuelOf)).build());
    expect(kgPerFrame(energy, 3)).toEqual([...expectedKg(fuelOf, 3, 0, 5), ...unknownFor(15)]);
  });

  it('a bad reading of one AI car leaves the other AI car\'s fuel known', () => {
    const fuelOf = steppedAt(1, 5, RISE);
    const energy = energyPerFrame(session(1).frames(20, withFuel(fuelOf)).build());
    expect(kgPerFrame(energy, 3)).toEqual(expectedKg(fuelOf, 3, 0, 20));
  });

  it('a rise in the pit lane (refuelling) does not fire: the fuel stays known as received, also back on track', () => {
    // car 1 in the pit lane (pitStatus 1, then 2 in the pit area) on frames 4-9, refuelled on frame 6
    const fuelOf = steppedAt(1, 6, RISE);
    const where = (car: number, k: number) => (car === 1 && k >= 4 && k < 10 ? { pitStatus: k < 6 ? 1 : 2 } : {});
    const energy = energyPerFrame(session(1).frames(20, withFuel(fuelOf, where)).build());
    expect(kgPerFrame(energy, 1)).toEqual(expectedKg(fuelOf, 1, 0, 20));
  });

  it('a rise in the garage (driverStatus 0, refuelling) does not fire', () => {
    const fuelOf = steppedAt(3, 6, RISE);
    const where = (car: number, k: number) => (car === 3 && k >= 4 && k < 10 ? { driverStatus: 0 } : {});
    const energy = energyPerFrame(session(1).frames(20, withFuel(fuelOf, where)).build());
    expect(kgPerFrame(energy, 3)).toEqual(expectedKg(fuelOf, 3, 0, 20));
  });

  it('a rise between the last reading in the pit lane and the first one back on track does not fire (only two readings on track judge)', () => {
    // car 1 in the pit lane on frames 4-5; its first reading back on track (frame 6) is higher
    const fuelOf = steppedAt(1, 6, RISE);
    const where = (car: number, k: number) => (car === 1 && k >= 4 && k < 6 ? { pitStatus: 1 } : {});
    const energy = energyPerFrame(session(1).frames(20, withFuel(fuelOf, where)).build());
    expect(kgPerFrame(energy, 1)).toEqual(expectedKg(fuelOf, 1, 0, 20));
  });

  it('a human-driven car\'s fuel stays as received, its rises and falls included (the player\'s and the other human\'s)', () => {
    const fuelOf = (car: number, k: number): number => steady(car, k) + (car === 0 && k >= 5 ? RISE : 0) + (car === HUMAN_RIVAL && k >= 5 ? -DROP : 0);
    const energy = energyPerFrame(session(1).frames(20, withFuel(fuelOf)).build());
    for (const car of HUMANS) expect([car, kgPerFrame(energy, car)]).toEqual([car, expectedKg(fuelOf, car, 0, 20)]);
  });

  it('offline (networkGame 0): every car\'s fuel stays as received, AI and human, rises and falls included', () => {
    const fuelOf = (car: number, k: number): number => steady(car, k) + (k >= 5 ? (car % 2 === 0 ? RISE : -DROP) : 0);
    const frames = session(0).frames(20, withFuel(fuelOf)).build();
    const energy = energyPerFrame(frames);
    for (const [k, cars] of energy.entries()) {
      for (let car = 0; car < CARS; car++) expect([k, car, cars[car]!.fuel]).toEqual([k, car, known(expect.objectContaining({ kg: Math.fround(fuelOf(car, k)) }), frames[k]!.sessionTime)]);
    }
  });

  it('the whole fuel object is withheld (one Known: kg, capacity, remaining laps, mix); the car\'s ERS and power stay as received', () => {
    const energy = energyPerFrame(session(1).frames(10, withFuel(steppedAt(1, 5, RISE))).build());
    for (const [k, cars] of energy.entries()) {
      expect([k, cars[1]!.fuel.known]).toEqual([k, k < 5]);
      expect([k, cars[1]!.ers.known, cars[1]!.power.known]).toEqual([k, true, true]);
    }
  });

  it('a car whose driver changes mid-session follows the change frame by frame: AI, then human (a rise kept as received), then AI again', () => {
    // car 1: AI on frames 0-2, a human takes it over on frame 3 (Participants aiControlled 0) and its tank rises on frame 4,
    // the AI again from frame 6 with readings falling steadily from the human's last one
    const fuelOf = steppedAt(1, 4, RISE);
    const frames = session(1).frames(3, withFuel(fuelOf))
      .participants({ participants: { 1: { aiControlled: 0, networkId: 4 }, [HUMAN_RIVAL]: { aiControlled: 0, networkId: 3 } } }).frames(3, withFuel(fuelOf))
      .participants({ participants: { 1: { aiControlled: 1, networkId: 255 }, [HUMAN_RIVAL]: { aiControlled: 0, networkId: 3 } } }).frames(3, withFuel(fuelOf))
      .build();
    expect(frames.map((f) => f.participants?.participants[1]!.aiControlled)).toEqual([1, undefined, undefined, 0, undefined, undefined, 1, undefined, undefined]);
    expect(kgPerFrame(energyPerFrame(frames), 1)).toEqual(expectedKg(fuelOf, 1, 0, 9));
  });

  it('whatever order the step-1 modules run in (here reversed, C11)', () => {
    const frames = session(1).frames(20, withFuel(steppedAt(1, 5, RISE))).build();
    const forward = energyPerFrame(frames);
    const reversed = inOrder(STATE_UPDATE, [...STATE_UPDATE].reverse(), () => energyPerFrame(frames));
    expect(reversed).toEqual(forward);
    expect(kgPerFrame(reversed, 1)).toEqual([...expectedKg(steppedAt(1, 5, RISE), 1, 0, 5), ...unknownFor(15)]);
    expect(reversed.every((cars) => cars[3]!.fuel.known)).toBe(true);
  });
});

describe('a flashback to before an AI car\'s first bad reading (C27, C33)', () => {
  // original: frames 0..199, AI car 1's reading rises on track at frame 150 (unknown from there). The game flashes back
  // to frame 100; in the new timeline (frames 101..299) car 1's readings fall steadily throughout.
  const original = session(1, STEP).frames(200, withFuel(steppedAt(1, 150, RISE))).build();
  const fork = session(1, STEP).frames(300, withFuel()).build();
  const continuation = [undoneTick(original.at(-1)!, 100), ...after(fork, 101, 201)];
  const energyOf = (runner: SessionRunner) => runner.state.cars.slice(0, CARS).map((c) => structuredClone(c.energy));

  it('the scenario: before the flashback car 1\'s fuel is unknown(notReceived)', () => {
    const runner = new SessionRunner(initFor(original));
    runAll(runner, original);
    expect(runner.state.cars[1]!.energy.fuel).toEqual(NOT_RECEIVED);
  });

  it('after the rewind car 1\'s fuel is known again on every frame, and every car\'s energy equals a run that never had the undone frames', () => {
    const rewound = new SessionRunner(initFor(original));
    runAll(rewound, original);
    const fuel: boolean[] = [];
    for (const f of continuation) rewound.apply(f, (r) => fuel.push(r.state.cars[1]!.energy.fuel.known));
    expect(fuel.length).toBeGreaterThan(0);
    expect(fuel.every(Boolean)).toBe(true);
    const straight = new SessionRunner(initFor(fork));
    runAll(straight, fork);
    expect(energyOf(rewound)).toEqual(energyOf(straight));
    expect(kgOf(rewound.state.cars[1]!.energy.fuel)).toBe(Math.fround(steady(1, 299)));
  });

  it('a flashback to after the first bad reading keeps the fuel unknown(notReceived)', () => {
    const rewound = new SessionRunner(initFor(original));
    runAll(rewound, original);
    const forkAfter = session(1, STEP).frames(300, withFuel(steppedAt(1, 150, RISE))).build();
    runAll(rewound, [undoneTick(original.at(-1)!, 170), ...after(forkAfter, 171, 201)]);
    expect(rewound.state.cars[1]!.energy.fuel).toEqual(NOT_RECEIVED);
  });
});

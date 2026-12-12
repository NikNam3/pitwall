// `raceUsableLifeOf` (simulator switch GX3; C43: tyre-model owns the game's usable life): the game's usable life of a
// compound for the race, as the race model's build context reads it: the first car slot with a set of it (used sets
// included, through `usableLifeOf`); else as the projection's newest lap with a set of it recorded it; else unknown,
// never 0 (C3). Hand-built views (C84).
import { carId, known, type CarId, type CarState, type LapRecord, type TyreSet } from '@pitwall/domain';
import { asOfNow } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { carState, engineView, lap } from '../../../../test-support/builders/index.ts';
import { raceUsableLifeOf } from '../../src/tyre-model/from-profiles.ts';
import { tyreSet } from '../shared/race-model/support.ts';

const carWith = (id: CarId, sets: TyreSet[], fittedIdx = 0): CarState =>
  carState({ id, tyres: { sets: known({ sets, fittedIdx }, 0) }, updatedAt: { participants: 0 } });

/** Car `id` with no set in view (the builder's empty list). */
const bare = (id: CarId): CarState => carState({ id, updatedAt: { participants: 0 } });

/** Car `car`'s lap `n`, recording `sets` as its sets. */
const lapWith = (car: CarId, n: number, sets: TyreSet[]): LapRecord => lap({ carId: car, lapNumber: n, tyreSets: known(sets, n * 90_000) });

const lifeOf = (cars: CarState[], laps: LapRecord[], compound: Parameters<typeof raceUsableLifeOf>[1], slots = cars.length) =>
  raceUsableLifeOf(asOfNow(engineView({ cars, history: { laps } })), compound, slots);

describe('raceUsableLifeOf: the game\'s usable life of a compound for the race (C43)', () => {
  it('a car slot with a set of the compound: its usable life, before any lap\'s record', () => {
    const cars = [carWith(carId(0), [tyreSet('soft', { fitted: true, life: 17 }), tyreSet('hard', { life: 37 })])];
    const laps = [lapWith(carId(0), 1, [tyreSet('hard', { fitted: true, life: 44 })])];
    const life = lifeOf(cars, laps, 'hard');
    expect(life.known && life.value).toBe(37);
  });

  it('the first car slot with a set of it, a used set included', () => {
    const cars = [
      carWith(carId(0), [tyreSet('soft', { fitted: true, life: 17 })]),
      carWith(carId(1), [tyreSet('soft', { fitted: true, life: 19 }), tyreSet('medium', { used: true, life: 29 })]),
      carWith(carId(2), [tyreSet('medium', { fitted: true, life: 31 })]),
    ];
    const life = lifeOf(cars, [], 'medium');
    expect(life.known && life.value).toBe(29);
  });

  it('no car\'s set of the compound: the newest lap\'s recorded set of it, never an older lap\'s', () => {
    const cars = [carWith(carId(0), [tyreSet('soft', { fitted: true, life: 17 })]), bare(carId(1))];
    const laps = [
      lapWith(carId(1), 3, [tyreSet('inter', { fitted: true, life: 21 })]),
      lapWith(carId(0), 4, [tyreSet('soft', { fitted: true, life: 17 })]),
      lapWith(carId(1), 4, [tyreSet('soft', { fitted: true, life: 16 }), tyreSet('inter', { used: true, life: 24 })]),
    ];
    const life = lifeOf(cars, laps, 'inter');
    expect(life.known && life.value).toBe(24);
  });

  it('a newer lap without a set of it, or with its sets unknown, does not hide an older lap\'s', () => {
    const cars = [bare(carId(0))];
    const laps = [
      lapWith(carId(0), 2, [tyreSet('wet', { fitted: true, life: 33 })]),
      lapWith(carId(0), 3, [tyreSet('inter', { fitted: true, life: 22 })]),
      lap({ carId: carId(0), lapNumber: 4 }),
    ];
    const life = lifeOf(cars, laps, 'wet');
    expect(life.known && life.value).toBe(33);
  });

  it('neither a car\'s set nor a lap\'s record of the compound: unknown, never 0 (C3)', () => {
    const cars = [carWith(carId(0), [tyreSet('soft', { fitted: true, life: 17 })])];
    const laps = [lapWith(carId(0), 1, [tyreSet('soft', { fitted: true, life: 17 })])];
    expect(lifeOf(cars, laps, 'wet')).toEqual({ known: false, reason: 'notReceived' });
  });

  it('no car and no lap: unknown', () => {
    expect(lifeOf([], [], 'medium', 0).known).toBe(false);
  });
});

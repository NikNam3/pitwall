// What the race model's build context reads of a car's tyres (simulator switch Task B; review B10, R90, user A19 b;
// C43: tyre-model owns both): `usableLifeOf`, the game's usable life of a compound from any of the car's sets, used ones
// included; `cornerShareOf`, a car's corner shares per compound (corner wear / mean wear of the four), observed on the
// compound, else the fitted set's, else 1. Hand-built views (C84).
import { carId, known, NOISE_COMPOUNDS, unknown, type CarId, type CarState, type Corners, type Known, type LapRecord, type NoiseCompound, type TyreSet } from '@pitwall/domain';
import { asOfNow } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { carState, engineView, lap } from '../../../../test-support/builders/index.ts';
import { cornerShareOf, usableLifeOf } from '../../src/tyre-model/from-profiles.ts';
import { tyreSet } from '../shared/race-model/support.ts';

const CAR = carId(0);

type Corner = keyof Corners<number>;
const perCorner = <T>(f: (c: Corner) => T): Corners<T> => ({ fl: f('fl'), fr: f('fr'), rl: f('rl'), rr: f('rr') });

const carWith = (id: CarId, sets: TyreSet[], fittedIdx: number): CarState =>
  carState({ id, tyres: { sets: known({ sets, fittedIdx }, 0) }, updatedAt: { participants: 0 } });

describe('usableLifeOf: the game\'s usable life of a compound, from any of the car\'s sets (review B10)', () => {
  const lifeOf = (sets: TyreSet[], fittedIdx: number, compound: NoiseCompound): Known<number> =>
    usableLifeOf(asOfNow(engineView({ cars: [carWith(CAR, sets, fittedIdx)] })), CAR, compound);

  it('a fresh set of the compound: its usable life', () => {
    const life = lifeOf([tyreSet('soft', { fitted: true, life: 18 }), tyreSet('hard', { life: 37 })], 0, 'hard');
    expect(life.known && life.value).toBe(37);
  });

  it('no fresh set of the compound left: a used one\'s usable life', () => {
    const life = lifeOf([tyreSet('soft', { fitted: true, life: 18 }), tyreSet('medium', { used: true, life: 29 })], 0, 'medium');
    expect(life.known && life.value).toBe(29);
  });

  it('the fitted set\'s compound: the fitted set\'s life when it is the only one', () => {
    const life = lifeOf([tyreSet('soft', { fitted: true, used: true, life: 21 }), tyreSet('hard', { life: 37 })], 0, 'soft');
    expect(life.known && life.value).toBe(21);
  });

  it('no set of the compound at all: unknown, never 0 (C3)', () => {
    expect(lifeOf([tyreSet('soft', { fitted: true, life: 18 })], 0, 'wet').known).toBe(false);
  });

  it('the car\'s sets unknown: unknown', () => {
    const car = carState({ id: CAR, tyres: { sets: unknown('notReceived') }, updatedAt: { participants: 0 } });
    expect(usableLifeOf(asOfNow(engineView({ cars: [car] })), CAR, 'soft').known).toBe(false);
  });
});

describe('cornerShareOf: a car\'s corner shares per compound (R90; user A19 b)', () => {
  const ONE: Corners<number> = { fl: 1, fr: 1, rl: 1, rr: 1 };
  /** Soft's shares (mean 1): its front-left wears most. */
  const SOFT: Corners<number> = { fl: 1.2, fr: 1.0, rl: 0.9, rr: 0.9 };
  /** Medium's shares (mean 1). */
  const MEDIUM: Corners<number> = { fl: 1.3, fr: 1.1, rl: 0.8, rr: 0.8 };
  const RATE = 1.6;

  /** A stint's laps on `compound`: its set's wear from 0, each corner `share × RATE` % a lap. */
  const stint = (car: CarId, compound: NoiseCompound, first: number, laps: number, shares: Corners<number> | null): LapRecord[] => {
    const s = tyreSet(compound);
    return Array.from({ length: laps }, (_, i) => {
      const n = first + i;
      const age = i + 1;
      const end = shares === null ? perCorner(() => unknown('realism')) : perCorner((c) => known(shares[c] * RATE * age, n * 90_000));
      return lap({ carId: car, lapNumber: n, actualCompound: s.actualCompound, visualCompound: s.visualCompound, tyreAgeAtStart: i, wearAtEndPct: end as LapRecord['wearAtEndPct'] });
    });
  };

  const sharesOf = (cars: CarState[], laps: LapRecord[], car: CarId): Record<NoiseCompound, Corners<number>> =>
    cornerShareOf(asOfNow(engineView({ cars, history: { laps } })), car);

  const expectShares = (got: Corners<number>, want: Corners<number>, what: string): void => {
    for (const c of ['fl', 'fr', 'rl', 'rr'] as const) expect(got[c], `${what} ${c}`).toBeCloseTo(want[c], 9);
  };

  // car 0 ran a soft stint, then a medium one on its fitted set; it never ran a hard
  const sets = [tyreSet('soft', { used: true }), tyreSet('medium', { fitted: true }), tyreSet('hard')];
  const cars = [carWith(CAR, sets, 1)];
  const laps = [...stint(CAR, 'soft', 1, 5, SOFT), ...stint(CAR, 'medium', 6, 4, MEDIUM)];

  it('a compound the car ran: its observed shares (corner wear / mean wear)', () => {
    const s = sharesOf(cars, laps, CAR);
    expectShares(s.soft, SOFT, 'soft');
    expectShares(s.medium, MEDIUM, 'medium');
  });

  it('a compound the car never ran: the fitted set\'s shares', () => {
    expectShares(sharesOf(cars, laps, CAR).hard, MEDIUM, 'hard');
  });

  it('every compound has shares, each a set of four corners', () => {
    const s = sharesOf(cars, laps, CAR);
    for (const c of NOISE_COMPOUNDS) expect(Object.keys(s[c]).sort(), c).toEqual(['fl', 'fr', 'rl', 'rr']);
  });

  it('nothing worn yet: every share 1', () => {
    const fresh = [carWith(CAR, [tyreSet('soft', { fitted: true }), tyreSet('hard')], 0)];
    const s = sharesOf(fresh, [], CAR);
    for (const c of NOISE_COMPOUNDS) expectShares(s[c], ONE, c);
  });

  it('a car whose wear is hidden (realism, C8): every share 1, never another car\'s', () => {
    const rival = carId(1);
    const both = [...cars, carWith(rival, [tyreSet('soft', { fitted: true })], 0)];
    const s = sharesOf(both, [...laps, ...stint(rival, 'soft', 1, 5, null)], rival);
    for (const c of NOISE_COMPOUNDS) expectShares(s[c], ONE, c);
  });

  it('each car its own shares', () => {
    const other = carId(1);
    const OTHER: Corners<number> = { fl: 0.95, fr: 1.15, rl: 0.95, rr: 0.95 };
    const both = [...cars, carWith(other, [tyreSet('soft', { fitted: true })], 0)];
    const all = [...laps, ...stint(other, 'soft', 1, 4, OTHER)];
    expectShares(sharesOf(both, all, other).soft, OTHER, 'other soft');
    expectShares(sharesOf(both, all, CAR).soft, SOFT, 'car 0 soft');
  });
});

// The wear sessions E12's tests plant (support.ts) hold what they claim: each lap's wear in the mean of the four corners
// is its planted ratio × 70 / usableLife of its fitted set, the worst corner of an uneven lap 1.34 × the mean, every lap
// of a clear session dry and none of a rainy one (L1's `dryLap`), the roles by slot.
import { describe, expect, it } from 'vitest';
import type { Known } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { dryLap } from '../../src/shared/slices/dry.ts';
import { aiCars, dropCar, gameRate, plant, wearSession } from './support.ts';

const v = (k: Known<number>): number => {
  if (!k.known) throw new Error('unknown');
  return k.value;
};

describe('E12 test support', () => {
  const cars = [...aiCars(2, () => 18).map((c, i) => ({ ...c, ratios: [0.6 + 0.1 * i, 0.7] })), { slot: 2, role: 'human' as const, driver: 'driver:person:p1', compound: 16, ratios: [1.2] }];

  it("a lap's four corners gain its ratio × the game rate on average; the uneven shape's worst corner is 1.34 × the mean", () => {
    for (const shape of ['even', 'uneven'] as const) {
      const s = wearSession({ uid: shape, weekend: 'w', track: 3, cars, shape });
      for (const l of s.projection.laps) {
        const gain = (['fl', 'fr', 'rl', 'rr'] as const).map((c) => v(l.wearAtEndPct[c]) - v(l.wearAtStartPct[c]));
        const mean = gain.reduce((a, x) => a + x, 0) / 4;
        const sets = l.tyreSets;
        if (!sets.known) throw new Error('sets unknown');
        const life = sets.value.find((x) => x.fitted)?.usableLifeLaps ?? Number.NaN;
        const car = cars.find((c) => c.slot === (l.carId as number));
        expect(mean / (70 / life)).toBeCloseTo(car?.ratios[l.lapNumber - 1] ?? Number.NaN, 9);
        expect(70 / life).toBeCloseTo(gameRate(car?.compound ?? 0), 9);
        if (shape === 'uneven') expect(Math.max(...gain) / mean).toBeCloseTo(1.34, 9);
      }
    }
  });

  it('every lap of a clear session is dry, none of a rainy one (R19)', () => {
    const clear = wearSession({ uid: 'c', weekend: 'w', track: 3, cars });
    const rain = wearSession({ uid: 'r', weekend: 'w', track: 3, cars, rain: true });
    expect(clear.projection.laps.every((l) => dryLap(l, clear.projection.weather, { history: clear.projection }))).toBe(true);
    expect(rain.projection.laps.some((l) => dryLap(l, rain.projection.weather, { history: rain.projection }))).toBe(false);
  });

  it('roles by slot from the car-driver spans; dropCar removes one car', () => {
    const s = wearSession({ uid: 'x', weekend: 'w', track: 3, cars });
    expect(s.association.aiDriver).toEqual(['driver:ai:100', 'driver:ai:101', null]);
    expect(s.association.humanDriver).toEqual([null, null, 'driver:person:p1']);
    expect(s.roleFrames.map((r) => [r.ai.length, r.human.length])).toEqual([
      [1, 0],
      [1, 0],
      [0, 1],
    ]);
    const d = dropCar(s, 2);
    expect(d.projection.laps.some((l) => (l.carId as number) === 2)).toBe(false);
    expect(d.association.humanDriver).toEqual([null, null, null]);
    expect(d.projection.laps.length).toBe(s.projection.laps.length - 1);
  });

  it('plant: the same seed gives the same sessions; each session plants θ_s per field level and per driver role', () => {
    const p = () => plant(createRng(4), { prefix: 'p', tracks: [3], rounds: 2, cars: aiCars(3, () => 16), laps: 2, lapSd: 0.01, factor: () => 0.64, correction: () => 1, driver: () => 1, fieldTau: { round: 0.03, session: 0.05 } });
    const a = p();
    expect(a.sessions.length).toBe(4);
    expect(a.field.every((f) => Object.keys(f).length === 1)).toBe(true);
    expect(a.drivers.every((d) => Object.keys(d).length === 3)).toBe(true);
    expect(p().sessions.map((s) => s.projection.laps.map((l) => v(l.wearAtEndPct.fl)))).toEqual(a.sessions.map((s) => s.projection.laps.map((l) => v(l.wearAtEndPct.fl))));
  });
});

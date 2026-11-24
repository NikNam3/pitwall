// The chain covariance (race-model math §8.1, §12; R18; review K6): A Aᵀ with A = (I − S)⁻¹ diag(σ_own), blocks inside.
import type { ChainedValue, ValueRef } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { chainCovariance } from '../../../src/shared/estimation/index.ts';

const value = (ref: ValueRef, own: number, sensitivities: Record<ValueRef, number> = {}): ChainedValue => ({
  ref,
  value: 0,
  own,
  df: 30,
  sensitivities,
});

describe('chainCovariance', () => {
  it('chainCovariance: under Σ C_c = 0 the sum of every car\'s value has variance < 1e-9', () => {
    const sigma = 0.2;
    const cars: ValueRef[] = ['car:1|car-pace.offset', 'car:2|car-pace.offset', 'car:3|car-pace.offset', 'car:4|car-pace.offset'];
    const n = cars.length;
    // the block's covariance σ² (I − 11ᵀ / n): its rows sum to 0
    const values: ChainedValue[] = cars.map((ref, i) => ({
      ...value(ref, sigma * Math.sqrt(1 - 1 / n)),
      block: { id: 'car-pace', covariance: Object.fromEntries(cars.map((other, j) => [other, sigma * sigma * ((i === j ? 1 : 0) - 1 / n)])) as Record<ValueRef, number> },
    }));
    // a driver value reads its car: the cars' tie survives downstream
    const drivers = cars.map((car, i) => value(`driver:ai:${i}|driver-pace.offset`, 0.1, { [car]: 1 }));
    const refs = [...cars, ...drivers.map((d) => d.ref)];
    const cov = chainCovariance([...values, ...drivers], [], refs);
    expect(cov).toHaveLength(refs.length);
    let sum = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) sum += cov[i]?.[j] as number;
    expect(Math.abs(sum)).toBeLessThan(1e-9);
    // each car keeps its own variance
    expect(cov[0]?.[0]).toBeCloseTo(sigma * sigma * (1 - 1 / n), 12);
    // the drivers' sum carries only their own spreads
    let driverSum = 0;
    for (let i = n; i < 2 * n; i++) for (let j = n; j < 2 * n; j++) driverSum += cov[i]?.[j] as number;
    expect(driverSum).toBeCloseTo(n * 0.1 * 0.1, 12);
  });

  it('a slope read directly and through the car counts once', () => {
    const sg = 0.3;
    const sc = 0.2;
    const sd = 0.1;
    const a = 2;
    const b = 0.5;
    const c = 1.5;
    const g: ValueRef = 'track:1|track-evolution.fuelEffect';
    const car: ValueRef = 'car:1|car-pace.offset';
    const driver: ValueRef = 'driver:ai:7|driver-pace.offset';
    const cov = chainCovariance(
      [value(g, sg), value(car, sc, { [g]: a }), value(driver, sd, { [g]: b, [car]: c })],
      [],
      [g, car, driver],
    );
    // draw_D − v̂_D = b δg + c δC + σ_D z, δC = a δg + σ_C z' → (b + c a)² σ_g² + c² σ_C² + σ_D²
    expect(cov[2]?.[2]).toBeCloseTo((b + c * a) ** 2 * sg * sg + c * c * sc * sc + sd * sd, 12);
    expect(cov[0]?.[2]).toBeCloseTo((b + c * a) * sg * sg, 12);
    expect(cov[1]?.[2]).toBeCloseTo(a * (b + c * a) * sg * sg + c * sc * sc, 12);
  });

  it('a chain of two equals the hand computation', () => {
    const x: ValueRef = 'track:1|pit-loss.laneMs.green';
    const y: ValueRef = 'driver:ai:3|pit-stop.stopMs';
    const cov = chainCovariance([value(x, 400), value(y, 150, { [x]: 0.25 })], [], [x, y]);
    expect(cov[0]?.[0]).toBeCloseTo(400 * 400, 9);
    expect(cov[0]?.[1]).toBeCloseTo(0.25 * 400 * 400, 9);
    expect(cov[1]?.[0]).toBeCloseTo(0.25 * 400 * 400, 9);
    expect(cov[1]?.[1]).toBeCloseTo(0.25 * 0.25 * 400 * 400 + 150 * 150, 9);
  });

  it('rows and columns follow refs, whatever the values\' order', () => {
    const x: ValueRef = 'track:1|pit-loss.laneMs.green';
    const y: ValueRef = 'driver:ai:3|pit-stop.stopMs';
    const a = chainCovariance([value(x, 400), value(y, 150, { [x]: 0.25 })], [], [y, x]);
    const b = chainCovariance([value(y, 150, { [x]: 0.25 }), value(x, 400)], [], [y, x]);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) expect(a[i]?.[j]).toBeCloseTo(b[i]?.[j] as number, 9);
    expect(a[0]?.[0]).toBeCloseTo(0.25 * 0.25 * 400 * 400 + 150 * 150, 9);
  });
});

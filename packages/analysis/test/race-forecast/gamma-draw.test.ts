// The forecast's gamma sampler on a shape that is not finite (simulator switch IMX; C3: a non-finite model value is a
// bug or unknown, never an endless loop): `gammaOf` throws instead of trying forever. A finite shape draws as before.
//
// Run before `gammaOf` throws, the Infinity case does not fail: it loops (the defect itself).
import { describe, expect, it } from 'vitest';
import { gammaOf, PURPOSE, streamKey, streamOf, drawsInto } from '../../src/race-forecast/draws.ts';

const draws = drawsInto(7, 1, new Int32Array(1));
const key = streamKey(draws, 0, 3);
const normals = streamOf(key, PURPOSE.scatter);
const uniforms = streamOf(key, PURPOSE.accept);

describe('race-forecast: gammaOf on a shape that is not finite (C3)', () => {
  it('a finite positive shape gives a finite positive draw', () => {
    const g = gammaOf(normals, uniforms, 2.5);
    expect(Number.isFinite(g) && g > 0).toBe(true);
  });

  it('NaN throws', () => {
    expect(() => gammaOf(normals, uniforms, Number.NaN)).toThrow();
  });

  it('Infinity throws', () => {
    expect(() => gammaOf(normals, uniforms, Number.POSITIVE_INFINITY)).toThrow();
  });
});

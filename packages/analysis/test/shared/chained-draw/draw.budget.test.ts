// The chained draw's budget (race model Plan 2 Task C7; plan "Speed targets"): at most 0.3 ms per simulated race for
// 200 values. The input: 200 learned values in chain order, each reading up to two earlier ones, a block of 10 car
// offsets tied by Σ C_c = 0, and 40 levels with three observations each (their sensitivities naming drawn values and an
// earlier level). The best of several passes counts, so machine load cannot flake it (docs/testing.md 6).
import type { ChainedValue, LevelDraw, ValueRef } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { drawRace, type ChainedInput } from '../../../src/shared/chained-draw/index.ts';
import { profileRng } from '../../../src/race-forecast/draws.ts';

const TARGET_MS = 0.3;
const RACES = 500;
const PASSES = 5;

const budgetInput = (): ChainedInput => {
  const rng = createRng(29);
  const refs: ValueRef[] = Array.from({ length: 200 }, (_, i): ValueRef => (i < 10 ? `car:${i}|car-pace.offset` : `driver:ai:${i}|toy.value${i % 7}`));
  const n = 10;
  const sigma = 0.2;
  const values: ChainedValue[] = refs.map((ref, i) => {
    if (i < n) {
      return {
        ref,
        value: 0,
        own: sigma * Math.sqrt(1 - 1 / n),
        df: 0,
        sensitivities: {},
        block: { id: 'car-pace', covariance: Object.fromEntries(refs.slice(0, n).map((other, j) => [other, sigma * sigma * ((i === j ? 1 : 0) - 1 / n)])) as Record<ValueRef, number> },
      };
    }
    const sensitivities: Record<ValueRef, number> = {};
    for (let k = 0; k < 2; k++) sensitivities[refs[Math.floor(rng.next() * i)] as ValueRef] = rng.next() - 0.5;
    return { ref, value: rng.next(), own: 0.1 + rng.next(), df: i % 3 === 0 ? 4 : 0, sensitivities };
  });
  const levels: LevelDraw[] = Array.from({ length: 40 }, (_, k) => {
    const ref = refs[n + k * 4] as ValueRef;
    return {
      ref,
      target: 'live',
      tauRound: 0.5,
      tauSession: 0.8,
      nu: 4,
      rate: false,
      observations: ['b1', 'b2', 'live'].map((session) => ({
        session,
        value: rng.next() - 0.5,
        variance: 0.2 + rng.next(),
        sensitivities: { [ref]: -1, [refs[Math.floor(rng.next() * n)] as ValueRef]: 0.5, ...(k > 0 && { [refs[n + (k - 1) * 4] as ValueRef]: 0.3 }) },
      })),
    };
  });
  return { values, levels };
};

describe('chained draw budget', () => {
  it(`budget: under ${TARGET_MS} ms per race for 200 values`, () => {
    const input = budgetInput();
    for (let i = 0; i < 50; i++) drawRace(input, profileRng(1, i)); // warm
    let best = Infinity;
    for (let p = 0; p < PASSES; p++) {
      const start = performance.now();
      for (let i = 0; i < RACES; i++) drawRace(input, profileRng(1, i));
      best = Math.min(best, (performance.now() - start) / RACES);
    }
    console.info(`[chained draw budget] ${best.toFixed(4)} ms per race (target ${TARGET_MS} ms)`);
    expect(best).toBeLessThan(TARGET_MS);
  });
});

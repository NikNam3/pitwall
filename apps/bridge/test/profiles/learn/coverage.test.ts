// The chain's spreads (race model Plan 2 Task M7a; math §8.1, §9.2; R18): an estimator fixes its reads at their learned
// values; its own spread is taken with them fixed, its sensitivity to each by a central secant whose step is the read's
// own spread, and its total spread is `chainCovariance`'s diagonal over the learned layer. Over 200 simulated sessions a
// value whose error comes mostly from a non-linear read (a saturating correction, as a robust cutoff is) is inside its
// 80 % interval about 80 % of the time. Synthetic sessions only (C84); the truth is planted.
import { describe, expect, it } from 'vitest';
import { ActualCompound, type ProfileId } from '@pitwall/domain';
import { compoundCode } from '../../../src/profiles/basis/slots-association.ts';
import { Z80 } from '../../../src/profiles/check/held-out.ts';
import { runChain } from '../../../src/profiles/learn/chain.ts';
import { AI, chainInput, entry, num, ref, toy, toySession, type ToySlot } from './support.ts';

/** A seeded generator (mulberry32) and its standard normal (Box–Muller). */
function rng(seed: number): { normal: () => number } {
  let a = seed >>> 0;
  const uniform = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { normal: () => Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform()) };
}

/** The saturating correction downstream applies to the upstream value. */
const correction = (u: number): number => 30 * Math.tanh(u / 30);

const U_TRUE = 20;
const D_TRUE = 500;
const SIGMA_U = 20;
const SIGMA_D = 2;

describe('runChain: secant sensitivities along the chain (math §8.1)', () => {
  it('a non-linear read (a robust cutoff): secant sensitivities give 80 % ± 10 % coverage of the planted truth over 200 simulations', () => {
    const slick = `tyre:${compoundCode(ActualCompound.C3)}` as ProfileId;
    const entries = [entry('toy.u', 'car', { estimator: 'toy-u' }), entry('toy.d', 'tyre', { estimator: 'toy-d' })];
    const g = rng(20261125);
    let inside = 0;
    let withSensitivity = 0;
    const SIMULATIONS = 200;
    for (let i = 0; i < SIMULATIONS; i++) {
      // the upstream value from six noisy laps of car 0 (on C2); the downstream from fifty laps of cars 1 and 2 (on C3),
      // each lap carrying the correction of the true upstream value
      const slots: ToySlot[] = [
        { ai: AI[0] as ProfileId, laps: Array.from({ length: 6 }, () => ({ y: U_TRUE + SIGMA_U * g.normal(), compound: ActualCompound.C2 })) },
        ...[1, 2].map((slot) => ({
          ai: AI[slot] as ProfileId,
          laps: Array.from({ length: 25 }, () => ({ y: D_TRUE + correction(U_TRUE) + SIGMA_D * g.normal(), compound: ActualCompound.C3 })),
        })),
      ];
      const estimators = [
        toy({ id: 'toy-u', key: 'toy.u', who: 'car', log: [], sigma: SIGMA_U }),
        toy({ id: 'toy-d', key: 'toy.d', who: 'tyre', log: [], sigma: SIGMA_D, reads: ['toy-u'], minus: (read) => correction(num(read('car:0', 'toy.u'))) }),
      ];
      const result = runChain(chainInput({ estimators, sessions: [toySession({ uid: 1, slots })], entries }));
      const d = result.values[slick]?.['toy.d'];
      if ((d?.sensitivities[ref('car:0', 'toy.u')] ?? 0) < 0) withSensitivity += 1;
      if (Math.abs(num(d) - D_TRUE) <= Z80 * (d?.total ?? 0)) inside += 1;
    }
    expect(withSensitivity).toBe(SIMULATIONS);
    expect(inside / SIMULATIONS).toBeGreaterThanOrEqual(0.7);
    expect(inside / SIMULATIONS).toBeLessThanOrEqual(0.9);
  });
});

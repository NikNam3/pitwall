// Two hyperparameters at once (race-model math §3, §4.3; design §6's Chung-type alternative): MAP on the log scale with
// log-normal priors, spreads from the Hessian.
import { describe, expect, it } from 'vitest';
import { penalisedMarginal } from '../../../src/shared/estimation/index.ts';
import { nestedLogLik, seeded, simulateNested } from './support.ts';

const TAU_S = 0.44;
const TAU_W = 0.21;
const SE = 0.05;
/** 12 rounds of 2–3 sessions. */
const SIZES = Array.from({ length: 12 }, (_, r) => (r % 2 === 0 ? 2 : 3));
/** Weak log-normal priors, in the order (τ_S, τ_W). */
const PRIORS = [
  { logMean: Math.log(0.3), logSd: 1 },
  { logMean: Math.log(0.2), logSd: 1 },
];

describe('penalisedMarginal', () => {
  it('penalisedMarginal: τ_S 0.44 and τ_W 0.21 planted over 12 rounds of 2–3 sessions are recovered within [lo, hi] in ≥ 80 % of 200 simulations', () => {
    const rng = seeded(44);
    let coveredS = 0;
    let coveredW = 0;
    for (let sim = 0; sim < 200; sim++) {
      const rounds = simulateNested(rng, SIZES, 1, TAU_W, TAU_S, SE);
      const r = penalisedMarginal((lt) => nestedLogLik(rounds, Math.exp(lt[1] as number), Math.exp(lt[0] as number)), PRIORS);
      expect(r.median).toHaveLength(2);
      expect(r.cov).toHaveLength(2);
      for (let j = 0; j < 2; j++) {
        expect(r.lo[j] as number).toBeGreaterThan(0);
        expect(r.lo[j] as number).toBeLessThanOrEqual(r.median[j] as number);
        expect(r.median[j] as number).toBeLessThanOrEqual(r.hi[j] as number);
      }
      if ((r.lo[0] as number) <= TAU_S && TAU_S <= (r.hi[0] as number)) coveredS++;
      if ((r.lo[1] as number) <= TAU_W && TAU_W <= (r.hi[1] as number)) coveredW++;
    }
    expect(coveredS / 200).toBeGreaterThanOrEqual(0.8);
    expect(coveredW / 200).toBeGreaterThanOrEqual(0.8);
  });

  it('a τ planted at 0 gives a small positive estimate, never 0', () => {
    const rng = seeded(45);
    const rounds = simulateNested(rng, SIZES, 1, 0, TAU_S, SE);
    const r = penalisedMarginal((lt) => nestedLogLik(rounds, Math.exp(lt[1] as number), Math.exp(lt[0] as number)), PRIORS);
    expect(r.median[1] as number).toBeGreaterThan(0);
    expect(r.lo[1] as number).toBeGreaterThan(0);
    expect(r.median[1] as number).toBeLessThan(r.median[0] as number);
    expect(r.median[1] as number).toBeLessThan(0.3);
  });

  it('the cov is the log-τs covariance: symmetric, positive diagonal, and the interval its ±1.96 sd', () => {
    const rng = seeded(46);
    const rounds = simulateNested(rng, SIZES, 1, TAU_W, TAU_S, SE);
    const r = penalisedMarginal((lt) => nestedLogLik(rounds, Math.exp(lt[1] as number), Math.exp(lt[0] as number)), PRIORS);
    expect(r.cov[0]?.[1]).toBeCloseTo(r.cov[1]?.[0] as number, 9);
    for (let j = 0; j < 2; j++) {
      const sd = Math.sqrt(r.cov[j]?.[j] as number);
      expect(sd).toBeGreaterThan(0);
      expect(Math.log(r.hi[j] as number) - Math.log(r.median[j] as number)).toBeCloseTo(1.96 * sd, 2);
      expect(Math.log(r.median[j] as number) - Math.log(r.lo[j] as number)).toBeCloseTo(1.96 * sd, 2);
    }
  });

  it('no data gives the priors', () => {
    const r = penalisedMarginal(() => 0, PRIORS);
    for (let j = 0; j < 2; j++) {
      const p = PRIORS[j] as { logMean: number; logSd: number };
      expect(Math.log(r.median[j] as number)).toBeCloseTo(p.logMean, 3);
      expect(Math.sqrt(r.cov[j]?.[j] as number)).toBeCloseTo(p.logSd, 3);
    }
  });
});

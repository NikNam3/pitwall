// Each profile's round and session τ, pulled toward its population's on the log scale (race-model math §4.3, R61).
import type { ProfileId } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { profileTaus } from '../../../src/shared/estimation/index.ts';
import { nestedLogLik, nestedLogLikOf, seeded, simulateNested, type NestedRound } from './support.ts';

const TAU_ROUND = 0.2;
const TAU_SESSION = 0.4;
const SE = 0.05;
const PARENT = { round: { logMean: Math.log(0.2), logSd: 1 }, session: { logMean: Math.log(0.3), logSd: 1 } };
const SPREAD = { logMean: Math.log(0.2), logSd: 1 };

type Profile = { id: ProfileId; logLik: (logTauRound: number, logTauSession: number) => number };
// ported (round 2): the likelihood over precomputed sufficient statistics (`nestedLogLikOf`), so the 200 simulations
// are not dominated by the test's own likelihood
const profileOf = (id: ProfileId, rounds: readonly NestedRound[]): Profile => {
  const ll = nestedLogLikOf(rounds);
  return { id, logLik: (lr, ls) => ll(Math.exp(lr), Math.exp(ls)) };
};
/** `sessions` sessions in rounds of two (one of one when odd). */
const sizes = (sessions: number): number[] => Array.from({ length: Math.ceil(sessions / 2) }, (_, r) => (2 * r + 1 < sessions ? 2 : 1));

describe('profileTaus', () => {
  it('profileTaus: a profile with 3 sessions keeps the population\'s τ within its prior', () => {
    const rng = seeded(61);
    const profiles: Profile[] = Array.from({ length: 20 }, (_, i) =>
      profileOf(`driver:ai:${i}`, simulateNested(rng, sizes(20), 0, TAU_ROUND, TAU_SESSION, SE)),
    );
    profiles.push(profileOf('driver:ai:99', simulateNested(rng, sizes(3), 0, TAU_ROUND, TAU_SESSION, SE)));
    const r = profileTaus(profiles, PARENT, SPREAD);
    const thin = r.byProfile['driver:ai:99'];
    expect(thin).toBeDefined();
    for (const k of ['round', 'session'] as const) {
      expect(thin?.[k].median).toBeGreaterThanOrEqual(r.population[k].lo);
      expect(thin?.[k].median).toBeLessThanOrEqual(r.population[k].hi);
    }
  });

  it('profileTaus: one with 40 sessions planted at twice the population\'s recovers its own within [lo, hi] in ≥ 80 % of 200 simulations', () => {
    const rng = seeded(62);
    const sims = 200;
    let covered = 0;
    for (let sim = 0; sim < sims; sim++) {
      // 15 profiles whose session τs scatter by 0.3 in logs around the population's, then one at twice it
      const profiles: Profile[] = Array.from({ length: 15 }, (_, i) =>
        profileOf(`driver:ai:${i}`, simulateNested(rng, sizes(20), 0, TAU_ROUND, TAU_SESSION * Math.exp(0.3 * rng.gauss()), SE)),
      );
      profiles.push(profileOf('driver:ai:99', simulateNested(rng, sizes(40), 0, TAU_ROUND, 2 * TAU_SESSION, SE)));
      const own = profileTaus(profiles, PARENT, SPREAD).byProfile['driver:ai:99']?.session;
      expect(own).toBeDefined();
      if (own !== undefined && own.lo <= 2 * TAU_SESSION && 2 * TAU_SESSION <= own.hi) covered++;
    }
    expect(covered / sims).toBeGreaterThanOrEqual(0.8);
  });

  it('a profile with none has the population\'s (R61)', () => {
    const rng = seeded(63);
    const profiles: Profile[] = Array.from({ length: 12 }, (_, i) =>
      profileOf(`car:${i}`, simulateNested(rng, sizes(20), 0, TAU_ROUND, TAU_SESSION, SE)),
    );
    profiles.push({ id: 'car:41', logLik: () => 0 });
    const r = profileTaus(profiles, PARENT, SPREAD);
    const none = r.byProfile['car:41'];
    for (const k of ['round', 'session'] as const) {
      expect((none?.[k].median as number) / r.population[k].median).toBeCloseTo(1, 2);
      expect(none?.[k].lo).toBeLessThanOrEqual(r.population[k].lo);
      expect(none?.[k].hi).toBeGreaterThanOrEqual(r.population[k].hi);
    }
    expect(r.spread.median).toBeGreaterThan(0);
  });

  it('the test\'s sufficient-statistics likelihood equals its reference', () => {
    const rounds = simulateNested(seeded(65), sizes(21), 0, TAU_ROUND, TAU_SESSION, SE);
    const fast = nestedLogLikOf(rounds);
    for (const [w, s] of [[0.01, 0.01], [0.2, 0.4], [1.5, 0.05], [3, 3]] as const) {
      expect(fast(w, s)).toBeCloseTo(nestedLogLik(rounds, w, s), 8);
    }
  });

  // ported (round 2): one seed can fall just outside the Hessian interval; coverage across 40 seeded runs instead
  it('every profile gets its posterior; the population recovers the planted pair (coverage ≥ 80 % over 40 runs, the plan's standard for [lo, hi] recovery)', () => {
    const runs = 40;
    const covered = { round: 0, session: 0 };
    for (let run = 0; run < runs; run++) {
      const rng = seeded(6400 + run);
      const profiles: Profile[] = Array.from({ length: 20 }, (_, i) =>
        profileOf(`track:${i}`, simulateNested(rng, sizes(20), 0, TAU_ROUND, TAU_SESSION, SE)),
      );
      const r = profileTaus(profiles, PARENT, SPREAD);
      expect(Object.keys(r.byProfile).sort()).toEqual(profiles.map((p) => p.id).sort());
      if (r.population.session.lo <= TAU_SESSION && TAU_SESSION <= r.population.session.hi) covered.session++;
      if (r.population.round.lo <= TAU_ROUND && TAU_ROUND <= r.population.round.hi) covered.round++;
    }
    expect(covered.session / runs).toBeGreaterThanOrEqual(0.8);
    expect(covered.round / runs).toBeGreaterThanOrEqual(0.8);
  });
});

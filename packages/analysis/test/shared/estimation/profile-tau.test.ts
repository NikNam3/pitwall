// The one-axis `profileTaus`: a named τ that stands alone (E5's τ_S, E8's τ_W), each profile's pulled toward its
// population's on the log scale, the spread of log τ between profiles learned (race-model math §4.3, R61).
import type { ProfileId } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { profileTau } from '../../../src/shared/estimation/index.ts';
import { tauLogLik, type TauGroup } from '../../../src/shared/estimation/tau.ts';
import { seeded } from './support.ts';

const PARENT = { logMean: Math.log(0.3), logSd: 1 };
const SPREAD = { logMean: Math.log(0.3), logSd: 1 };
/** Each group's own sampling variance (its estimate's). */
const V = 0.05 ** 2;

type Profile = { id: ProfileId; logLik: (logTau: number) => number };
type Rng = ReturnType<typeof seeded>;

/** `n` groups `y ~ N(0, V + τ²)`; the profile's likelihood of log τ with the groups' mean integrated out (`tauLogLik`). */
const groupsOf = (rng: Rng, n: number, tau: number): TauGroup[] =>
  Array.from({ length: n }, () => ({ y: tau * rng.gauss() + Math.sqrt(V) * rng.gauss(), v: V }));
const profileOf = (id: ProfileId, groups: readonly TauGroup[]): Profile => ({ id, logLik: (lt) => tauLogLik(groups, Math.exp(lt)) });

/** `n` observations `y ~ N(0, V + τ²)` about a known 0: a profile's likelihood of log τ (one observation informs it). */
const knownMeanProfile = (id: ProfileId, ys: readonly number[]): Profile => ({
  id,
  logLik: (lt) => {
    const s2 = V + Math.exp(2 * lt);
    let ll = 0;
    for (const y of ys) ll += -0.5 * Math.log(s2) - (0.5 * y * y) / s2;
    return ll;
  },
});

describe('profileTau', () => {
  it('recovers planted per-profile log τs and a planted between spread from simulated per-profile likelihoods', () => {
    const rng = seeded(71);
    const TAU = 0.4;
    const BETWEEN = 0.4;
    const sims = 40;
    let population = 0;
    let spread = 0;
    let profiles = 0;
    let profileCount = 0;
    for (let sim = 0; sim < sims; sim++) {
      const planted = Array.from({ length: 25 }, () => TAU * Math.exp(BETWEEN * rng.gauss()));
      const ps = planted.map((t, i) => profileOf(`track:${i}`, groupsOf(rng, 20, t)));
      const r = profileTau(ps, PARENT, SPREAD);
      if (r.population.lo <= TAU && TAU <= r.population.hi) population++;
      if (r.spread.lo <= BETWEEN && BETWEEN <= r.spread.hi) spread++;
      planted.forEach((t, i) => {
        const own = r.byProfile[`track:${i}`];
        expect(own).toBeDefined();
        if (own !== undefined && own.lo <= t && t <= own.hi) profiles++;
        profileCount++;
      });
    }
    expect(population / sims).toBeGreaterThanOrEqual(0.8);
    expect(spread / sims).toBeGreaterThanOrEqual(0.8);
    expect(profiles / profileCount).toBeGreaterThanOrEqual(0.85);
  });

  it('a profile with one observation is pulled toward the population\'s, more than one with many at the same τ', () => {
    const rng = seeded(72);
    const TAU = 0.4;
    const ps: Profile[] = Array.from({ length: 20 }, (_, i) => profileOf(`track:${i}`, groupsOf(rng, 20, TAU * Math.exp(0.1 * rng.gauss()))));
    // one observation whose own estimate is 4 × the population's: τ̂ = √(y² − V)
    const own = 4 * TAU;
    const y = Math.sqrt(own * own + V);
    ps.push(knownMeanProfile('track:98', [y]));
    // forty at the same τ
    ps.push(knownMeanProfile('track:99', Array.from({ length: 40 }, () => own * rng.gauss() + Math.sqrt(V) * rng.gauss())));
    const r = profileTau(ps, PARENT, SPREAD);
    const pop = r.population.median;
    const thin = r.byProfile['track:98']?.median as number;
    const thick = r.byProfile['track:99']?.median as number;
    expect(thin).toBeGreaterThan(pop);
    expect(thin).toBeLessThan(own);
    expect(Math.abs(Math.log(thin / pop))).toBeLessThan(Math.abs(Math.log(own / pop)));
    expect(Math.abs(Math.log(thin / pop))).toBeLessThan(Math.abs(Math.log(thick / pop)));
  });

  it('a profile with none has the population\'s, no narrower (R61)', () => {
    const rng = seeded(73);
    const ps: Profile[] = Array.from({ length: 12 }, (_, i) => profileOf(`track:${i}`, groupsOf(rng, 20, 0.4 * Math.exp(0.3 * rng.gauss()))));
    ps.push({ id: 'track:41', logLik: () => 0 });
    const r = profileTau(ps, PARENT, SPREAD);
    const none = r.byProfile['track:41'];
    expect(none).toBeDefined();
    expect((none?.median as number) / r.population.median).toBeCloseTo(1, 2);
    expect(none?.lo).toBeLessThanOrEqual(r.population.lo);
    expect(none?.hi).toBeGreaterThanOrEqual(r.population.hi);
    expect(r.spread.median).toBeGreaterThan(0);
  });
});

// The between-group spread τ with few groups (race-model math §4.3): a grid posterior, never DerSimonian–Laird.
import { describe, expect, it } from 'vitest';
import { tauPosterior, tMarginal, type TauGroup } from '../../../src/shared/estimation/index.ts';
import { tauLogLik, weightedTauLogLik, type WeightedTauGroup } from '../../../src/shared/estimation/tau.ts';
import { seeded } from './support.ts';

const Z_QUARTILE = 0.6745;

describe('tauPosterior', () => {
  it('tauPosterior: 8 groups with τ 0.4 recover it within [lo, hi] in ≥ 90 % of 200 simulations', () => {
    const rng = seeded(7);
    const prior = { logMean: Math.log(0.3), logSd: 1 };
    const se = 0.15;
    let covered = 0;
    for (let sim = 0; sim < 200; sim++) {
      const groups: TauGroup[] = [];
      for (let i = 0; i < 8; i++) groups.push({ y: 1 + 0.4 * rng.gauss() + se * rng.gauss(), v: se * se });
      const p = tauPosterior(groups, prior);
      expect(p.lo).toBeLessThanOrEqual(p.median);
      expect(p.median).toBeLessThanOrEqual(p.hi);
      if (p.lo <= 0.4 && 0.4 <= p.hi) covered++;
    }
    expect(covered / 200).toBeGreaterThanOrEqual(0.9);
  });

  it('3 identical groups give a median > 0 (never collapsing to τ = 0)', () => {
    const groups = [1, 1, 1].map((y) => ({ y, v: 0.01 }));
    const p = tauPosterior(groups, { logMean: Math.log(0.3), logSd: 1 });
    expect(p.lo).toBeGreaterThan(0);
    expect(p.median).toBeGreaterThan(0);
    expect(p.median).toBeGreaterThan(0.05);
  });

  it("tauPosterior with 2 groups and a wide prior stays wide (its median within the prior's middle half, never collapsing to the groups' small spread)", () => {
    const prior = { logMean: Math.log(0.4), logSd: 0.5 };
    const groups = [
      { y: 0, v: 0.01 },
      { y: 0.05, v: 0.01 },
    ];
    const p = tauPosterior(groups, prior);
    expect(p.median).toBeGreaterThanOrEqual(Math.exp(prior.logMean - Z_QUARTILE * prior.logSd));
    expect(p.median).toBeLessThanOrEqual(Math.exp(prior.logMean + Z_QUARTILE * prior.logSd));
    expect(p.hi / p.lo).toBeGreaterThan(4);
  });

  it('no group gives the prior itself', () => {
    const prior = { logMean: Math.log(0.4), logSd: 0.5 };
    const p = tauPosterior([], prior);
    expect(p.median).toBeCloseTo(0.4, 2);
    expect(Math.abs(p.lo / Math.exp(prior.logMean - 1.96 * prior.logSd) - 1)).toBeLessThan(0.02);
    expect(Math.abs(p.hi / Math.exp(prior.logMean + 1.96 * prior.logSd) - 1)).toBeLessThan(0.02);
  });

  it('with ν 1000 the t likelihood gives the normal posterior (math §3.2)', () => {
    const rng = seeded(9);
    const prior = { logMean: Math.log(0.3), logSd: 1 };
    const groups: TauGroup[] = Array.from({ length: 10 }, () => ({ y: 0.4 * rng.gauss() + 0.1 * rng.gauss(), v: 0.01 }));
    const n = tauPosterior(groups, prior);
    const t = tauPosterior(groups, prior, 1201, 1000);
    expect(t.median / n.median).toBeCloseTo(1, 2);
    expect(t.lo / n.lo).toBeCloseTo(1, 1);
    expect(t.hi / n.hi).toBeCloseTo(1, 1);
  });

  it('with ν 4 one group 8 τ out widens τ less than the normal likelihood does (R17)', () => {
    const rng = seeded(10);
    const prior = { logMean: Math.log(0.3), logSd: 1 };
    const groups: TauGroup[] = Array.from({ length: 12 }, () => ({ y: 0.3 * rng.gauss(), v: 0.0025 }));
    groups.push({ y: 8 * 0.3, v: 0.0025 });
    const n = tauPosterior(groups, prior);
    const t = tauPosterior(groups, prior, 1201, 4);
    expect(t.median).toBeLessThan(n.median);
    expect(t.median).toBeGreaterThan(0);
  });

  it('many groups narrow τ toward the truth', () => {
    const rng = seeded(5);
    const groups: TauGroup[] = Array.from({ length: 60 }, () => ({ y: 0.4 * rng.gauss() + 0.05 * rng.gauss(), v: 0.0025 }));
    const p = tauPosterior(groups, { logMean: Math.log(1), logSd: 1 });
    expect(p.lo).toBeLessThan(0.4);
    expect(p.hi).toBeGreaterThan(0.4);
    expect(p.hi - p.lo).toBeLessThan(0.25);
  });
});

describe('weightedTauLogLik (AGEW; math §9.6, R26): each group carries its age weight', () => {
  it('every weight 1 is tauLogLik exactly: normal levels and Student-t (ν 4), one, two and many groups, at τ from 1e-4 to 1', () => {
    const rng = seeded(11);
    for (const n of [1, 2, 3, 7]) {
      const groups: TauGroup[] = Array.from({ length: n }, () => ({ y: 0.01 * rng.gauss(), v: 1e-5 * (1 + rng.next()) }));
      const weighted = groups.map((g) => ({ ...g, a: 1 }));
      for (const tau of [1e-4, 1e-3, 0.01, 0.1, 1]) {
        for (const nu of [undefined, Number.POSITIVE_INFINITY, 4]) {
          expect(weightedTauLogLik(weighted, tau, nu), `${n} groups, τ ${tau}, ν ${nu}`).toBe(tauLogLik(groups, tau, nu));
        }
      }
    }
  });

  it('no group is 0', () => {
    expect(weightedTauLogLik([], 0.01)).toBe(0);
    expect(weightedTauLogLik([], 0.01, 4)).toBe(0);
  });

  // The ruled convention (AGEW Q1 (c), relative power): ā · log ∫ Π_i p_i(μ)^{a_i/ā} dμ, ā = the groups' mean weight,
  // p_i(μ) = tMarginal(y_i − μ, √v_i, τ, ν), μ flat; on tauLogLik's own additive convention (its normal form drops a
  // constant of the group count), so every weight c is c × tauLogLik.

  it('every weight c is c × tauLogLik (to 1e-12 relative): normal and Student-t (ν 4), one, two and many groups', () => {
    const rng = seeded(12);
    for (const n of [1, 2, 3, 7]) {
      const groups: TauGroup[] = Array.from({ length: n }, () => ({ y: 0.01 * rng.gauss(), v: 1e-5 * (1 + rng.next()) }));
      for (const c of [0.001, 0.3, 0.7, 2]) {
        const weighted = groups.map((g) => ({ ...g, a: c }));
        for (const tau of [1e-4, 1e-3, 0.01, 0.1, 1]) {
          for (const nu of [undefined, 4]) {
            const want = c * tauLogLik(groups, tau, nu);
            const got = weightedTauLogLik(weighted, tau, nu);
            expect(Math.abs(got - want), `${n} groups, c ${c}, τ ${tau}, ν ${nu}: ${got} vs ${want}`).toBeLessThanOrEqual(1e-12 * (1 + Math.abs(want)));
          }
        }
      }
    }
  });

  it('scaling every weight by c scales the result by c (only the ratios a_i/ā shape the integrand)', () => {
    const rng = seeded(13);
    for (const n of [2, 3, 6]) {
      const weighted: WeightedTauGroup[] = Array.from({ length: n }, () => ({
        y: 0.01 * rng.gauss(),
        v: 1e-5 * (1 + rng.next()),
        a: 0.05 + 0.95 * rng.next(),
      }));
      for (const c of [0.01, 0.5, 3]) {
        const scaled = weighted.map((g) => ({ ...g, a: c * g.a }));
        for (const tau of [1e-3, 0.01, 0.1]) {
          for (const nu of [undefined, 4]) {
            const want = c * weightedTauLogLik(weighted, tau, nu);
            const got = weightedTauLogLik(scaled, tau, nu);
            expect(Math.abs(got - want), `${n} groups, c ${c}, τ ${tau}, ν ${nu}`).toBeLessThanOrEqual(1e-10 * (1 + Math.abs(want)));
          }
        }
      }
    }
  });

  it('weights (2, 1): ā 1.5 times the log of ∫ p_1^{4/3} p_2^{2/3} dμ by numeric quadrature (to 1e-6), normal and Student-t (ν 4)', () => {
    const groups: TauGroup[] = [
      { y: 0.012, v: 2e-5 },
      { y: -0.004, v: 1.2e-5 },
    ];
    const weighted: WeightedTauGroup[] = [
      { ...(groups[0] as TauGroup), a: 2 },
      { ...(groups[1] as TauGroup), a: 1 },
    ];
    for (const tau of [0.003, 0.01, 0.05]) {
      for (const nu of [undefined, 4]) {
        // tauLogLik's own constant: its value minus the exact log integral of the unweighted product
        const offset = tauLogLik(groups, tau, nu) - logIntegral(groups, [1, 1], tau, nu);
        const want = 1.5 * (logIntegral(groups, [4 / 3, 2 / 3], tau, nu) + offset);
        const got = weightedTauLogLik(weighted, tau, nu);
        expect(Math.abs(got - want), `τ ${tau}, ν ${nu}: ${got} vs ${want}`).toBeLessThan(1e-6);
      }
    }
  });

  it('at ā = 1 a group of weight 2 among weight-1 groups is that group duplicated (weights 2, 1, 1, 0: the weight-0 group adds nothing)', () => {
    const groups: TauGroup[] = [
      { y: 0.012, v: 2e-5 },
      { y: -0.004, v: 1.2e-5 },
      { y: 0.003, v: 1.6e-5 },
      { y: -0.02, v: 1e-5 },
    ];
    const [a, b, c, d] = groups as [TauGroup, TauGroup, TauGroup, TauGroup];
    const weighted: WeightedTauGroup[] = [
      { ...a, a: 2 },
      { ...b, a: 1 },
      { ...c, a: 1 },
      { ...d, a: 0 },
    ];
    for (const tau of [0.003, 0.01, 0.05]) {
      for (const nu of [undefined, 4]) {
        const want = tauLogLik([a, a, b, c], tau, nu);
        const got = weightedTauLogLik(weighted, tau, nu);
        // Student-t with more than a pair: tauLogLik's own 8-node Gauss–Hermite is ~5e-5 off the exact integral here
        const tol = nu === undefined ? 1e-6 : 1e-4;
        expect(Math.abs(got - want), `τ ${tau}, ν ${nu}: ${got} vs ${want}`).toBeLessThan(tol * (1 + Math.abs(want)));
      }
    }
  });
});

/**
 * log ∫ Π_i p_i(μ)^{e_i} dμ, p_i(μ) = tMarginal(y_i − μ, √v_i, τ, ν) (ν undefined: normal), by composite Simpson over
 * μ within ± 80 of the widest group's scale √(v + τ²) around the groups' mean: the test's own quadrature.
 */
const logIntegral = (groups: readonly TauGroup[], exponents: readonly number[], tau: number, nu: number | undefined): number => {
  const df = nu ?? Number.POSITIVE_INFINITY;
  const centre = groups.reduce((s, g) => s + g.y, 0) / groups.length;
  const scale = Math.max(...groups.map((g) => Math.sqrt(g.v + tau * tau)));
  const half = 80 * scale;
  const steps = 40_000; // even
  const h = (2 * half) / steps;
  const logs = new Float64Array(steps + 1);
  let max = Number.NEGATIVE_INFINITY;
  for (let k = 0; k <= steps; k++) {
    const mu = centre - half + k * h;
    let s = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i] as TauGroup;
      s += (exponents[i] as number) * tMarginal(g.y - mu, Math.sqrt(g.v), tau, df);
    }
    logs[k] = s;
    if (s > max) max = s;
  }
  let sum = 0;
  for (let k = 0; k <= steps; k++) {
    const w = k === 0 || k === steps ? 1 : k % 2 === 1 ? 4 : 2;
    sum += w * Math.exp((logs[k] as number) - max);
  }
  return max + Math.log((sum * h) / 3);
};

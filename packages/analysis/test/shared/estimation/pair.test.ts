// A pair's exact likelihood of τ (race model Plan 2; math §3 "Learning τ_S and τ_W", §3.2; R25, R61; C43; supervisor
// ruling, E5 round 2 Req 5): two levels `y = μ + u + e` of one group (the push sessions of one round), `u ~ t_ν(0, τ)`
// each, `e` their measurement errors with summed variance `v`, μ flat and integrated out, give the density of their
// difference `d = y_1 − y_2`; `pairLogLik(d, v, τ, ν)` is it, one owner in `shared/estimation` (E5's τ_S, E8's τ_W).
// And `tauLogLik` with ν (Student-t levels) is smooth in τ for a symmetric pair, so its posterior has a real width.
import { describe, expect, it } from 'vitest';
import { pairLogLik, profileTau } from '../../../src/shared/estimation/index.ts';
import { logNormal, logStudent } from '../../../src/shared/estimation/quadrature.ts';
import { tauLogLik, type TauGroup } from '../../../src/shared/estimation/tau.ts';

/** The density of `d` by direct integration: `∫∫ t_ν(u₁; τ) t_ν(u₂; τ) N(d − u₁ + u₂; v) du₁ du₂` (a 1201² grid). */
const numericLogLik = (d: number, v: number, tau: number, nu: number): number => {
  const half = 60 * tau + 10 * Math.sqrt(v) + Math.abs(d);
  const n = 1200;
  const h = (2 * half) / n;
  const t = Array.from({ length: n + 1 }, (_, i) => Math.exp(logStudent(-half + i * h, tau, nu)));
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const u1 = -half + i * h;
    for (let j = 0; j <= n; j++) s += (t[i] as number) * (t[j] as number) * Math.exp(logNormal(d - u1 + (-half + j * h), v));
  }
  return Math.log(s * h * h);
};

/** The largest |second difference| of `f` over log τ in [log lo, log hi] at step `step`. */
const roughness = (f: (logTau: number) => number, lo: number, hi: number, step = 0.01): number => {
  const xs: number[] = [];
  for (let lt = Math.log(lo); lt <= Math.log(hi); lt += step) xs.push(f(lt));
  let max = 0;
  for (let k = 2; k < xs.length; k++) max = Math.max(max, Math.abs((xs[k] as number) - 2 * (xs[k - 1] as number) + (xs[k - 2] as number)));
  return max;
};

/** A symmetric pair: levels ± d/2, each with half the summed error variance `v`. */
const symmetric = (d: number, v: number): TauGroup[] => [
  { y: d / 2, v: v / 2 },
  { y: -d / 2, v: v / 2 },
];

const PRIOR = { logMean: Math.log(0.0044), logSd: 1 };
const SPREAD = { logMean: Math.log(0.5), logSd: 0.7 };

describe('pairLogLik: the exact density of a pair difference, Student-t levels (R25)', () => {
  it('ν = ∞: the normal, N(d; 0, v + 2τ²)', () => {
    for (const [d, v, tau] of [
      [0.01, 1e-6, 0.004],
      [0, 4e-6, 0.002],
      [-0.03, 1e-6, 0.01],
    ] as const) {
      expect(pairLogLik(d, v, tau, Number.POSITIVE_INFINITY)).toBeCloseTo(logNormal(d, v + 2 * tau * tau), 12);
    }
  });

  it('matches the density by direct integration at ν 4 and ν 10, in the core and in the tail', () => {
    for (const [d, v, tau, nu, tol] of [
      [0.001, 1e-6, 0.004, 4, 0.005],
      [0.01, 1e-6, 0.004, 4, 0.005],
      [0.01, 1e-6, 0.004, 10, 0.005],
      [0.03, 1e-6, 0.004, 4, 0.05],
    ] as const) {
      expect(Math.abs(pairLogLik(d, v, tau, nu) - numericLogLik(d, v, tau, nu)), `d ${d} τ ${tau} ν ${nu}`).toBeLessThan(tol);
    }
  });

  it('a large ν approaches the normal', () => {
    expect(Math.abs(pairLogLik(0.01, 1e-6, 0.004, 1e4) - logNormal(0.01, 1e-6 + 2 * 0.004 ** 2))).toBeLessThan(0.01);
  });

  it('is smooth in τ: no jump over log τ from 0.01 % to 10 %', () => {
    expect(roughness((lt) => pairLogLik(0.012, 1e-6, Math.exp(lt), 4), 1e-4, 0.1)).toBeLessThan(0.02);
  });
});

describe("tauLogLik with ν: a symmetric pair's likelihood is smooth and its profileTau posterior has a real width", () => {
  it('a symmetric pair at ν 4 is smooth in τ (no jump where the levels\' mean stops being its mode)', () => {
    for (const d of [0.004, 0.012, 0.03]) {
      expect(roughness((lt) => tauLogLik(symmetric(d, 1e-6), Math.exp(lt), 4), 1e-4, 0.1), `d ${d}`).toBeLessThan(0.02);
    }
  });

  it("a symmetric pair's likelihood rises and falls once: one maximum over log τ", () => {
    const xs: number[] = [];
    for (let lt = Math.log(1e-4); lt <= Math.log(0.1); lt += 0.01) xs.push(tauLogLik(symmetric(0.012, 1e-6), Math.exp(lt), 4));
    let turns = 0;
    for (let k = 2; k < xs.length; k++) if (Math.sign((xs[k] as number) - (xs[k - 1] as number)) * Math.sign((xs[k - 1] as number) - (xs[k - 2] as number)) < 0) turns++;
    expect(turns).toBeLessThanOrEqual(1);
  });

  it('one symmetric pair cannot pin τ: its profileTau posterior, by tauLogLik or by pairLogLik, has a real width', () => {
    const d = 0.012;
    const v = 1e-6;
    for (const logLik of [(lt: number) => tauLogLik(symmetric(d, v), Math.exp(lt), 4), (lt: number) => pairLogLik(d, v, Math.exp(lt), 4)]) {
      const p = profileTau([{ id: 'track:1', logLik }], PRIOR, SPREAD).byProfile['track:1'];
      expect(p).toBeDefined();
      expect(p!.lo).toBeLessThan(p!.median);
      expect(p!.median).toBeLessThan(p!.hi);
      expect(p!.hi / p!.lo).toBeGreaterThan(2);
    }
  });

  it('a symmetric pair: tauLogLik with ν and the exact pair density agree up to a constant within 0.25 nats (its μ integrated, not taken at a saddle)', () => {
    const devs: number[] = [];
    for (let lt = Math.log(1e-4); lt <= Math.log(0.1); lt += 0.05) devs.push(tauLogLik(symmetric(0.012, 1e-6), Math.exp(lt), 4) - pairLogLik(0.012, 1e-6, Math.exp(lt), 4));
    expect(Math.max(...devs) - Math.min(...devs)).toBeLessThan(0.25);
  });
});

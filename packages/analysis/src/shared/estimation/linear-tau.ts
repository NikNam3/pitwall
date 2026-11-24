// The linear family with its levels' τs learned (race-model math §3, §8.2; E4, E8; M2 ruling Q1: the grid is Plan 2's).
import { linearMarginal, roundIndex, type LinearEstimate, type LinearStat } from './linear.ts';
import { invertSymmetric, multiply } from './matrix.ts';
import { penalisedMarginal } from './penalised.ts';
import { logNormal, logStudent } from './quadrature.ts';
import { tWeight } from './student.ts';
import { gridPosterior, tauPosterior, type TauPosterior } from './tau.ts';
import type { Prior, TauPrior } from './types.ts';

/**
 * `penalisedMarginal` over (τ_S, τ_W), t levels (ν); a τ given as a number is fixed (E8: E5's τ_S, so τ_S has one
 * estimator, review F6; E8's step 2 fixes τ_W too, review J7); one τ learned → the grid, none → neither. A fixed τ's
 * posterior is `null`.
 */
export type LinearTauEstimate = LinearEstimate & { tauSession: TauPosterior | null; tauRound: TauPosterior | null };

/** The one-τ grid's points (each point a fixed-point solve). */
const GRID_N = 401;
const MAX_ITERATIONS = 200;
const TOLERANCE = 1e-10;

/**
 * The scale mixture's weights of every level and coefficient. One `linearTau` call starts each fixed point from the
 * previous one's (the same sequence of calls every run, so deterministic; converged to `TOLERANCE` from any start).
 */
type Weights = { session: Float64Array; round: Float64Array; coefficient: Float64Array };
const weightsOf = (s: LinearStat, p: number): Weights => ({
  session: new Float64Array(s.groups.length).fill(1),
  round: new Float64Array(roundIndex(s).count).fill(1),
  coefficient: new Float64Array(p).fill(1),
});

/**
 * The fit at fixed τs: `y = Xβ + u_round + u_session + e`, every level Student-t (ν) and every coefficient's deviation
 * from its prior Student-t (scale its sd), all at the scale mixture's fixed point (each weight `(ν + 1) / (ν + r²)` from
 * its posterior mode). `log`: the Laplace log marginal likelihood (the working normal model's exactly, plus each t
 * density in place of its working normal one).
 */
const fixedPoint = (
  s: LinearStat,
  priors: readonly Prior[],
  tauS: number,
  tauW: number,
  sigma: number,
  nu: number,
  start?: Weights,
): LinearEstimate & { log: number } => {
  const p = priors.length;
  const { roundOf, count } = roundIndex(s);
  const ng = s.groups.length;
  const w = start ?? weightsOf(s, p);
  const lambdaS = w.session;
  const lambdaW = w.round;
  const lambdaB = w.coefficient;
  const sessionVar = new Float64Array(ng);
  const roundVar = new Float64Array(count);
  const uS = new Float64Array(ng);
  const uW = new Float64Array(count);
  const inv2 = 1 / (sigma * sigma);
  const heavy = Number.isFinite(nu);
  let m = linearMarginal(s, p, sigma, sessionVar, roundVar, roundOf, count);
  let cov: number[][] = [];
  let beta: number[] = [];
  let rhs: number[] = [];
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    for (let g = 0; g < ng; g++) sessionVar[g] = (tauS * tauS) / (lambdaS[g] as number);
    for (let r = 0; r < count; r++) roundVar[r] = (tauW * tauW) / (lambdaW[r] as number);
    m = linearMarginal(s, p, sigma, sessionVar, roundVar, roundOf, count);
    const a = m.a.map((row) => [...row]);
    rhs = [...m.b];
    priors.forEach((pr, j) => {
      const precision = (lambdaB[j] as number) / (pr.sd * pr.sd);
      (a[j] as number[])[j] = ((a[j] as number[])[j] as number) + precision;
      rhs[j] = (rhs[j] as number) + pr.mean * precision;
    });
    cov = invertSymmetric(a);
    beta = multiply(cov, rhs);
    if (!heavy) break;
    // the levels' posterior modes given β̂: each round's, then each session's given its round's
    let change = 0;
    const { g, h, q } = m.rounds;
    for (let ri = 0; ri < count; ri++) {
      let gb = 0;
      for (let j = 0; j < p; j++) gb += (g[ri * p + j] as number) * (beta[j] as number);
      const w2 = roundVar[ri] as number;
      const u = (w2 * ((h[ri] as number) - gb)) / (1 + w2 * (q[ri] as number));
      uW[ri] = u;
      const next = tauW > 0 ? tWeight(u / tauW, nu) : 1;
      change = Math.max(change, Math.abs(next - (lambdaW[ri] as number)));
      lambdaW[ri] = next;
    }
    s.groups.forEach((grp, gi) => {
      let xb = 0;
      for (let j = 0; j < p; j++) xb += (grp.xtw1[j] as number) * (beta[j] as number);
      const ratio = (sessionVar[gi] as number) * inv2;
      const u = (ratio * (grp.ytw1 - xb - grp.sw * (uW[roundOf[gi] as number] as number))) / (1 + ratio * grp.sw);
      uS[gi] = u;
      const next = tauS > 0 ? tWeight(u / tauS, nu) : 1;
      change = Math.max(change, Math.abs(next - (lambdaS[gi] as number)));
      lambdaS[gi] = next;
    });
    priors.forEach((pr, j) => {
      const next = tWeight(((beta[j] as number) - pr.mean) / pr.sd, nu);
      change = Math.max(change, Math.abs(next - (lambdaB[j] as number)));
      lambdaB[j] = next;
    });
    if (change < TOLERANCE) break;
  }
  // log p(y) of the working model: −½ [log|V| + log|Λ| + log|A + Λ⁻¹| + yᵀV⁻¹y + mᵀΛ⁻¹m − rhsᵀ (A + Λ⁻¹)⁻¹ rhs]
  let logPrior = 0;
  let mPm = 0;
  priors.forEach((pr, j) => {
    const variance = (pr.sd * pr.sd) / (lambdaB[j] as number);
    logPrior += Math.log(variance);
    mPm += (pr.mean * pr.mean) / variance;
  });
  let logDetCov = 0;
  {
    // log|A + Λ⁻¹| = −log|cov|: by the cov's Cholesky
    const l = cov.map((row) => [...row]);
    for (let i = 0; i < p; i++) {
      for (let j = 0; j <= i; j++) {
        let v = (l[i] as number[])[j] as number;
        for (let k = 0; k < j; k++) v -= ((l[i] as number[])[k] as number) * ((l[j] as number[])[k] as number);
        if (i === j) {
          const d = Math.sqrt(Math.max(v, Number.MIN_VALUE));
          (l[i] as number[])[i] = d;
          logDetCov += 2 * Math.log(d);
        } else (l[i] as number[])[j] = v / ((l[j] as number[])[j] as number);
      }
    }
  }
  let quad = 0;
  for (let j = 0; j < p; j++) quad += (rhs[j] as number) * (beta[j] as number);
  let log = -0.5 * (m.logDet + logPrior - logDetCov + m.c + mPm - quad);
  if (heavy) {
    if (tauW > 0) for (let r = 0; r < count; r++) log += logStudent(uW[r] as number, tauW, nu) - logNormal(uW[r] as number, roundVar[r] as number);
    if (tauS > 0) for (let g = 0; g < ng; g++) log += logStudent(uS[g] as number, tauS, nu) - logNormal(uS[g] as number, sessionVar[g] as number);
    priors.forEach((pr, j) => {
      const d = (beta[j] as number) - pr.mean;
      log += logStudent(d, pr.sd, nu) - logNormal(d, (pr.sd * pr.sd) / (lambdaB[j] as number));
    });
  }
  return { beta, cov, spread: cov.map((row, j) => Math.sqrt(row[j] as number)), log };
};

export const linearTau = (
  s: LinearStat,
  priors: readonly Prior[],
  tau: { session: number | TauPrior; round: number | TauPrior },
  sigma: number,
  nu: number,
): LinearTauEstimate => {
  if (s.groups.length > 0 && s.p !== priors.length) throw new Error('linear: one prior per coefficient');
  const learnS = typeof tau.session !== 'number';
  const learnW = typeof tau.round !== 'number';
  const fixedS = typeof tau.session === 'number' ? tau.session : 0;
  const fixedW = typeof tau.round === 'number' ? tau.round : 0;
  if (s.groups.length === 0) {
    const fit = fixedPoint(s, priors, 1, 1, sigma, nu);
    return {
      beta: fit.beta,
      cov: fit.cov,
      spread: fit.spread,
      tauSession: typeof tau.session === 'number' ? null : tauPosterior([], tau.session),
      tauRound: typeof tau.round === 'number' ? null : tauPosterior([], tau.round),
    };
  }
  let tauSession: TauPosterior | null = null;
  let tauRound: TauPosterior | null = null;
  const warm = weightsOf(s, priors.length);
  if (typeof tau.session !== 'number' && typeof tau.round !== 'number') {
    const r = penalisedMarginal(
      (lt) => fixedPoint(s, priors, Math.exp(lt[0] as number), Math.exp(lt[1] as number), sigma, nu, warm).log,
      [tau.session, tau.round],
    );
    tauSession = { median: r.median[0] as number, lo: r.lo[0] as number, hi: r.hi[0] as number };
    tauRound = { median: r.median[1] as number, lo: r.lo[1] as number, hi: r.hi[1] as number };
  } else if (typeof tau.session !== 'number') {
    tauSession = gridPosterior((lt) => fixedPoint(s, priors, Math.exp(lt), fixedW, sigma, nu, warm).log, tau.session, GRID_N);
  } else if (typeof tau.round !== 'number') {
    tauRound = gridPosterior((lt) => fixedPoint(s, priors, fixedS, Math.exp(lt), sigma, nu, warm).log, tau.round, GRID_N);
  }
  const tS = learnS ? (tauSession as TauPosterior).median : fixedS;
  const tW = learnW ? (tauRound as TauPosterior).median : fixedW;
  const fit = fixedPoint(s, priors, tS, tW, sigma, nu, warm);
  return { beta: fit.beta, cov: fit.cov, spread: fit.spread, tauSession, tauRound };
};

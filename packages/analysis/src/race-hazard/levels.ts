// The round and session levels of `race-hazard`'s kind-1 entries (race model Plan 2 E15; math §3, §3.2, §4.3; R25, R43,
// R61, R62): per track, each round's level `u_w ~ t_ν(0, τ_round)` and each session's `d_s ~ t_ν(0, τ_session)` around
// the track's value `θ` (the log-rate for the hazards, R43; the log-duration for the durations, levelUnit
// dimensionless), integrated out by the Laplace approximation over the nested levels. It gives `profileTaus` each
// track's marginal likelihood of its two τs (so a round of two races, a sprint weekend, separates the session level
// from the round level), and θ's likelihood on a grid for the Student-t pull toward the parent (R65).
import { logStudent } from '../shared/estimation/quadrature.ts';
import { tWeight } from '../shared/estimation/student.ts';

/**
 * One session's observation of `θ + u_w + d_s`: counts over exposure (Poisson on the log-rate), a normal value, or a
 * scatter (`ss` the sum of squared deviations with `df` degrees of freedom, `ss ~ (σ² + rounding) χ²_df` on the
 * log-scatter η = log σ, `rounding` each value's known resolution as a variance; Q4 A ruling Q1 a, Q5 C). A counts
 * observation's age weight `weight` (default 1) multiplies every precision of its session, as `rateLaplace`'s: its
 * log-likelihood × weight, its session level's scale τ_session / √weight.
 */
export type LevelObs =
  | { kind: 'counts'; events: number; exposure: number; weight?: number }
  | { kind: 'normal'; y: number; v: number }
  | { kind: 'scatter'; ss: number; df: number; rounding: number };

/** The session level's scale of one observation: τ_session, over √weight for a weighted counts observation. */
const sessionTau = (o: LevelObs, tauSession: number): number => (o.kind === 'counts' && o.weight !== undefined && o.weight !== 1 ? tauSession / Math.sqrt(o.weight) : tauSession);

/** A track's sessions grouped by round. */
export type LevelRounds = readonly (readonly LevelObs[])[];

/** The latent levels at the last mode (a warm start for the next call over the same rounds). */
export type LevelState = { theta: number; u: Float64Array; d: Float64Array };

const MAX_ITERATIONS = 100;
const TOLERANCE = 1e-10;
/** A Newton step moves no level more than this (log units). */
const MAX_STEP = 2;

export const levelState = (rounds: LevelRounds, theta = 0): LevelState => ({
  theta,
  u: new Float64Array(rounds.length),
  d: new Float64Array(rounds.reduce((n, r) => n + r.length, 0)),
});

/** One observation at η: its log-likelihood (up to a constant), its gradient and its curvature (−second derivative). */
const at = (o: LevelObs, eta: number): { ll: number; g: number; h: number } => {
  if (o.kind === 'counts') {
    const w = o.weight ?? 1;
    const mu = w * o.exposure * Math.exp(eta);
    return { ll: w * o.events * eta - mu, g: w * o.events - mu, h: mu };
  }
  if (o.kind === 'scatter') {
    // V = σ² + rounding; ll = −(df/2) log V − ss / (2V); a = σ² / V = ∂ log V / ∂(2η)
    const s = Math.exp(2 * eta);
    const v = s + o.rounding;
    const a = s / v;
    const q = o.ss / v;
    const exact = 2 * a * ((1 - a) * o.df - (1 - 2 * a) * q);
    // the exact curvature where positive, else the expected one (2 a² df)
    return { ll: -0.5 * o.df * Math.log(v) - 0.5 * q, g: a * (q - o.df), h: exact > 0 ? exact : 2 * a * a * o.df };
  }
  const r = o.y - eta;
  return { ll: (-0.5 * r * r) / o.v, g: r / o.v, h: 1 / o.v };
};

/** A t level's mixture precision and its curvature (the exact one where positive, as `rateLaplace`). */
const levelCurvature = (x: number, tau: number, nu: number): { prec: number; curv: number } => {
  const c2 = tau * tau;
  const prec = tWeight(x / tau, nu) / c2;
  if (!Number.isFinite(nu)) return { prec, curv: prec };
  const a = nu * c2 + x * x;
  const exact = ((nu + 1) * (nu * c2 - x * x)) / (a * a);
  return { prec, curv: exact > 0 ? exact : prec };
};

/**
 * The Laplace log marginal likelihood of the rounds' observations (up to a constant the same for every τ and θ), the
 * levels integrated out; `theta` either fixed (`{ fixed }`) or integrated against its prior (`{ prior }`: normal; `null`:
 * flat). Returns θ's mode and sd (the fixed θ and 0 when fixed). Newton on (θ, u, d) by eliminating the tree's leaves
 * (each session's level, then each round's), each level's curvature its mixture weight's where the exact one is not
 * positive; the log determinant from the mixture weights.
 */
export function nestedLaplace(
  rounds: LevelRounds,
  tauRound: number,
  tauSession: number,
  nu: number,
  theta: { fixed: number } | { prior: { mean: number; sd: number } | null },
  state: LevelState,
): { log: number; theta: number; sd: number } {
  const fixed = 'fixed' in theta;
  const prior = fixed ? null : theta.prior;
  const p0 = prior === null ? 0 : 1 / (prior.sd * prior.sd);
  const { u, d } = state;
  let th = fixed ? theta.fixed : state.theta;
  const nw = rounds.length;
  const gu = new Float64Array(nw);
  const aw = new Float64Array(nw);
  const kw = new Float64Array(nw);
  const nd = d.length;
  const gd = new Float64Array(nd);
  const dd = new Float64Array(nd);
  const hd = new Float64Array(nd);
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    let gTh = prior === null ? 0 : -(th - prior.mean) * p0;
    let hTh = p0;
    let s = 0;
    for (let w = 0; w < nw; w++) {
      const round = rounds[w] as readonly LevelObs[];
      const uw = u[w] as number;
      let K = 0;
      let G = 0;
      for (const o of round) {
        const ds = d[s] as number;
        const ob = at(o, th + uw + ds);
        const lv = levelCurvature(ds, sessionTau(o, tauSession), nu);
        const g = ob.g - lv.prec * ds;
        const D = ob.h + lv.curv;
        gd[s] = g;
        dd[s] = D;
        hd[s] = ob.h;
        K += (ob.h * lv.curv) / D;
        G += ob.g - (ob.h * g) / D;
        s++;
      }
      const lu = levelCurvature(uw, tauRound, nu);
      aw[w] = K + lu.curv;
      kw[w] = K;
      gu[w] = G - lu.prec * uw;
      hTh += K - (K * K) / (aw[w] as number);
      gTh += G - (K * (gu[w] as number)) / (aw[w] as number);
    }
    const dTh = fixed || !(hTh > 0) ? 0 : gTh / hTh;
    // the steps, at most MAX_STEP for any level
    let biggest = Math.abs(dTh);
    s = 0;
    for (let w = 0; w < nw; w++) {
      const du = ((gu[w] as number) - (kw[w] as number) * dTh) / (aw[w] as number);
      gu[w] = du;
      biggest = Math.max(biggest, Math.abs(du));
      for (let k = 0; k < (rounds[w] as readonly LevelObs[]).length; k++) {
        const step = ((gd[s] as number) - (hd[s] as number) * (du + dTh)) / (dd[s] as number);
        gd[s] = step;
        biggest = Math.max(biggest, Math.abs(step));
        s++;
      }
    }
    const f = biggest > MAX_STEP ? MAX_STEP / biggest : 1;
    th += f * dTh;
    for (let w = 0; w < nw; w++) u[w] = (u[w] as number) + f * (gu[w] as number);
    for (let k = 0; k < nd; k++) d[k] = (d[k] as number) + f * (gd[k] as number);
    if (biggest * f < TOLERANCE) break;
  }
  // log p ≈ f(θ̂, û, d̂) − ½ log det H, H with the mixture weights' curvature
  let log = 0;
  let logDet = 0;
  let hTh = p0;
  let s = 0;
  for (let w = 0; w < nw; w++) {
    const round = rounds[w] as readonly LevelObs[];
    const uw = u[w] as number;
    let K = 0;
    for (const o of round) {
      const ds = d[s] as number;
      const ob = at(o, th + uw + ds);
      const ts = sessionTau(o, tauSession);
      const prec = tWeight(ds / ts, nu) / (ts * ts);
      const D = ob.h + prec;
      log += ob.ll + logStudent(ds, ts, nu);
      logDet += Math.log(D);
      K += (ob.h * prec) / D;
      s++;
    }
    const a = K + tWeight(uw / tauRound, nu) / (tauRound * tauRound);
    log += logStudent(uw, tauRound, nu);
    logDet += Math.log(a);
    hTh += K - (K * K) / a;
  }
  if (prior !== null) log += -0.5 * (th - prior.mean) ** 2 * p0 + 0.5 * Math.log(p0);
  if (!fixed) logDet += Math.log(hTh);
  state.theta = th;
  return { log: log - 0.5 * logDet, theta: th, sd: fixed ? 0 : 1 / Math.sqrt(hTh) };
}

/** θ's log-likelihood on an even grid `theta` (each point's levels integrated out, warm-started from the last). */
export function thetaLogLik(rounds: LevelRounds, tauRound: number, tauSession: number, nu: number, theta: ArrayLike<number>): Float64Array {
  const state = levelState(rounds, theta[0] ?? 0);
  const out = new Float64Array(theta.length);
  for (let j = 0; j < theta.length; j++) out[j] = nestedLaplace(rounds, tauRound, tauSession, nu, { fixed: theta[j] as number }, state).log;
  return out;
}

/** The mean and sd of `x` under the unnormalised log weights `logW`. */
export function moments(x: ArrayLike<number>, logW: ArrayLike<number>): { mean: number; sd: number } {
  let max = Number.NEGATIVE_INFINITY;
  for (let j = 0; j < logW.length; j++) if ((logW[j] as number) > max) max = logW[j] as number;
  let sw = 0;
  let m1 = 0;
  let m2 = 0;
  for (let j = 0; j < logW.length; j++) {
    const w = Math.exp((logW[j] as number) - max);
    const v = x[j] as number;
    sw += w;
    m1 += w * v;
    m2 += w * v * v;
  }
  const mean = m1 / sw;
  return { mean, sd: Math.sqrt(Math.max(0, m2 / sw - mean * mean)) };
}

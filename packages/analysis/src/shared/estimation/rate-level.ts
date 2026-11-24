// A count level (race-model math §3.2, R43): the level Student-t on the log-rate, its posterior by one-dimensional
// quadrature against each session's Poisson counts.
import { penalisedMarginal } from './penalised.ts';
import { logStudent } from './quadrature.ts';
import { tWeight } from './student.ts';
import { gridQuantiles, tauPosterior, type TauPosterior } from './tau.ts';
import type { TauPrior } from './types.ts';

/** One session's counts: `events` over `exposure`, its age weight `weight` (its log-likelihood × weight). */
export type RateSession = { events: number; exposure: number; weight: number };

const MAX_ITERATIONS = 100;
const TOLERANCE = 1e-10;
/** The adaptive grid over a learned τ: a coarse pass, then a fine one over where its posterior has mass. */
const COARSE = 17;
const FINE = 41;
const GRID_SDS = 8;
/** The fine grid covers where the coarse posterior is above this share of its peak. */
const MASS_FLOOR = Math.log(1e-7);

/**
 * The Laplace approximation of `θ ~ N(prior)`, per session `η_i = θ + d_i`, `d_i ~ t_ν(0, scale / √w_i)` (the session's
 * level: its round and its session level, `scale = √(τ_round² + τ_session²)`; an age weight w multiplies every
 * precision of its session, as the pooled family's), `events_i ~ Poisson(exposure_i · e^{η_i})` with log-likelihood ×
 * w_i. Newton on (θ, d) with each level's curvature from the scale mixture's weight `(ν + 1) / (ν + r²)` (the normal's
 * exactly at ν = ∞); `log` the log marginal likelihood up to a constant, `theta ± sd` θ's posterior. `d` starts the
 * solve and is left at the mode (a warm start for the next call).
 */
export const rateLaplace = (
  prior: { logMean: number; logSd: number },
  scale: number,
  nu: number,
  sessions: readonly RateSession[],
  d: Float64Array,
  theta0: number,
): { log: number; theta: number; sd: number } => {
  const n = sessions.length;
  const p0 = 1 / (prior.logSd * prior.logSd);
  let theta = theta0;
  let logDetD = 0;
  const gD = new Float64Array(n);
  const dd = new Float64Array(n);
  const mus = new Float64Array(n);
  const dD = new Float64Array(n);
  const scale2 = scale * scale;
  const heavy = Number.isFinite(nu);
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    // gradient and Hessian at (θ, d): each level's exact curvature where positive, else the scale mixture's (same mode)
    let hThTh = p0;
    let gTh = -(theta - prior.logMean) * p0;
    let reduce = 0;
    let reduceG = 0;
    for (let i = 0; i < n; i++) {
      const s = sessions[i] as RateSession;
      const di = d[i] as number;
      const mu = s.weight * s.exposure * Math.exp(theta + di);
      const c2 = scale2 / s.weight;
      const prec = tWeight(di / Math.sqrt(c2), nu) / c2;
      let curv = prec;
      if (heavy) {
        const a = nu * c2 + di * di;
        const exact = ((nu + 1) * (nu * c2 - di * di)) / (a * a);
        if (exact > 0) curv = exact;
      }
      const resid = s.weight * s.events - mu;
      const D = mu + curv;
      gTh += resid;
      hThTh += mu;
      gD[i] = resid - prec * di;
      dd[i] = D;
      mus[i] = mu;
      reduce += (mu * mu) / D;
      reduceG += (mu * (gD[i] as number)) / D;
    }
    let dTh = (gTh - reduceG) / (hThTh - reduce);
    // keep a step within 2 log units
    let biggest = Math.abs(dTh);
    for (let i = 0; i < n; i++) {
      dD[i] = ((gD[i] as number) - (mus[i] as number) * dTh) / (dd[i] as number);
      biggest = Math.max(biggest, Math.abs(dD[i] as number));
    }
    const f = biggest > 2 ? 2 / biggest : 1;
    dTh *= f;
    theta += dTh;
    for (let i = 0; i < n; i++) d[i] = (d[i] as number) + f * (dD[i] as number);
    if (biggest * f < TOLERANCE) break;
  }
  // log p(counts) ≈ f(θ̂, d̂) − ½ log det H, H with the scale mixture's curvature (the 2π constants dropped)
  let log = -0.5 * (theta - prior.logMean) ** 2 * p0 + 0.5 * Math.log(p0);
  let hThTh = p0;
  let reduce = 0;
  for (let i = 0; i < n; i++) {
    const s = sessions[i] as RateSession;
    const di = d[i] as number;
    const eta = theta + di;
    const mu = s.weight * s.exposure * Math.exp(eta);
    const c2 = scale2 / s.weight;
    const D = mu + tWeight(di / Math.sqrt(c2), nu) / c2;
    hThTh += mu;
    reduce += (mu * mu) / D;
    logDetD += Math.log(D);
    log += s.weight * (s.events * (eta + Math.log(s.exposure))) - mu;
    log += logStudent(di, scale / Math.sqrt(s.weight), nu);
  }
  const schur = hThTh - reduce;
  log -= 0.5 * (logDetD + Math.log(schur));
  return { log, theta, sd: 1 / Math.sqrt(schur) };
};

/**
 * One session's log-likelihood of the log-rate θ with its level integrated out (`rateLaplace`'s model at a fixed θ):
 * the Laplace step over its level `d`, Newton from `d[i]` (left at the mode, a warm start for the next θ). Up to a
 * constant.
 */
export const rateSessionLog = (theta: number, s: RateSession, scale: number, nu: number, d: Float64Array, i: number): number => {
  const c2 = (scale * scale) / s.weight;
  const heavy = Number.isFinite(nu);
  let di = d[i] as number;
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    const mu = s.weight * s.exposure * Math.exp(theta + di);
    const prec = tWeight(di / Math.sqrt(c2), nu) / c2;
    let curv = prec;
    if (heavy) {
      const a = nu * c2 + di * di;
      const exact = ((nu + 1) * (nu * c2 - di * di)) / (a * a);
      if (exact > 0) curv = exact;
    }
    let step = (s.weight * s.events - mu - prec * di) / (mu + curv);
    if (Math.abs(step) > 2) step = Math.sign(step) * 2;
    di += step;
    if (Math.abs(step) < TOLERANCE) break;
  }
  d[i] = di;
  const eta = theta + di;
  const mu = s.weight * s.exposure * Math.exp(eta);
  const prec = tWeight(di / Math.sqrt(c2), nu) / c2;
  return s.weight * s.events * (eta + Math.log(s.exposure)) - mu + logStudent(di, Math.sqrt(c2), nu) - 0.5 * Math.log(mu + prec);
};

/**
 * One τ learned on an adaptive grid even in log τ (the prior's ± 8 sds coarsely, then finely over where the posterior
 * has mass): its median and 95 % interval, and θ's posterior mixed over the grid.
 */
const learnOne = (
  prior: { logMean: number; logSd: number },
  tauPrior: TauPrior,
  scaleOf: (tau: number) => number,
  nu: number,
  sessions: readonly RateSession[],
): { logMean: number; logSd: number; tau: TauPosterior } => {
  const d = new Float64Array(sessions.length);
  let theta = prior.logMean;
  const evaluate = (lt: number): { lp: number; theta: number; sd: number } => {
    const z = (lt - tauPrior.logMean) / tauPrior.logSd;
    const r = rateLaplace(prior, scaleOf(Math.exp(lt)), nu, sessions, d, theta);
    theta = r.theta;
    return { lp: r.log - 0.5 * z * z, theta: r.theta, sd: r.sd };
  };
  const from = tauPrior.logMean - GRID_SDS * tauPrior.logSd;
  const to = tauPrior.logMean + GRID_SDS * tauPrior.logSd;
  const coarseStep = (to - from) / (COARSE - 1);
  const coarse: number[] = [];
  for (let k = 0; k < COARSE; k++) coarse.push(evaluate(from + k * coarseStep).lp);
  const peak = Math.max(...coarse);
  let first = 0;
  let last = COARSE - 1;
  while (first < COARSE - 1 && (coarse[first] as number) - peak < MASS_FLOOR) first++;
  while (last > 0 && (coarse[last] as number) - peak < MASS_FLOOR) last--;
  const lo = from + Math.max(0, first - 1) * coarseStep;
  const hi = from + Math.min(COARSE - 1, last + 1) * coarseStep;
  const step = (hi - lo) / (FINE - 1);
  const lp: number[] = [];
  const th: number[] = [];
  const sd: number[] = [];
  d.fill(0);
  theta = prior.logMean;
  for (let k = 0; k < FINE; k++) {
    const r = evaluate(lo + k * step);
    lp.push(r.lp);
    th.push(r.theta);
    sd.push(r.sd);
  }
  const max = Math.max(...lp);
  const w = lp.map((v) => Math.exp(v - max));
  // θ mixed over the grid (trapezoid weights)
  let sw = 0;
  let m1 = 0;
  let m2 = 0;
  for (let k = 0; k < FINE; k++) {
    const wk = (w[k] as number) * (k === 0 || k === FINE - 1 ? 0.5 : 1);
    sw += wk;
    m1 += wk * (th[k] as number);
    m2 += wk * ((sd[k] as number) ** 2 + (th[k] as number) ** 2);
  }
  const mean = m1 / sw;
  return { logMean: mean, logSd: Math.sqrt(Math.max(0, m2 / sw - mean * mean)), tau: gridQuantiles(lo, step, w) };
};

/**
 * The log-rate's posterior `logMean ± logSd` from the prior and each session's `events` over `exposure` (its age weight
 * `weight`), each session's log-rate deviating by its round and session level (Student-t, ν). A τ given as a number is
 * fixed; one given as a `TauPrior` is learned and its posterior returned (`tauRound`, `tauSession`).
 */
export const rateLevel = (
  prior: { logMean: number; logSd: number },
  tau: { round: number | TauPrior; session: number | TauPrior },
  nu: number,
  sessions: readonly RateSession[],
): { logMean: number; logSd: number; tauRound?: TauPosterior; tauSession?: TauPosterior } => {
  const round = tau.round;
  const session = tau.session;
  if (sessions.length === 0) {
    return {
      logMean: prior.logMean,
      logSd: prior.logSd,
      ...(typeof round === 'number' ? {} : { tauRound: tauPosterior([], round) }),
      ...(typeof session === 'number' ? {} : { tauSession: tauPosterior([], session) }),
    };
  }
  if (typeof round === 'number' && typeof session === 'number') {
    const r = rateLaplace(prior, Math.hypot(round, session), nu, sessions, new Float64Array(sessions.length), prior.logMean);
    return { logMean: r.theta, logSd: r.sd };
  }
  if (typeof round === 'number' && typeof session !== 'number') {
    const r = learnOne(prior, session, (t) => Math.hypot(round, t), nu, sessions);
    return { logMean: r.logMean, logSd: r.logSd, tauSession: r.tau };
  }
  if (typeof session === 'number' && typeof round !== 'number') {
    const r = learnOne(prior, round, (t) => Math.hypot(t, session), nu, sessions);
    return { logMean: r.logMean, logSd: r.logSd, tauRound: r.tau };
  }
  // both learned: the two-hyperparameter MAP, θ at it
  const d = new Float64Array(sessions.length);
  const taus = penalisedMarginal(
    (lt) => rateLaplace(prior, Math.hypot(Math.exp(lt[0] as number), Math.exp(lt[1] as number)), nu, sessions, d, prior.logMean).log,
    [round as TauPrior, session as TauPrior],
  );
  const r = rateLaplace(prior, Math.hypot(taus.median[0] as number, taus.median[1] as number), nu, sessions, new Float64Array(sessions.length), prior.logMean);
  return {
    logMean: r.theta,
    logSd: r.sd,
    tauRound: { median: taus.median[0] as number, lo: taus.lo[0] as number, hi: taus.hi[0] as number },
    tauSession: { median: taus.median[1] as number, lo: taus.lo[1] as number, hi: taus.hi[1] as number },
  };
};

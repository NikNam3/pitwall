// Each profile's round and session τ of a kind-1 entry, pulled toward its population's (race-model math §4.3, R61).
import type { ProfileId } from '@pitwall/domain';
import { penalisedMarginal, penalisedMarginalWith } from './penalised.ts';
import { gridQuantiles, type TauPosterior } from './tau.ts';
import type { TauPrior } from './types.ts';

export type ProfileTaus = {
  population: { round: TauPosterior; session: TauPosterior };
  /** The spread of log τ between profiles. */
  spread: TauPosterior;
  byProfile: Record<ProfileId, { round: TauPosterior; session: TauPosterior }>;
};

/** Points per axis of each profile's grid (41 × 41). */
const AXIS = 41;
/** Each grid spans its profile's own posterior (under the parent priors) ± this many sds per axis. */
const HALF_WIDTH_SDS = 5;
/** Integration nodes cover the population normal's mean ± this many sds, at most half an sd apart. */
const WINDOW_SDS = 7;

/** One profile's grid: its axes (even in log τ) and its likelihood there over its maximum (row: round). */
type Grid = { r0: number; rStep: number; s0: number; sStep: number; lik: Float64Array };

/**
 * One axis's integration nodes against `N(mean, sd²)` over a grid axis: the grid points themselves where the normal is
 * resolved by them (sd ≥ step), else even points sd / 2 apart over the normal's window within the grid; each node's grid
 * cell (`cell`, `frac` for the linear interpolation between grid points), its position and its log weight (log density
 * × spacing).
 */
type Nodes = { cell: Int32Array; frac: Float64Array; x0: number; dx: number; logW: Float64Array };

const nodesOf = (from: number, step: number, mean: number, sd: number): Nodes => {
  const end = from + (AXIS - 1) * step;
  let x0: number;
  let dx: number;
  let n: number;
  if (sd >= step) {
    x0 = from;
    dx = step;
    n = AXIS;
  } else {
    // nodes at mean + k sd / 2 (so they move continuously with the normal), those inside the grid
    dx = sd / 2;
    const half = 2 * WINDOW_SDS;
    const kLo = Math.max(-half, Math.ceil((from - mean) / dx));
    const kHi = Math.min(half, Math.floor((end - mean) / dx));
    if (kHi < kLo) {
      // the normal lies outside the grid: its nearest edge stands for it
      x0 = mean < from ? from : end;
      n = 1;
    } else {
      x0 = mean + kLo * dx;
      n = kHi - kLo + 1;
    }
  }
  const cell = new Int32Array(n);
  const frac = new Float64Array(n);
  const logW = new Float64Array(n);
  const logNorm = -Math.log(sd) - 0.5 * Math.log(2 * Math.PI) + Math.log(n === 1 ? step : dx);
  for (let k = 0; k < n; k++) {
    const x = x0 + k * dx;
    const t = Math.min(AXIS - 1, Math.max(0, (x - from) / step));
    const c = Math.min(AXIS - 2, Math.floor(t));
    cell[k] = c;
    frac[k] = t - c;
    const z = (x - mean) / sd;
    logW[k] = logNorm - 0.5 * z * z;
  }
  return { cell, frac, x0, dx, logW };
};

/**
 * The nodes' weights spread onto the grid points by linear interpolation (hat functions): `W[i] = Σ_k w_k hat_i(x_k)`,
 * `w_k` scaled by the largest; returns that scale's log.
 */
const spreadOnGrid = (nodes: Nodes, out: Float64Array): number => {
  out.fill(0);
  let max = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < nodes.logW.length; k++) max = Math.max(max, nodes.logW[k] as number);
  for (let k = 0; k < nodes.logW.length; k++) {
    const w = Math.exp((nodes.logW[k] as number) - max);
    const c = nodes.cell[k] as number;
    const f = nodes.frac[k] as number;
    out[c] = (out[c] as number) + w * (1 - f);
    out[c + 1] = (out[c + 1] as number) + w * f;
  }
  return max;
};

const wr = new Float64Array(AXIS);
const ws = new Float64Array(AXIS);

/** One axis's node weights spread onto its grid points (`w`, scaled by `exp(−scale)`), with their derivatives. */
type AxisWeights = { w: Float64Array; dMean: Float64Array; dLogSd: Float64Array; scale: number };

const axisOf = (): AxisWeights => ({
  w: new Float64Array(AXIS),
  dMean: new Float64Array(AXIS),
  dLogSd: new Float64Array(AXIS),
  scale: 0,
});

/**
 * `nodesOf` then `spreadOnGrid`, without allocation, with the weights' derivatives in the normal's mean and log sd
 * (`derivatives`): where the nodes are the grid points (or the one edge node) each weight is the normal's density,
 * `∂ log w / ∂ mean = z / sd`, `∂ log w / ∂ log sd = z² − 1`; where they move with the normal (sd < step) each weight is
 * fixed and its position `mean + k sd / 2` moves, so only its split between two grid points changes.
 */
const axisWeights = (from: number, step: number, mean: number, sd: number, out: AxisWeights, derivatives: boolean): void => {
  const { w, dMean, dLogSd } = out;
  w.fill(0);
  if (derivatives) {
    dMean.fill(0);
    dLogSd.fill(0);
  }
  const end = from + (AXIS - 1) * step;
  if (sd >= step) {
    // the grid points themselves; log weight −log sd − ½ z² (+ constants that cancel in the scale)
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < AXIS; i++) {
      const z = (from + i * step - mean) / sd;
      const lw = -0.5 * z * z;
      if (lw > max) max = lw;
    }
    const logNorm = -Math.log(sd) - 0.5 * Math.log(2 * Math.PI) + Math.log(step);
    for (let i = 0; i < AXIS; i++) {
      const z = (from + i * step - mean) / sd;
      const v = Math.exp(-0.5 * z * z - max);
      w[i] = v;
      if (derivatives) {
        dMean[i] = (v * z) / sd;
        dLogSd[i] = v * (z * z - 1);
      }
    }
    out.scale = max + logNorm;
    return;
  }
  const dx = sd / 2;
  const half = 2 * WINDOW_SDS;
  const kLo = Math.max(-half, Math.ceil((from - mean) / dx));
  const kHi = Math.min(half, Math.floor((end - mean) / dx));
  if (kHi < kLo) {
    // the normal lies outside the grid: its nearest edge stands for it, weighted by the density there
    const atEnd = mean >= from;
    const z = ((atEnd ? end : from) - mean) / sd;
    const i = atEnd ? AXIS - 1 : 0;
    w[i] = 1;
    if (derivatives) {
      dMean[i] = z / sd;
      dLogSd[i] = z * z - 1;
    }
    out.scale = -Math.log(sd) - 0.5 * Math.log(2 * Math.PI) + Math.log(step) - 0.5 * z * z;
    return;
  }
  // node k's log weight is −½ (k / 2)² + log(dx / sd) − ½ log 2π: fixed; its largest at the k nearest 0
  const kNear = Math.min(kHi, Math.max(kLo, 0));
  const max = -0.5 * (kNear / 2) ** 2;
  for (let k = kLo; k <= kHi; k++) {
    const x = mean + k * dx;
    const t = Math.min(AXIS - 1, Math.max(0, (x - from) / step));
    const c = Math.min(AXIS - 2, Math.floor(t));
    const f = t - c;
    const v = Math.exp(-0.5 * (k / 2) ** 2 - max);
    w[c] = (w[c] as number) + v * (1 - f);
    w[c + 1] = (w[c + 1] as number) + v * f;
    if (derivatives) {
      // ∂f / ∂mean = 1 / step, ∂f / ∂log sd = k dx / step
      const dm = v / step;
      const ds = (v * k * dx) / step;
      dMean[c] = (dMean[c] as number) - dm;
      dMean[c + 1] = (dMean[c + 1] as number) + dm;
      dLogSd[c] = (dLogSd[c] as number) - ds;
      dLogSd[c + 1] = (dLogSd[c + 1] as number) + ds;
    }
  }
  out.scale = max + Math.log(dx / sd) - 0.5 * Math.log(2 * Math.PI);
};

const axisR = axisOf();
const axisS = axisOf();
const rowProducts = new Float64Array(AXIS);
const columnProducts = new Float64Array(AXIS);

/**
 * The population objective over every grid, `Σ_g log ∫∫ L_g(r, s) N(r; μR, σ²) N(s; μS, σ²)` with L interpolated
 * bilinearly between grid points (every node's weight spread onto the grid: `Σ_ij L_ij W_R[i] W_S[j]`), and, with
 * `gradient`, its gradient in
 * (mean log τ_round, mean log τ_session, log spread): with `v = L W_S` and `u = Lᵀ W_R` from one pass over `L`, the value
 * is `W_R · v`, the round mean's derivative `∂W_R · v`, the session mean's `u · ∂W_S`, the spread's both.
 */
const populationLogLik = (grids: readonly Grid[], x: Float64Array, gradient: Float64Array | null): number => {
  const muR = x[0] as number;
  const muS = x[1] as number;
  const sigma = Math.exp(x[2] as number);
  const derivatives = gradient !== null;
  if (gradient !== null) gradient.fill(0);
  let total = 0;
  for (const g of grids) {
    axisWeights(g.r0, g.rStep, muR, sigma, axisR, derivatives);
    axisWeights(g.s0, g.sStep, muS, sigma, axisS, derivatives);
    const L = g.lik;
    const wR = axisR.w;
    const wS = axisS.w;
    if (gradient === null) {
      let sum = 0;
      for (let i = 0; i < AXIS; i++) {
        const a = wR[i] as number;
        if (a === 0) continue;
        const off = i * AXIS;
        let row = 0;
        for (let j = 0; j < AXIS; j++) row += (L[off + j] as number) * (wS[j] as number);
        sum += a * row;
      }
      total += Math.log(sum) + axisR.scale + axisS.scale;
      continue;
    }
    columnProducts.fill(0);
    for (let i = 0; i < AXIS; i++) {
      const a = wR[i] as number;
      const off = i * AXIS;
      let row = 0;
      for (let j = 0; j < AXIS; j++) {
        const l = L[off + j] as number;
        row += l * (wS[j] as number);
        columnProducts[j] = (columnProducts[j] as number) + l * a;
      }
      rowProducts[i] = row;
    }
    let sum = 0;
    let dR = 0;
    let dS = 0;
    let dSigma = 0;
    for (let i = 0; i < AXIS; i++) {
      const v = rowProducts[i] as number;
      const u = columnProducts[i] as number;
      sum += (wR[i] as number) * v;
      dR += (axisR.dMean[i] as number) * v;
      dS += u * (axisS.dMean[i] as number);
      dSigma += (axisR.dLogSd[i] as number) * v + u * (axisS.dLogSd[i] as number);
    }
    total += Math.log(sum) + axisR.scale + axisS.scale;
    gradient[0] = (gradient[0] as number) + dR / sum;
    gradient[1] = (gradient[1] as number) + dS / sum;
    gradient[2] = (gradient[2] as number) + dSigma / sum;
  }
  return total;
};

/** Each axis's marginal mass on its nodes: `r_k = w_k Σ_j L̃(x_k, s_j) …`, by the same interpolation. */
const marginals = (g: Grid, nodesR: Nodes, nodesS: Nodes): { r: Float64Array; s: Float64Array } => {
  spreadOnGrid(nodesR, wr);
  spreadOnGrid(nodesS, ws);
  const L = g.lik;
  const rowSum = new Float64Array(AXIS);
  const colSum = new Float64Array(AXIS);
  for (let i = 0; i < AXIS; i++) {
    for (let j = 0; j < AXIS; j++) {
      const v = L[i * AXIS + j] as number;
      rowSum[i] = (rowSum[i] as number) + v * (ws[j] as number);
      colSum[j] = (colSum[j] as number) + v * (wr[i] as number);
    }
  }
  const along = (nodes: Nodes, sums: Float64Array): Float64Array => {
    let max = Number.NEGATIVE_INFINITY;
    for (let k = 0; k < nodes.logW.length; k++) max = Math.max(max, nodes.logW[k] as number);
    return nodes.logW.map((lw, k) => {
      const c = nodes.cell[k] as number;
      const f = nodes.frac[k] as number;
      return Math.exp(lw - max) * ((sums[c] as number) * (1 - f) + (sums[c + 1] as number) * f);
    });
  };
  return { r: along(nodesR, rowSum), s: along(nodesS, colSum) };
};

/**
 * Per profile a 41 × 41 grid in (log τ_round, log τ_session) of its levels' marginal likelihood (`logLik`, Student-t,
 * ν); the population's pair and the spread of log τ between profiles by maximising the product of the grid-integrated
 * marginals (weak log-normal priors `parent` and `spread`, no boundary at 0); each profile's posterior on its grid given
 * them. A profile with no sessions (`logLik` ≡ 0) has the population's.
 *
 * Each profile's log τs ~ N(the population's, spread²), independently per axis. Each grid spans the profile's own
 * posterior under the parent priors (± 5 sds per axis), so it holds the likelihood's mass wherever the population lies;
 * the integrals against the population's normal run on nodes that resolve that normal, the log-likelihood interpolated
 * bilinearly between grid points. A profile's posterior given the population also carries the population's own
 * uncertainty (its log-scale variance added to the spread²).
 */
export const profileTaus = (
  profiles: readonly { id: ProfileId; logLik: (logTauRound: number, logTauSession: number) => number }[],
  parent: { round: TauPrior; session: TauPrior },
  spread: TauPrior,
): ProfileTaus => {
  const grids: Grid[] = profiles.map((p) => {
    const own = penalisedMarginal((lt) => p.logLik(lt[0] as number, lt[1] as number), [parent.round, parent.session]);
    const sdR = Math.sqrt((own.cov[0] as number[])[0] as number);
    const sdS = Math.sqrt((own.cov[1] as number[])[1] as number);
    const r0 = Math.log(own.median[0] as number) - HALF_WIDTH_SDS * sdR;
    const s0 = Math.log(own.median[1] as number) - HALF_WIDTH_SDS * sdS;
    const rStep = (2 * HALF_WIDTH_SDS * sdR) / (AXIS - 1);
    const sStep = (2 * HALF_WIDTH_SDS * sdS) / (AXIS - 1);
    const lik = new Float64Array(AXIS * AXIS);
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < AXIS; i++) {
      for (let j = 0; j < AXIS; j++) {
        const v = p.logLik(r0 + i * rStep, s0 + j * sStep);
        const x = Number.isNaN(v) ? Number.NEGATIVE_INFINITY : v;
        lik[i * AXIS + j] = x;
        if (x > max) max = x;
      }
    }
    for (let k = 0; k < lik.length; k++) lik[k] = Number.isFinite(max) ? Math.exp((lik[k] as number) - max) : 1;
    return { r0, rStep, s0, sStep, lik };
  });
  // the search starts from the profiles' own posteriors' mean (each grid's centre); the MAP does not depend on it
  let startR = 0;
  let startS = 0;
  for (const g of grids) {
    startR += g.r0 + ((AXIS - 1) / 2) * g.rStep;
    startS += g.s0 + ((AXIS - 1) / 2) * g.sStep;
  }
  const start = grids.length > 0 ? [startR / grids.length, startS / grids.length, spread.logMean] : undefined;
  const population = penalisedMarginalWith(
    (x) => populationLogLik(grids, x, null),
    [parent.round, parent.session, spread],
    {
      withGradient: (x) => {
        const gradient = new Float64Array(3);
        return { value: populationLogLik(grids, x, gradient), gradient };
      },
      ...(start === undefined ? {} : { start }),
    },
  );
  const muR = Math.log(population.median[0] as number);
  const muS = Math.log(population.median[1] as number);
  const sigma2 = (population.median[2] as number) ** 2;
  const sdR = Math.sqrt(sigma2 + ((population.cov[0] as number[])[0] as number));
  const sdS = Math.sqrt(sigma2 + ((population.cov[1] as number[])[1] as number));
  const byProfile: Record<ProfileId, { round: TauPosterior; session: TauPosterior }> = {};
  profiles.forEach((p, k) => {
    const g = grids[k] as Grid;
    const nodesR = nodesOf(g.r0, g.rStep, muR, sdR);
    const nodesS = nodesOf(g.s0, g.sStep, muS, sdS);
    const m = marginals(g, nodesR, nodesS);
    byProfile[p.id] = { round: axisPosterior(nodesR, m.r, muR, sdR), session: axisPosterior(nodesS, m.s, muS, sdS) };
  });
  const posteriorOf = (j: number): TauPosterior => ({
    median: population.median[j] as number,
    lo: population.lo[j] as number,
    hi: population.hi[j] as number,
  });
  return { population: { round: posteriorOf(0), session: posteriorOf(1) }, spread: posteriorOf(2), byProfile };
};

/** A named τ that stands alone (one axis): the population's, the spread of log τ between profiles, each profile's. */
export type ProfileTau = { population: TauPosterior; spread: TauPosterior; byProfile: Record<ProfileId, TauPosterior> };

/** One profile's one-axis grid: its axis (even in log τ) and its likelihood there over its maximum. */
type Grid1 = { t0: number; step: number; lik: Float64Array };

const axisT = axisOf();

/**
 * The one-axis population objective, `Σ_g log ∫ L_g(t) N(t; μ, σ²)` with L interpolated linearly between grid points
 * (`Σ_i L_i W[i]`), and, with `gradient`, its gradient in (mean log τ, log spread).
 */
const populationLogLik1 = (grids: readonly Grid1[], x: Float64Array, gradient: Float64Array | null): number => {
  const mu = x[0] as number;
  const sigma = Math.exp(x[1] as number);
  const derivatives = gradient !== null;
  if (gradient !== null) gradient.fill(0);
  let total = 0;
  for (const g of grids) {
    axisWeights(g.t0, g.step, mu, sigma, axisT, derivatives);
    const L = g.lik;
    let sum = 0;
    let dM = 0;
    let dS = 0;
    for (let i = 0; i < AXIS; i++) {
      const l = L[i] as number;
      sum += l * (axisT.w[i] as number);
      if (derivatives) {
        dM += l * (axisT.dMean[i] as number);
        dS += l * (axisT.dLogSd[i] as number);
      }
    }
    total += Math.log(sum) + axisT.scale;
    if (gradient !== null) {
      gradient[0] = (gradient[0] as number) + dM / sum;
      gradient[1] = (gradient[1] as number) + dS / sum;
    }
  }
  return total;
};

/**
 * The one-axis `profileTaus` (R61), for a named τ that stands alone (τ_S, τ_W): per profile a 41-point grid in log τ of
 * its likelihood `logLik` (spanning its own posterior under `parent` ± 5 sds); the population's τ and the spread of log τ
 * between profiles by maximising the product of the grid-integrated marginals (weak log-normal priors `parent` and
 * `spread`); each profile's posterior on its grid given them, carrying the population's own uncertainty. A profile with
 * no sessions (`logLik` ≡ 0) has the population's, widened by the spread.
 */
export const profileTau = (
  profiles: readonly { id: ProfileId; logLik: (logTau: number) => number }[],
  parent: TauPrior,
  spread: TauPrior,
): ProfileTau => {
  const grids: Grid1[] = profiles.map((p) => {
    const own = penalisedMarginal((lt) => p.logLik(lt[0] as number), [parent]);
    const sd = Math.sqrt((own.cov[0] as number[])[0] as number);
    const t0 = Math.log(own.median[0] as number) - HALF_WIDTH_SDS * sd;
    const step = (2 * HALF_WIDTH_SDS * sd) / (AXIS - 1);
    const lik = new Float64Array(AXIS);
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < AXIS; i++) {
      const v = p.logLik(t0 + i * step);
      const x = Number.isNaN(v) ? Number.NEGATIVE_INFINITY : v;
      lik[i] = x;
      if (x > max) max = x;
    }
    for (let k = 0; k < lik.length; k++) lik[k] = Number.isFinite(max) ? Math.exp((lik[k] as number) - max) : 1;
    return { t0, step, lik };
  });
  // the search starts from the profiles' own posteriors' mean (each grid's centre); the MAP does not depend on it
  let startT = 0;
  for (const g of grids) startT += g.t0 + ((AXIS - 1) / 2) * g.step;
  const start = grids.length > 0 ? [startT / grids.length, spread.logMean] : undefined;
  const population = penalisedMarginalWith((x) => populationLogLik1(grids, x, null), [parent, spread], {
    withGradient: (x) => {
      const gradient = new Float64Array(2);
      return { value: populationLogLik1(grids, x, gradient), gradient };
    },
    ...(start === undefined ? {} : { start }),
  });
  const mu = Math.log(population.median[0] as number);
  const sd = Math.sqrt((population.median[1] as number) ** 2 + ((population.cov[0] as number[])[0] as number));
  const byProfile: Record<ProfileId, TauPosterior> = {};
  profiles.forEach((p, k) => {
    const g = grids[k] as Grid1;
    const nodes = nodesOf(g.t0, g.step, mu, sd);
    let max = Number.NEGATIVE_INFINITY;
    for (let j = 0; j < nodes.logW.length; j++) max = Math.max(max, nodes.logW[j] as number);
    const mass = nodes.logW.map((lw, j) => {
      const c = nodes.cell[j] as number;
      const f = nodes.frac[j] as number;
      return Math.exp(lw - max) * ((g.lik[c] as number) * (1 - f) + (g.lik[c + 1] as number) * f);
    });
    byProfile[p.id] = axisPosterior(nodes, mass, mu, sd);
  });
  const posteriorOf = (j: number): TauPosterior => ({
    median: population.median[j] as number,
    lo: population.lo[j] as number,
    hi: population.hi[j] as number,
  });
  return { population: posteriorOf(0), spread: posteriorOf(1), byProfile };
};

/** An axis's posterior from its nodes' marginal masses; one node (the population outside the grid): the population's. */
const axisPosterior = (nodes: Nodes, mass: Float64Array, mean: number, sd: number): TauPosterior => {
  if (mass.length < 2) return { median: Math.exp(mean), lo: Math.exp(mean - 1.959963984540054 * sd), hi: Math.exp(mean + 1.959963984540054 * sd) };
  return gridQuantiles(nodes.x0, nodes.dx, mass);
};

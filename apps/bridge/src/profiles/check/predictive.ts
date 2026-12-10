// The held-out check's predictives (FIXRUN5 lane CHECK; run5 revision §6 D1, D2, §2.4; math §3.1, §3.2, §13; R35, R43,
// R87): what a row is scored against and its PIT. A new session's level is a Student-t (ν; its standard deviation the
// new-session start's spread, its scale sd · √((ν − 2)/ν) for ν > 2, sd itself for ν ≤ 2, a normal for ν = ∞), so
// every predictive here is an expectation over one standard t variate per level, on fixed nodes over u = tan φ (the
// whole line, Simpson's rule): a normal row's value convolved with its observation's normal error (D1); a count row's
// events Poisson given its exposure and the t-distributed log-rate (D2, randomised PIT); a stop's level chances, the
// softmax of the odds' t-distributed levels plus the stop's offsets (R87, a two-dimensional product rule; randomised
// PIT over the levels). Pure (C2): every random draw from the seeded generator the caller hands in.
import type { Rng } from '@pitwall/engine/readers';

/** Nodes of a standard Student-t variate (sd 1 for ν > 2; scale 1 for ν ≤ 2; ν = ∞ the normal): the values and their weights (Σ = 1). */
export type TNodes = { u: Float64Array; w: Float64Array };

const nodeCache = new Map<string, TNodes>();

/** `intervals` Simpson intervals (even) over φ ∈ (−π/2, π/2), u = tan φ, weighted by the t's density (unnormalised) · sec² φ. */
export function tNodes(nu: number, intervals: number): TNodes {
  const id = `${nu}/${intervals}`;
  const hit = nodeCache.get(id);
  if (hit !== undefined) return hit;
  const scale = Number.isFinite(nu) && nu > 2 ? Math.sqrt((nu - 2) / nu) : 1;
  const density = Number.isFinite(nu) ? (u: number): number => (1 + (u * u) / nu) ** (-(nu + 1) / 2) : (u: number): number => Math.exp(-0.5 * u * u);
  const a = -Math.PI / 2 + 1e-9;
  const h = (Math.PI - 2e-9) / intervals;
  const u = new Float64Array(intervals + 1);
  const w = new Float64Array(intervals + 1);
  let mass = 0;
  for (let i = 0; i <= intervals; i++) {
    const phi = a + i * h;
    const x = Math.tan(phi);
    const c = Math.cos(phi);
    const weight = ((i === 0 || i === intervals ? 1 : i % 2 === 1 ? 4 : 2) * density(x)) / (c * c);
    u[i] = scale * x;
    w[i] = weight;
    mass += weight;
  }
  for (let i = 0; i <= intervals; i++) w[i] = (w[i] as number) / mass;
  const nodes = { u, w };
  nodeCache.set(id, nodes);
  return nodes;
}

/** The nodes of a normal row's and a count row's predictive (one dimension). */
const ROW_INTERVALS = 1000;
/** The nodes per odds of a stop's level chances (a product rule over two odds). */
const ODDS_INTERVALS = 80;

/** The standard normal CDF (Abramowitz–Stegun 7.1.26 for erf; error below 2·10⁻⁷). */
export function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/**
 * D1: P(θ + ε ≤ y) for θ the new session's level (centre `mean`, standard deviation `sd`, ν) and ε the observation's
 * normal error of variance `variance` (a step at 0 for none).
 */
export function predictiveCdf(y: number, mean: number, sd: number, variance: number, nu: number): number {
  const v = Math.max(variance, 0);
  if (!Number.isFinite(nu)) {
    const s = Math.sqrt(sd * sd + v);
    return s > 0 ? normalCdf((y - mean) / s) : y >= mean ? 1 : 0;
  }
  const { u, w } = tNodes(nu, ROW_INTERVALS);
  const err = Math.sqrt(v);
  let cdf = 0;
  for (let i = 0; i < u.length; i++) {
    const x = y - mean - sd * (u[i] as number);
    cdf += (w[i] as number) * (err > 0 ? normalCdf(x / err) : x >= 0 ? 1 : 0);
  }
  return Math.min(1, Math.max(0, cdf));
}

/** P(N ≤ k) of a Poisson of mean μ (0 below k = 0). */
function poissonCdf(k: number, mu: number): number {
  if (k < 0) return 0;
  let term = Math.exp(-mu);
  let sum = term;
  for (let j = 1; j <= k; j++) {
    term *= mu / j;
    sum += term;
  }
  return Math.min(sum, 1);
}

/** D2: P(N ≤ k) for N Poisson(E · λ), log λ a t (ν) of centre `logMean` and standard deviation `logSd`. */
export function countCdf(k: number, exposure: number, logMean: number, logSd: number, nu: number): number {
  if (k < 0) return 0;
  const { u, w } = tNodes(nu, ROW_INTERVALS);
  let cdf = 0;
  for (let i = 0; i < u.length; i++) cdf += (w[i] as number) * poissonCdf(k, exposure * Math.exp(Math.min(logMean + logSd * (u[i] as number), 50)));
  return Math.min(1, Math.max(0, cdf));
}

/** A randomised PIT of a discrete value: F(below) + V · (F(at) − F(below)), V uniform from `rng`. */
export const randomisedPit = (below: number, at: number, rng: Rng): number => below + rng.next() * Math.max(0, at - below);

/** One odds' new-session predictive on the log-odds scale: centre, standard deviation, ν. */
export type OddsPredictive = { mean: number; sd: number; nu: number };

/**
 * R87: an event's chance of each of K levels (the last the reference, log-odds 0) under the odds' new-session
 * predictive: E[softmax(θ + offsets)] over θ_j = mean_j + sd_j · T_j, the T_j independent standard t variates (each its
 * own ν), by a product rule over the odds.
 */
export function levelChances(odds: readonly OddsPredictive[], offsets: readonly number[]): number[] {
  const k = odds.length + 1;
  const nodes = odds.map((o) => tNodes(o.nu, ODDS_INTERVALS));
  const out = new Array<number>(k).fill(0);
  const theta = new Array<number>(k).fill(0);
  const index = new Array<number>(odds.length).fill(0);
  for (;;) {
    let weight = 1;
    let max = 0;
    for (let j = 0; j < odds.length; j++) {
      const o = odds[j] as OddsPredictive;
      const n = nodes[j] as TNodes;
      const at = index[j] as number;
      weight *= n.w[at] as number;
      const t = o.mean + o.sd * (n.u[at] as number) + ((offsets[j] as number | undefined) ?? 0);
      theta[j] = t;
      if (t > max) max = t;
    }
    theta[k - 1] = 0;
    if (weight > 0) {
      let den = 0;
      for (let i = 0; i < k; i++) den += Math.exp((theta[i] as number) - max);
      for (let i = 0; i < k; i++) out[i] = (out[i] as number) + (weight * Math.exp((theta[i] as number) - max)) / den;
    }
    // the next node of the product grid, the first odds fastest
    let j = 0;
    while (j < odds.length) {
      index[j] = (index[j] as number) + 1;
      if ((index[j] as number) < (nodes[j] as TNodes).u.length) break;
      index[j] = 0;
      j += 1;
    }
    if (j === odds.length) break;
  }
  const s = out.reduce((a, b) => a + b, 0);
  return out.map((x) => x / s);
}

/**
 * R87's stop row (supervisor ruling, round 1 Q1 a): a randomised PIT over the ordered levels: the stop's level drawn from
 * its posterior, then F(level − 1) + V · P(level) under the predictive chances; both draws from `rng`.
 */
export function levelPit(posterior: readonly number[], chances: readonly number[], rng: Rng): number {
  const total = posterior.reduce((a, b) => a + Math.max(0, b), 0);
  const draw = rng.next() * total;
  let level = posterior.length - 1;
  let acc = 0;
  for (let i = 0; i < posterior.length; i++) {
    acc += Math.max(0, posterior[i] as number);
    if (draw < acc) {
      level = i;
      break;
    }
  }
  let below = 0;
  for (let i = 0; i < level; i++) below += chances[i] as number;
  return randomisedPit(below, below + (chances[level] as number), rng);
}

/** A seed from a string (FNV-1a): the same fold and estimator always draw the same numbers, whatever thread runs them. */
export function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h | 0;
}

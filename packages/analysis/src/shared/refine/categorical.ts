// R87's joint odds refinement (run5 revision §2.4, review 3 N7; math §3, §8.1, §8.2): a categorical observation (a
// session's events, each drawn from one of K levels by log-odds against the last, the reference) refines a profile's
// K − 1 odds jointly, by numeric integration over their Student-t levels against the events' multinomial likelihood,
// as a product rule over the odds (R43's quadrature in two dimensions), never coordinate-wise.
//
// Per odds j: θ_j,s = v_j + u_j,round + u_j,session (math §3.2), v_j the learned value ± its term's start variance, each
// level Student-t (its recorded ν). Event e of session s: P(level i) = softmax(θ_s + offsets_e)_i with the reference's
// log-odds 0; its observation `posteriors[e]` is its likelihood of each level up to a factor, so the session's
// likelihood is Π_e Σ_i posteriors[e][i] · P(level i).
// - The round level: the learned value with its term variance and τ_round, each other session's likelihood with its own
//   session level integrated out (a Gauss–Hermite product rule over both odds' session levels), on a 2-D grid centred
//   on the posterior's mode (Newton) ± 6 of its sds;
// - this session's θ: the round level widened by τ_session (its predictive variance τ² · ν / (ν − 2)), times this
//   session's own likelihood, on the same kind of grid; 'new' (the next session): no own events.
// The sensitivities to the level values the posteriors read (`pit-stop.levelMs.*`, `.levelJitterMs`) pass by secants
// (math §8.1): each read value's spread widens the refined spread by its secant.
import type { CategoricalObservation } from '@pitwall/engine/readers';
import { hermiteNodes, logStudent, logSumExp } from '../estimation/quadrature.ts';

/** One odds' learned value and levels on the log-odds scale. */
export type JointLevel = { value: number; termVar: number; tauRound: number; tauSession: number; nu: number };

/** One session's categorical observation. */
export type CategoricalSession = { session: string; obs: CategoricalObservation };

type V2 = [number, number];
type M2 = [V2, V2];
/** A 2-D posterior's mean and covariance. */
export type Joint2 = { mean: V2; cov: M2 };

/** Grid points per dimension, the grid's half-width in posterior sds, the session level's Gauss–Hermite nodes per dimension. */
const GRID = 41;
const HALF_WIDTH = 6;
const SESSION_NODES = 7;

const tFactor = (nu: number): number => (Number.isFinite(nu) && nu > 2 ? nu / (nu - 2) : 1);

/**
 * An observation's events grouped: each distinct (posteriors, offsets) row once with its count (events of one row add the
 * same log-likelihood), flat, so a likelihood evaluation allocates nothing.
 */
type Compiled = { k: number; rows: number; w: Float64Array; o: Float64Array; count: Float64Array; z: Float64Array };

const compiledOf = new WeakMap<CategoricalObservation, Compiled>();

function compile(obs: CategoricalObservation): Compiled {
  const hit = compiledOf.get(obs);
  if (hit !== undefined) return hit;
  const k = obs.levels;
  const index = new Map<string, number>();
  const ws: number[] = [];
  const os: number[] = [];
  const counts: number[] = [];
  for (let e = 0; e < obs.posteriors.length; e++) {
    const w = obs.posteriors[e] as readonly number[];
    const o = (obs.offsets[e] as readonly number[] | undefined) ?? [];
    const wRow = Array.from({ length: k }, (_, i) => (w[i] as number | undefined) ?? 0);
    const oRow = Array.from({ length: k - 1 }, (_, j) => (o[j] as number | undefined) ?? 0);
    const key = `${wRow.join(',')}|${oRow.join(',')}`;
    const at = index.get(key);
    if (at !== undefined) counts[at] = (counts[at] as number) + 1;
    else {
      index.set(key, counts.length);
      counts.push(1);
      ws.push(...wRow);
      os.push(...oRow);
    }
  }
  const c: Compiled = { k, rows: counts.length, w: Float64Array.from(ws), o: Float64Array.from(os), count: Float64Array.from(counts), z: new Float64Array(k) };
  compiledOf.set(obs, c);
  return c;
}

/**
 * A session's log-likelihood of `theta`: Σ_e log Σ_i w_ei softmax(θ + o_e)_i over its events, the last level the
 * reference (log-odds 0).
 */
const sessionLog = (theta: readonly number[], obs: CategoricalObservation): number => {
  const c = compile(obs);
  const { k, w, o, count, z } = c;
  let s = 0;
  for (let r = 0; r < c.rows; r++) {
    let zMax = 0;
    for (let j = 0; j < k - 1; j++) {
      const zj = (theta[j] as number) + (o[r * (k - 1) + j] as number);
      z[j] = zj;
      if (zj > zMax) zMax = zj;
    }
    z[k - 1] = 0;
    let den = 0;
    let num = 0;
    for (let i = 0; i < k; i++) {
      const ez = Math.exp((z[i] as number) - zMax);
      den += ez;
      num += (w[r * k + i] as number) * ez;
    }
    s += (count[r] as number) * (num > 0 ? Math.log(num / den) : Number.NEGATIVE_INFINITY);
  }
  return s;
};

/** A session's log-likelihood of the round level `rho`, its session level (normal, τ_session per odds) integrated out by a product rule. */
const sessionLogAtRound = (rho: V2, obs: CategoricalObservation, tauS: V2): number => {
  const h = hermiteNodes(SESSION_NODES);
  const terms: number[] = [];
  for (let a = 0; a < h.x.length; a++) {
    for (let b = 0; b < h.x.length; b++) {
      const theta: V2 = [rho[0] + tauS[0] * (h.x[a] as number), rho[1] + tauS[1] * (h.x[b] as number)];
      terms.push(Math.log((h.weight[a] as number) * (h.weight[b] as number)) + sessionLog(theta, obs));
    }
  }
  return logSumExp(terms);
};

/** The 2-D posterior's mean and sds of a log density: mode by damped Newton (numeric derivatives), then a grid ± 6 sds around it. */
function posterior2d(logPost: (x: V2) => number, start: V2, scale: V2): Joint2 {
  let x: V2 = [...start];
  const h: V2 = [1e-4 * Math.max(1e-3, scale[0]), 1e-4 * Math.max(1e-3, scale[1])];
  const gradHess = (at: V2): { g: V2; H: M2 } => {
    const f = (d0: number, d1: number) => logPost([at[0] + d0, at[1] + d1]);
    const f0 = f(0, 0);
    const [f0p, f0m, f1p, f1m] = [f(h[0], 0), f(-h[0], 0), f(0, h[1]), f(0, -h[1])];
    const cross = (f(h[0], h[1]) - f(h[0], -h[1]) - f(-h[0], h[1]) + f(-h[0], -h[1])) / (4 * h[0] * h[1]);
    return {
      g: [(f0p - f0m) / (2 * h[0]), (f1p - f1m) / (2 * h[1])],
      H: [
        [(f0p - 2 * f0 + f0m) / (h[0] * h[0]), cross],
        [cross, (f1p - 2 * f0 + f1m) / (h[1] * h[1])],
      ],
    };
  };
  let cov: M2 = [
    [scale[0] ** 2, 0],
    [0, scale[1] ** 2],
  ];
  for (let it = 0; it < 100; it++) {
    const { g, H } = gradHess(x);
    // −H must be positive definite for a Newton step; else a gradient step at the prior's scale
    const a = -H[0][0];
    const d = -H[1][1];
    const b = -H[0][1];
    const det = a * d - b * b;
    let step: V2;
    if (a > 0 && det > 0) {
      step = [(d * g[0] - b * g[1]) / det, (a * g[1] - b * g[0]) / det];
      cov = [
        [d / det, -b / det],
        [-b / det, a / det],
      ];
    } else step = [g[0] * scale[0] ** 2, g[1] * scale[1] ** 2];
    // damped: at most 2 prior scales per step, halved while the density falls
    const big = Math.max(Math.abs(step[0]) / scale[0], Math.abs(step[1]) / scale[1]);
    let f = big > 2 ? 2 / big : 1;
    const before = logPost(x);
    let next: V2 = [x[0] + f * step[0], x[1] + f * step[1]];
    while (logPost(next) < before && f > 1e-6) {
      f /= 2;
      next = [x[0] + f * step[0], x[1] + f * step[1]];
    }
    const moved = Math.abs(next[0] - x[0]) + Math.abs(next[1] - x[1]);
    x = next;
    if (moved < 1e-10) break;
  }
  // the grid over the mode ± 6 sds of its Laplace approximation, the product rule's moments
  const sd: V2 = [Math.sqrt(Math.max(cov[0][0], 1e-12)), Math.sqrt(Math.max(cov[1][1], 1e-12))];
  const step: V2 = [(2 * HALF_WIDTH * sd[0]) / (GRID - 1), (2 * HALF_WIDTH * sd[1]) / (GRID - 1)];
  const logs: number[] = [];
  const pts: V2[] = [];
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const p: V2 = [x[0] - HALF_WIDTH * sd[0] + i * step[0], x[1] - HALF_WIDTH * sd[1] + j * step[1]];
      pts.push(p);
      logs.push(logPost(p));
    }
  }
  const z = logSumExp(logs);
  const ws = logs.map((l) => Math.exp(l - z));
  let m0 = 0;
  let m1 = 0;
  pts.forEach(([p0, p1], k) => {
    m0 += (ws[k] as number) * p0;
    m1 += (ws[k] as number) * p1;
  });
  let c00 = 0;
  let c11 = 0;
  let c01 = 0;
  pts.forEach(([p0, p1], k) => {
    const w = ws[k] as number;
    c00 += w * (p0 - m0) ** 2;
    c11 += w * (p1 - m1) ** 2;
    c01 += w * (p0 - m0) * (p1 - m1);
  });
  return {
    mean: [m0, m1],
    cov: [
      [c00, c01],
      [c01, c11],
    ],
  };
}

/** The bivariate normal's log density of `x` around `m` with covariance `c` (up to a constant). */
const logBivariate = (x: V2, m: V2, c: M2): number => {
  const [[a, b], [, d]] = c;
  const det = a * d - b * b;
  const u = x[0] - m[0];
  const v = x[1] - m[1];
  return -0.5 * ((d * u * u - 2 * b * u * v + a * v * v) / det);
};

/**
 * The joint odds' figures at `target` (a session's name; 'new': the next session, no own events) and their round level:
 * means and covariance on the log-odds scale. `sessions`: every session's categorical observation of these odds.
 */
export function jointOdds(levels: readonly JointLevel[], sessions: readonly CategoricalSession[], target: string | 'new'): { round: Joint2; session: Joint2 } {
  const [l0, l1] = levels;
  if (levels.length !== 2 || l0 === undefined || l1 === undefined) throw new Error(`jointOdds: ${levels.length} odds; the product rule here is two-dimensional (three levels)`);
  const both = <T>(f: (l: JointLevel) => T): [T, T] => [f(l0), f(l1)];
  const v = both((l) => l.value);
  const sdRound = both((l) => Math.sqrt(l.termVar + l.tauRound * l.tauRound));
  const tauS = both((l) => l.tauSession);
  const others = sessions.filter((s) => s.session !== target);
  const own = target === 'new' ? [] : sessions.filter((s) => s.session === target);
  // the round level
  const roundPrior = (rho: V2): number => logStudent(rho[0] - v[0], sdRound[0], l0.nu) + logStudent(rho[1] - v[1], sdRound[1], l1.nu);
  const round: Joint2 =
    others.length === 0
      ? {
          mean: [...v],
          cov: [
            [sdRound[0] ** 2, 0],
            [0, sdRound[1] ** 2],
          ],
        }
      : posterior2d((rho) => roundPrior(rho) + others.reduce((sum, s) => sum + sessionLogAtRound(rho, s.obs, tauS), 0), v, sdRound);
  // this session's θ: the round widened by its session level
  const widen = both((l) => l.tauSession * l.tauSession * tFactor(l.nu));
  const prior: Joint2 = {
    mean: round.mean,
    cov: [
      [round.cov[0][0] + widen[0], round.cov[0][1]],
      [round.cov[1][0], round.cov[1][1] + widen[1]],
    ],
  };
  if (own.length === 0) return { round, session: prior };
  const priorSd: V2 = [Math.sqrt(prior.cov[0][0]), Math.sqrt(prior.cov[1][1])];
  // without other sessions the prior is the product of each odds' Student-t (round and session level in one scale)
  const logPrior =
    others.length === 0
      ? (theta: V2) => logStudent(theta[0] - v[0], priorSd[0], l0.nu) + logStudent(theta[1] - v[1], priorSd[1], l1.nu)
      : (theta: V2) => logBivariate(theta, prior.mean, prior.cov);
  const session = posterior2d((theta) => logPrior(theta) + own.reduce((sum, s) => sum + sessionLog(theta, s.obs), 0), prior.mean, priorSd);
  return { round, session };
}

/** `obs` with every event's posteriors moved by `by` × its sensitivity to `ref` (a secant's shifted observation, math §8.1). */
export const shiftedBy = (obs: CategoricalObservation, ref: string, by: number): CategoricalObservation => {
  const d = obs.sensitivities[ref as keyof typeof obs.sensitivities];
  if (d === undefined) return obs;
  return { ...obs, posteriors: obs.posteriors.map((row, e) => row.map((w, i) => Math.max(0, w + by * (((d[e] as number[] | undefined)?.[i] as number | undefined) ?? 0)))) };
};

/**
 * One pass's memo of `jointOdds` and `shiftedBy` (pure caching: the two odds of a pair, and their secants, ask the same
 * question). Created per pass and dropped with it; nothing in it outlives the pass (C31, C32).
 */
export type JointCache = {
  /** Each observation's id within the pass (a shifted one gets its own). */
  readonly ids: Map<CategoricalObservation, number>;
  /** The shifted observation of (observation id, ref, shift). */
  readonly shifted: Map<string, CategoricalObservation>;
  /** `jointOdds`' answer by its inputs. */
  readonly odds: Map<string, { round: Joint2; session: Joint2 }>;
};

export const jointCache = (): JointCache => ({ ids: new Map(), shifted: new Map(), odds: new Map() });

const idIn = (cache: JointCache, obs: CategoricalObservation): number => {
  let id = cache.ids.get(obs);
  if (id === undefined) {
    id = cache.ids.size;
    cache.ids.set(obs, id);
  }
  return id;
};

/** A number's exact key (String keeps every double; −0 apart from 0). */
const numKey = (x: number): string => (Object.is(x, -0) ? '-0' : String(x));

/** `shiftedBy`, the same object for the same (observation, ref, shift) within the pass. */
export const shiftedIn = (cache: JointCache, obs: CategoricalObservation, ref: string, by: number): CategoricalObservation => {
  const key = JSON.stringify([idIn(cache, obs), ref, numKey(by)]);
  let s = cache.shifted.get(key);
  if (s === undefined) {
    s = shiftedBy(obs, ref, by);
    cache.shifted.set(key, s);
  }
  return s;
};

/** `jointOdds`, once per distinct input within the pass (its levels' numbers, the sessions in order by name and observation, the target). */
export const jointOddsIn = (cache: JointCache, levels: readonly JointLevel[], sessions: readonly CategoricalSession[], target: string | 'new'): { round: Joint2; session: Joint2 } => {
  const key = JSON.stringify([
    target,
    levels.map((l) => [l.value, l.termVar, l.tauRound, l.tauSession, l.nu].map(numKey)),
    sessions.map((s) => [s.session, idIn(cache, s.obs)]),
  ]);
  let r = cache.odds.get(key);
  if (r === undefined) {
    r = jointOdds(levels, sessions, target);
    cache.odds.set(key, r);
  }
  return r;
};

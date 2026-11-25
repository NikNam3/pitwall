// The logistic family (race-model math §8.2; E17's pass difficulty): per session the passes per braking zone against
// the pace delta, a penalised logistic fit; the raw events are kept (so quick, C31.1). Each event may carry a fixed
// offset (a known part of its log-odds); `level` is the one-parameter capped fit E17 reads (ruling Q1 (a)):
// `P(passed) = cap · σ(level + offset)`, the cap and every other coefficient fixed by the caller, Jeffreys-penalised.
import { dropTail, invertSymmetric } from './matrix.ts';
import type { Mergeable, Prior } from './types.ts';

/**
 * One event: the pace delta `x`, whether the pass happened, its weight `w` (1 when measured; a discount lowers it), and
 * an optional fixed `offset` on its log-odds (0 without).
 */
export type LogisticRow = { x: number; passed: boolean; w: number; offset?: number };
/** The raw events in the order combined. */
export type LogisticStat = readonly LogisticRow[];

/**
 * The one-parameter capped fit's result: the level, its information `J` (the penalised objective's −second derivative
 * at it: 1 / J its variance), and `dLevel(row)`, the level's derivative in one event's offset (implicit function), so a
 * caller can differentiate it in anything an offset holds.
 */
export type LogisticLevel = { level: number; information: number; dLevel: (row: LogisticRow) => number };

export type LogisticFamily = Mergeable<LogisticStat> & {
  /** The statistic of raw events, weight 1 each (`offset` kept where given). */
  of(rows: readonly { x: number; passed: boolean; offset?: number }[]): LogisticStat;
  /**
   * `logit P(passed) = beta[0] + beta[1] · x + offset`, each coefficient penalised toward its prior (`prior.length` = 2);
   * `cov` the inverse of the penalised information.
   */
  estimate(s: LogisticStat, prior: readonly Prior[]): { beta: number[]; cov: number[][] };
  /**
   * The capped one-parameter fit: `P(passed) = cap · σ(level + offset)` (cap in (0, 1], default 1; `x` unused: a fixed
   * slope enters through the offsets): the maximum of the likelihood penalised by Jeffreys' invariant prior,
   * ½ log I(level) (Firth's bias reduction: finite also where every event passed or none did, where the likelihood's
   * own maximum lies at ±∞; its O(1/n) bias removed). `undefined` without an event of positive weight.
   */
  level(s: LogisticStat, opts?: { cap?: number }): LogisticLevel | undefined;
};

const MAX_ITERATIONS = 100;
const TOLERANCE = 1e-12;

const LEVEL_ITERATIONS = 200;
const LEVEL_TOLERANCE = 1e-13;
const LEVEL_HALVINGS = 60;

const offsetOf = (r: LogisticRow): number => r.offset ?? 0;
const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/**
 * One event at log-odds `eta` under the cap `c`: its log-likelihood `l` with its derivatives `l1`, `l2` in `eta`, and its
 * expected information `f` = w · (dp/dη)² / (p (1 − p)) = w · c σ (1 − σ)² / (1 − c σ), with its derivatives `f1`, `f2`.
 */
const terms = (r: LogisticRow, eta: number, c: number): { l: number; l1: number; l2: number; f: number; f1: number; f2: number } => {
  const s = sigmoid(eta);
  const ds = s * (1 - s);
  const w = r.w;
  const q = 1 - c * s;
  // f = w · g(σ), g = c N / D with N = σ (1 − σ)², D = 1 − c σ; its derivatives in η through dσ/dη = σ (1 − σ)
  const n = s * (1 - s) * (1 - s);
  const n1 = (1 - s) * (1 - 3 * s);
  const n2 = 6 * s - 4;
  const g = (c * n) / q;
  const g1 = (c * (n1 * q + c * n)) / (q * q);
  const g2 = (c * (n2 * q * q + 2 * c * (n1 * q + c * n))) / (q * q * q);
  const f = w * g;
  const f1 = w * g1 * ds;
  const f2 = w * (g2 * ds * ds + g1 * ds * (1 - 2 * s));
  if (r.passed) {
    // log(c · σ): derivatives (1 − σ) and −σ(1 − σ)
    return { l: w * (Math.log(c) - Math.log1p(Math.exp(-eta))), l1: w * (1 - s), l2: -w * ds, f, f1, f2 };
  }
  // log(1 − c · σ): derivatives −c σ(1 − σ) / (1 − c σ) and −c σ(1 − σ)(1 − 2σ + c σ²) / (1 − c σ)²
  return { l: w * Math.log(q), l1: (-w * c * ds) / q, l2: (-w * c * ds * (1 - 2 * s + c * s * s)) / (q * q), f, f1, f2 };
};

/** The penalised objective `P = ℓ + ½ log I` at a level: P, its derivative `u`, `j` = −P″, I and I′. */
type Penalised = { p: number; u: number; j: number; info: number; info1: number };

const penalisedAt = (s: LogisticStat, level: number, c: number): Penalised => {
  let l = 0;
  let l1 = 0;
  let l2 = 0;
  let i0 = 0;
  let i1 = 0;
  let i2 = 0;
  for (const r of s) {
    if (!(r.w > 0)) continue;
    const t = terms(r, level + offsetOf(r), c);
    l += t.l;
    l1 += t.l1;
    l2 += t.l2;
    i0 += t.f;
    i1 += t.f1;
    i2 += t.f2;
  }
  const ratio = i1 / i0;
  return { p: l + 0.5 * Math.log(i0), u: l1 + 0.5 * ratio, j: -(l2 + 0.5 * (i2 / i0 - ratio * ratio)), info: i0, info1: i1 };
};

const cappedLevel = (s: LogisticStat, c: number): LogisticLevel | undefined => {
  let passes = 0;
  let weight = 0;
  let offsets = 0;
  for (const r of s) {
    if (!(r.w > 0)) continue;
    weight += r.w;
    offsets += r.w * offsetOf(r);
    if (r.passed) passes += r.w;
  }
  if (!(weight > 0)) return undefined;
  // start where the share, half an event pulled inward, would sit at the mean offset (inside the cap)
  const share = Math.min((passes + 0.5) / (weight + 1) / c, 1 - 1e-6);
  let level = Math.log(share / (1 - share)) - offsets / weight;
  let at = penalisedAt(s, level, c);
  for (let it = 0; it < LEVEL_ITERATIONS; it++) {
    // Newton where the objective is concave, else a step by the expected information; halving keeps every step
    // uphill to within rounding (near the maximum the objective's change falls below it, the step does not)
    const curvature = at.j > 0 ? at.j : at.info;
    let step = at.u / curvature;
    let next = level + step;
    let nextAt = penalisedAt(s, next, c);
    const slack = 1e-13 * (1 + Math.abs(at.p));
    for (let h = 0; !(nextAt.p >= at.p - slack) && h < LEVEL_HALVINGS; h++) {
      step /= 2;
      next = level + step;
      nextAt = penalisedAt(s, next, c);
    }
    if (!(nextAt.p >= at.p - slack)) break;
    level = next;
    at = nextAt;
    if (Math.abs(step) < LEVEL_TOLERANCE * (1 + Math.abs(level))) break;
  }
  if (!(at.j > 0) || !Number.isFinite(level)) throw new Error('logistic: the penalised capped fit found no maximum');
  const final = level;
  const { info, info1, j } = at;
  return {
    level: final,
    information: j,
    // ∂u/∂offsetᵢ = ℓ″ᵢ + ½ (f″ᵢ / I − I′ f′ᵢ / I²); ∂level/∂offsetᵢ = (∂u/∂offsetᵢ) / J
    dLevel: (r) => {
      if (!(r.w > 0)) return 0;
      const t = terms(r, final + offsetOf(r), c);
      return (t.l2 + 0.5 * (t.f2 / info - (info1 * t.f1) / (info * info))) / j;
    },
  };
};

/** The penalised information and score at β (Newton–Raphson's pieces). */
const step = (s: LogisticStat, prior: readonly Prior[], beta: readonly number[]): { info: number[][]; score: number[] } => {
  const p0 = prior[0] as Prior;
  const p1 = prior[1] as Prior;
  const b0 = beta[0] as number;
  const b1 = beta[1] as number;
  let i00 = 1 / (p0.sd * p0.sd);
  let i01 = 0;
  let i11 = 1 / (p1.sd * p1.sd);
  let s0 = -(b0 - p0.mean) / (p0.sd * p0.sd);
  let s1 = -(b1 - p1.mean) / (p1.sd * p1.sd);
  for (const r of s) {
    const eta = b0 + b1 * r.x + offsetOf(r);
    const pr = 1 / (1 + Math.exp(-eta));
    const resid = r.w * ((r.passed ? 1 : 0) - pr);
    const v = r.w * pr * (1 - pr);
    s0 += resid;
    s1 += resid * r.x;
    i00 += v;
    i01 += v * r.x;
    i11 += v * r.x * r.x;
  }
  return {
    info: [
      [i00, i01],
      [i01, i11],
    ],
    score: [s0, s1],
  };
};

export const logistic: LogisticFamily = {
  empty: [],
  of: (rows) => rows.map((r) => ({ x: r.x, passed: r.passed, w: 1, ...(r.offset !== undefined && { offset: r.offset }) })),
  combine: (a, b) => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a, b) => dropTail(a, b),
  discount: (s, factor) => (factor === 1 ? s : s.map((r) => ({ x: r.x, passed: r.passed, w: r.w * factor, ...(r.offset !== undefined && { offset: r.offset }) }))),
  level: (s, opts) => {
    const cap = opts?.cap ?? 1;
    if (!(cap > 0 && cap <= 1)) throw new Error(`logistic: a cap in (0, 1], got ${cap}`);
    return cappedLevel(s, cap);
  },
  estimate: (s, prior) => {
    if (prior.length !== 2) throw new Error('logistic: one prior per coefficient (level, slope)');
    let beta = prior.map((p) => p.mean);
    for (let it = 0; it < MAX_ITERATIONS; it++) {
      const { info, score } = step(s, prior, beta);
      const cov = invertSymmetric(info);
      const d0 = ((cov[0] as number[])[0] as number) * (score[0] as number) + ((cov[0] as number[])[1] as number) * (score[1] as number);
      const d1 = ((cov[1] as number[])[0] as number) * (score[0] as number) + ((cov[1] as number[])[1] as number) * (score[1] as number);
      beta = [(beta[0] as number) + d0, (beta[1] as number) + d1];
      if (Math.abs(d0) + Math.abs(d1) < TOLERANCE * (1 + Math.abs(beta[0] as number) + Math.abs(beta[1] as number))) break;
    }
    return { beta, cov: invertSymmetric(step(s, prior, beta).info) };
  },
};

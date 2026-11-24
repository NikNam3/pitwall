// The logistic family (race-model math §8.2; E17's pass difficulty): per session the passes per braking zone against
// the pace delta, a penalised logistic fit; the raw events are kept (so quick, C31.1).
import { dropTail, invertSymmetric } from './matrix.ts';
import type { Mergeable, Prior } from './types.ts';

/** One event: the pace delta `x`, whether the pass happened, its weight `w` (1 when measured; a discount lowers it). */
export type LogisticRow = { x: number; passed: boolean; w: number };
/** The raw events in the order combined. */
export type LogisticStat = readonly LogisticRow[];

export type LogisticFamily = Mergeable<LogisticStat> & {
  /** The statistic of raw events, weight 1 each. */
  of(rows: readonly { x: number; passed: boolean }[]): LogisticStat;
  /**
   * `logit P(passed) = beta[0] + beta[1] · x`, each coefficient penalised toward its prior (`prior.length` = 2);
   * `cov` the inverse of the penalised information.
   */
  estimate(s: LogisticStat, prior: readonly Prior[]): { beta: number[]; cov: number[][] };
};

const MAX_ITERATIONS = 100;
const TOLERANCE = 1e-12;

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
    const eta = b0 + b1 * r.x;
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
  of: (rows) => rows.map((r) => ({ x: r.x, passed: r.passed, w: 1 })),
  combine: (a, b) => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a, b) => dropTail(a, b),
  discount: (s, factor) => (factor === 1 ? s : s.map((r) => ({ x: r.x, passed: r.passed, w: r.w * factor }))),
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

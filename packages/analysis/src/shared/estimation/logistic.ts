// The logistic family (race-model math §8.2; E17's pass difficulty): per session the passes per braking zone against
// the pace delta, a penalised logistic fit; the raw events are kept (so quick, C31.1).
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

const stub = (): never => {
  throw new Error('M2b');
};

export const logistic: LogisticFamily = {
  empty: [],
  of: stub,
  combine: stub,
  subtract: stub,
  discount: stub,
  estimate: stub,
};

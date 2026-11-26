// A τ posterior as a stored value, and a no-data profile's τ (race-model math §4.3, R61, C86): the one owner (C43).
import { known, type ProfileValue, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { EstimatorCtx } from '@pitwall/engine/readers';
import type { TauPosterior } from './tau.ts';

const Z95 = 1.959963984540054;

/** What a stored τ carries besides its posterior: its own spread (default its total), df, sessions, sensitivities, no-data flag. */
export type TauValueExtra = {
  own?: number;
  df?: number;
  sessions?: readonly SessionRef[];
  sensitivities?: Record<ValueRef, number>;
  noData?: boolean;
  spreadKind?: ProfileValue['spreadKind'];
};

/** A τ posterior as a stored value: its median ± half its 95 % interval in sds (`(hi − lo) / (2 z₀.₉₇₅)`). */
export const tauValue = (p: TauPosterior, ctx: Pick<EstimatorCtx, 'hyper'>, extra: TauValueExtra = {}): ProfileValue => {
  const total = (p.hi - p.lo) / (2 * Z95);
  return {
    value: known(p.median, 0),
    total,
    own: extra.own ?? total,
    df: extra.df ?? 0,
    spreadKind: extra.spreadKind ?? 'parameter',
    sensitivities: extra.sensitivities ?? {},
    source: {
      kind: 'learned',
      sessions: (extra.sessions ?? []).map((ref) => ({ ref, stats: '' })),
      used: {},
      hyper: ctx.hyper,
      against: '',
      gameVersion: null,
      estimatorVersion: 1,
      learnedAt: '',
      ...(extra.noData === true && { noData: true as const }),
    },
    stale: false,
  };
};

/**
 * A stored τ (`value ± total`, as `tauValue` stores one) back as a posterior: the log-normal of median `value` whose
 * stored form it is (log sd `asinh(z · total / value) / z`).
 */
export const storedTau = (v: { value: number; total: number }): TauPosterior => {
  // a τ of 0 has no log scale: it stands as it is
  if (!(v.value > 0)) return { median: v.value, lo: v.value, hi: v.value };
  const s =Math.asinh((Z95 * v.total) / v.value) / Z95;
  return { median: v.value, lo: v.value * Math.exp(-Z95 * s), hi: v.value * Math.exp(Z95 * s) };
};

/**
 * A profile's τ with no data of its own: its population's τ as a log-normal widened by the spread of log τ between
 * profiles (median the population's; log sd √(spread.median² + s_P²), s_P the population's stored spread on the log
 * scale: `asinh(z · total / median) / z`, so the stored form of a log-normal of log sd s is `median · sinh(z s) / z`).
 */
export const noDataTau = (population: TauPosterior, spread: TauPosterior): TauPosterior => {
  const m = population.median;
  const total = (population.hi - population.lo) / (2 * Z95);
  const sP = Math.asinh((Z95 * total) / m) / Z95;
  const s = Math.hypot(spread.median, sP);
  return { median: m, lo: m * Math.exp(-Z95 * s), hi: m * Math.exp(Z95 * s) };
};

/**
 * A no-data profile's stored τ (C86): `noDataTau` as a stored value, own spread the between spread alone
 * (`median · sinh(z τ_b) / z`), sensitivity 1 to its parent `ref`, flagged no-data.
 */
export const noDataTauValue = (
  population: TauPosterior,
  spread: TauPosterior,
  ctx: Pick<EstimatorCtx, 'hyper'>,
  ref: ValueRef,
  spreadKind: ProfileValue['spreadKind'] = 'parameter',
): ProfileValue => {
  const tb = spread.median;
  return tauValue(noDataTau(population, spread), ctx, {
    own: (population.median * Math.sinh(Z95 * tb)) / Z95,
    sensitivities: { [ref]: 1 },
    noData: true,
    spreadKind,
  });
};

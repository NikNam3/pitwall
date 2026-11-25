// The chain's spreads (race model Plan 2 Task M7a; math §4.3, §8.1, §9.2; R18, R61, R74, R77): the nested levels'
// likelihood `profileTaus` grids for a per-setting entry's τs, a τ posterior as a stored value, a declared spread as a
// log-normal prior, and every learned value's total spread as `chainCovariance`'s diagonal over the learned layer.
import { createHash } from 'node:crypto';
import { chainCovariance, type TauPosterior, type TauPrior } from '@pitwall/analysis';
import type { ChainedValue, ProfileValue, ValueRef } from '@pitwall/domain';

/** The two-sided 95 % normal quantile. */
const Z95 = 1.959963984540054;

/** One session of one profile on the level's scale: `y ± √v` and its round (its age weight already in `v`: the observation of a discounted statistic). */
export type LevelGroup = { y: number; v: number; round: string };

/**
 * The normal nested marginal of one profile's sessions, `y_i = μ + u_round + u_session + e_i`, μ flat and integrated out:
 * what `profileTaus` grids (as the pit-stop and pit-loss estimators' own).
 */
export const nestedLogLik = (groups: readonly LevelGroup[]): ((lr: number, ls: number) => number) => {
  const rounds = new Map<string, LevelGroup[]>();
  for (const g of groups) rounds.set(g.round, [...(rounds.get(g.round) ?? []), g]);
  const byRound = [...rounds.values()];
  return (lr, ls) => {
    const tauR2 = Math.exp(2 * lr);
    const tauS2 = Math.exp(2 * ls);
    let logDet = 0;
    let quad = 0;
    let num = 0;
    let prec = 0;
    for (const gs of byRound) {
      let sd = 0;
      let sdy = 0;
      let sdyy = 0;
      for (const g of gs) {
        const v = g.v + tauS2;
        logDet += Math.log(v);
        sd += 1 / v;
        sdy += g.y / v;
        sdyy += (g.y * g.y) / v;
      }
      const k = 1 + tauR2 * sd;
      logDet += Math.log(k);
      quad += sdyy - (tauR2 * sdy * sdy) / k;
      prec += sd / k;
      num += sdy / k;
    }
    return -0.5 * (logDet + Math.log(prec) + quad - (num * num) / prec);
  };
};

/** A positive value ± spread (a declared τ or between spread) as a log-normal prior on it. */
export const logPrior = (v: ProfileValue | undefined): TauPrior => {
  if (v === undefined || !v.value.known || !(v.value.value > 0)) throw new Error('logPrior: a spread needs a positive declared value');
  const value = v.value.value;
  // numerics only: a log-normal needs a positive sd
  return { logMean: Math.log(value), logSd: Math.max(Math.sqrt(Math.log1p((v.total / value) ** 2)), 1e-3) };
};

/** A τ posterior's median and its sd (half its 95 % interval over 1.96). */
export const tauNumbers = (p: TauPosterior): { value: number; sd: number } => ({ value: p.median, sd: (p.hi - p.lo) / (2 * Z95) });

/** A value's fingerprint (math §9.3): its number and spreads, never its learning date. */
export const valueFingerprint = (v: ProfileValue | undefined): string =>
  v === undefined ? 'none' : fingerprint(JSON.stringify([v.value, v.total, v.own, v.df, v.spreadKind]));

/** A short content hash. */
export const fingerprint = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/**
 * Every known value's total spread: `chainCovariance`'s diagonal over the learned layer (math §8.1), computed per
 * connected part (values tied by a sensitivity or a block), so unrelated values never meet in one matrix.
 */
export function chainTotals(values: ReadonlyMap<ValueRef, ProfileValue>): Map<ValueRef, number> {
  const known = [...values].filter(([, v]) => v.value.known);
  const index = new Map(known.map(([ref], i) => [ref, i]));
  const parent = known.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    let j = i;
    while (parent[j] !== r) {
      const next = parent[j] as number;
      parent[j] = r;
      j = next;
    }
    return r;
  };
  const join = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  known.forEach(([, v], i) => {
    for (const ref of [...Object.keys(v.sensitivities), ...Object.keys(v.block?.covariance ?? {})] as ValueRef[]) {
      const j = index.get(ref);
      if (j !== undefined) join(i, j);
    }
  });
  const parts = new Map<number, number[]>();
  known.forEach((_, i) => {
    const r = find(i);
    parts.set(r, [...(parts.get(r) ?? []), i]);
  });
  const out = new Map<ValueRef, number>();
  for (const members of parts.values()) {
    const chained: ChainedValue[] = members.map((i) => {
      const [ref, v] = known[i] as [ValueRef, ProfileValue];
      return {
        ref,
        value: (v.value as { value: number }).value,
        own: v.own,
        df: v.df,
        sensitivities: v.sensitivities,
        ...(v.block !== undefined && { block: v.block }),
      };
    });
    if (chained.length === 1 && Object.keys((chained[0] as ChainedValue).sensitivities).length === 0 && chained[0]?.block === undefined) {
      out.set((chained[0] as ChainedValue).ref, (chained[0] as ChainedValue).own);
      continue;
    }
    const refs = chained.map((c) => c.ref);
    const cov = chainCovariance(chained, [], refs);
    refs.forEach((ref, k) => out.set(ref, Math.sqrt(Math.max(0, (cov[k] as number[])[k] as number))));
  }
  return out;
}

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

/** One session's counts on the level's scale (the log-rate, R43): `events` over `exposure`, its age weight `weight`. */
export type CountSession = { events: number; exposure: number; weight: number };

const MAX_ITERATIONS = 100;
const TOLERANCE = 1e-10;
/** A Newton step moves no level more than this (log units). */
const MAX_STEP = 2;

/** A Student-t level's log density up to a constant in the level and its scale (ν fixed); the normal's at ν = ∞. */
const logT = (x: number, scale: number, nu: number): number => {
  const z = x / scale;
  return -Math.log(scale) - (Number.isFinite(nu) ? ((nu + 1) / 2) * Math.log1p((z * z) / nu) : (z * z) / 2);
};

/** A t level's scale-mixture precision and its curvature (the exact one where positive), as M2b's `rateLaplace`. */
const levelCurvature = (x: number, scale: number, nu: number): { prec: number; curv: number } => {
  const c2 = scale * scale;
  if (!Number.isFinite(nu)) return { prec: 1 / c2, curv: 1 / c2 };
  const prec = (nu + 1) / (nu + (x * x) / c2) / c2;
  const a = nu * c2 + x * x;
  const exact = ((nu + 1) * (nu * c2 - x * x)) / (a * a);
  return { prec, curv: exact > 0 ? exact : prec };
};

/**
 * The rate family's penalised log-rate (R43; supervisor ruling on M7a implement round 1's Q2): θ flat with the Jeffreys
 * penalty `e^{θ/2}` (finite for zero events), each round's level `u ~ t_ν(0, tauRound)` and each session's
 * `d ~ t_ν(0, tauSession / √weight)` (a τ of 0: no such level), `events ~ Poisson(exposure · e^{θ+u+d})` with
 * log-likelihood × weight, as M2b's `rateLaplace`. The Laplace step over (θ, u, d): `theta ± sd` θ's mode and Laplace
 * precision, `log` the log marginal likelihood up to a constant the same for every τ (what `profileTaus` grids).
 * `state` warm-starts the levels (left at the mode). Every round's sessions hold exposure.
 */
export function countLaplace(
  rounds: readonly (readonly CountSession[])[],
  tauRound: number,
  tauSession: number,
  nu: number,
  state?: { theta: number; u: Float64Array; d: Float64Array },
): { log: number; theta: number; sd: number } {
  const hasU = tauRound > 0;
  const hasD = tauSession > 0;
  const nw = rounds.length;
  const nd = rounds.reduce((n, r) => n + r.length, 0);
  let events = 0;
  let exposure = 0;
  for (const r of rounds) {
    for (const s of r) {
      events += s.weight * s.events;
      exposure += s.weight * s.exposure;
    }
  }
  if (!(exposure > 0)) throw new Error('countLaplace: no exposure');
  const u = state?.u ?? new Float64Array(nw);
  const d = state?.d ?? new Float64Array(nd);
  let th = state !== undefined && Number.isFinite(state.theta) ? state.theta : Math.log((events + 0.5) / exposure);
  const gu = new Float64Array(nw);
  const aw = new Float64Array(nw);
  const kw = new Float64Array(nw);
  const gd = new Float64Array(nd);
  const dd = new Float64Array(nd);
  const hd = new Float64Array(nd);
  const sessionScale = (s: CountSession): number => tauSession / Math.sqrt(s.weight);
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    // the Jeffreys penalty's gradient; θ flat otherwise
    let gTh = 0.5;
    let hTh = 0;
    let i = 0;
    for (let w = 0; w < nw; w++) {
      const uw = hasU ? (u[w] as number) : 0;
      let K = 0;
      let G = 0;
      for (const s of rounds[w] as readonly CountSession[]) {
        const ds = hasD ? (d[i] as number) : 0;
        const mu = s.weight * s.exposure * Math.exp(th + uw + ds);
        const go = s.weight * s.events - mu;
        if (hasD) {
          const lv = levelCurvature(ds, sessionScale(s), nu);
          const g = go - lv.prec * ds;
          const D = mu + lv.curv;
          gd[i] = g;
          dd[i] = D;
          hd[i] = mu;
          K += (mu * lv.curv) / D;
          G += go - (mu * g) / D;
        } else {
          K += mu;
          G += go;
        }
        i++;
      }
      if (hasU) {
        const lu = levelCurvature(uw, tauRound, nu);
        aw[w] = K + lu.curv;
        kw[w] = K;
        gu[w] = G - lu.prec * uw;
        hTh += K - (K * K) / (aw[w] as number);
        gTh += G - (K * (gu[w] as number)) / (aw[w] as number);
      } else {
        hTh += K;
        gTh += G;
      }
    }
    const dTh = hTh > 0 ? gTh / hTh : Math.sign(gTh) * MAX_STEP;
    let biggest = Math.abs(dTh);
    i = 0;
    for (let w = 0; w < nw; w++) {
      const du = hasU ? ((gu[w] as number) - (kw[w] as number) * dTh) / (aw[w] as number) : 0;
      gu[w] = du;
      biggest = Math.max(biggest, Math.abs(du));
      for (let k = 0; k < (rounds[w] as readonly CountSession[]).length; k++) {
        const step = hasD ? ((gd[i] as number) - (hd[i] as number) * (du + dTh)) / (dd[i] as number) : 0;
        gd[i] = step;
        biggest = Math.max(biggest, Math.abs(step));
        i++;
      }
    }
    const f = biggest > MAX_STEP ? MAX_STEP / biggest : 1;
    th += f * dTh;
    if (hasU) for (let w = 0; w < nw; w++) u[w] = (u[w] as number) + f * (gu[w] as number);
    if (hasD) for (let k = 0; k < nd; k++) d[k] = (d[k] as number) + f * (gd[k] as number);
    if (biggest * f < TOLERANCE) break;
  }
  // log p ≈ f(θ̂, û, d̂) − ½ log det H, H with the scale mixtures' curvature (as M2b's `rateLaplace`)
  let log = 0.5 * th;
  let logDet = 0;
  let hTh = 0;
  let i = 0;
  for (let w = 0; w < nw; w++) {
    const uw = hasU ? (u[w] as number) : 0;
    let K = 0;
    for (const s of rounds[w] as readonly CountSession[]) {
      const ds = hasD ? (d[i] as number) : 0;
      const eta = th + uw + ds;
      const mu = s.weight * s.exposure * Math.exp(eta);
      log += s.weight * s.events * eta - mu;
      if (hasD) {
        const scale = sessionScale(s);
        const prec = levelCurvature(ds, scale, nu).prec;
        const D = mu + prec;
        log += logT(ds, scale, nu);
        logDet += Math.log(D);
        K += (mu * prec) / D;
      } else {
        K += mu;
      }
      i++;
    }
    if (hasU) {
      const a = K + levelCurvature(uw, tauRound, nu).prec;
      log += logT(uw, tauRound, nu);
      logDet += Math.log(a);
      hTh += K - (K * K) / a;
    } else {
      hTh += K;
    }
  }
  logDet += Math.log(hTh);
  if (state !== undefined) state.theta = th;
  return { log: log - 0.5 * logDet, theta: th, sd: 1 / Math.sqrt(hTh) };
}

/**
 * One profile's count sessions by round as `profileTaus` grids them: the log marginal of its two τs (`countLaplace`,
 * warm-started from the last grid point).
 */
export const countLogLik = (groups: readonly (CountSession & { round: string })[], nu: number): ((lr: number, ls: number) => number) => {
  const rounds = new Map<string, CountSession[]>();
  for (const g of groups) rounds.set(g.round, [...(rounds.get(g.round) ?? []), { events: g.events, exposure: g.exposure, weight: g.weight }]);
  const byRound = [...rounds.values()];
  const nd = byRound.reduce((n, r) => n + r.length, 0);
  const state = { theta: Number.NaN, u: new Float64Array(byRound.length), d: new Float64Array(nd) };
  return (lr, ls) => countLaplace(byRound, Math.exp(lr), Math.exp(ls), nu, state).log;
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

// The pooled-sessions family (race-model math §3.1, §8.2, §9.6): per session the value's own estimate with its
// within-session variance and its age weight; the value and its round and session τ (Student-t levels, ν); the spread
// counts sessions, not laps.
import { dropTail } from './matrix.ts';
import { penalisedMarginal } from './penalised.ts';
import { logNormal, logStudent } from './quadrature.ts';
import { tWeight } from './student.ts';
import { tauPosterior, type TauGroup, type TauPosterior } from './tau.ts';
import type { Mergeable, Prior, TauPrior } from './types.ts';

/** One session: its own estimate `y`, its within-session variance `v` > 0, its age weight `a` in (0, 1], its round. */
export type PooledGroup = TauGroup & { a: number; round: string };
/** One group per session, in the order combined. */
export type PooledStat = readonly PooledGroup[];

/**
 * The value from the groups with weights `w_i = a_i / (v_i + τ²)` (math §9.6; τ the session and round levels, t with
 * ν), shrunk toward the prior (the prior itself without a group); `tau` the session τ's posterior; `predictive` the
 * spread of the value in a new session; `df` = effective sessions − 1, effective sessions `(Σa_i)² / Σa_i²` (0 without a
 * group).
 */
export type PooledEstimate = { value: number; spread: number; tau: TauPosterior; predictive: number; df: number };

export type PooledFamily = Mergeable<PooledStat> & {
  /**
   * `of(y, v, round)`: one session, age weight 1. `combine` concatenates; `subtract(a, b)` removes b's groups from the
   * end of a (throws unless they are a's last ones, equal); `discount(s, a)`: every group's age weight × a (math §9.6).
   */
  of(y: number, v: number, round: string): PooledStat;
  estimate(s: PooledStat, prior: Prior, tau: { session: TauPrior; round: TauPrior }, nu: number): PooledEstimate & { tauRound: TauPosterior };
};

const MAX_ITERATIONS = 200;
const TOLERANCE = 1e-12;

/** The groups by round, each round with its sessions' indices and its mean age weight. */
type Rounds = { members: number[][]; meanA: number[]; roundOf: number[] };

const roundsOf = (s: PooledStat): Rounds => {
  const index = new Map<string, number>();
  const members: number[][] = [];
  const roundOf: number[] = [];
  s.forEach((g, i) => {
    let r = index.get(g.round);
    if (r === undefined) {
      r = members.length;
      index.set(g.round, r);
      members.push([]);
    }
    (members[r] as number[]).push(i);
    roundOf.push(r);
  });
  const meanA = members.map((m) => m.reduce((sum, i) => sum + (s[i] as PooledGroup).a, 0) / m.length);
  return { members, meanA, roundOf };
};

/**
 * The nested levels at the scale-mixture fixed point (math §3.2): `y_i = μ + u_round + u_session + e_i`, each level
 * Student-t (scale τ, ν); an age weight a multiplies every observation's precision of its session (noise and levels:
 * `v / a`, `τ_S² / a`, the round's `τ_W² / ā`, ā its sessions' mean weight). Each level's mixing weight
 * `(ν + 1) / (ν + r²)` from its posterior mode, iterated to the fixed point. `log`: the Laplace log marginal likelihood
 * (μ flat unless `prior`), the normal one exactly when ν = ∞. `mean ± sd`: μ's posterior at the fixed point.
 */
const nested = (
  s: PooledStat,
  rounds: Rounds,
  tauS: number,
  tauW: number,
  nu: number,
  prior?: Prior,
): { log: number; mean: number; sd: number } => {
  const n = s.length;
  const nr = rounds.members.length;
  const lambdaS = new Float64Array(n).fill(1);
  const lambdaW = new Float64Array(nr).fill(1);
  const noise = new Float64Array(n);
  const level = new Float64Array(n);
  const roundVar = new Float64Array(nr);
  const sumD = new Float64Array(nr);
  const sumDy = new Float64Array(nr);
  const uW = new Float64Array(nr);
  const uS = new Float64Array(n);
  const p0 = prior === undefined ? 0 : 1 / (prior.sd * prior.sd);
  let mu = 0;
  let precision = 0;
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    for (let i = 0; i < n; i++) {
      const g = s[i] as PooledGroup;
      noise[i] = g.v / g.a;
      level[i] = (tauS * tauS) / (g.a * (lambdaS[i] as number));
    }
    let num = prior === undefined ? 0 : (prior.mean as number) * p0;
    precision = p0;
    for (let r = 0; r < nr; r++) {
      roundVar[r] = (tauW * tauW) / ((rounds.meanA[r] as number) * (lambdaW[r] as number));
      let sd = 0;
      let sdy = 0;
      for (const i of rounds.members[r] as number[]) {
        const d = 1 / ((noise[i] as number) + (level[i] as number));
        sd += d;
        sdy += d * (s[i] as PooledGroup).y;
      }
      sumD[r] = sd;
      sumDy[r] = sdy;
      const k = 1 + (roundVar[r] as number) * sd;
      precision += sd / k;
      num += sdy / k;
    }
    mu = num / precision;
    let change = 0;
    for (let r = 0; r < nr; r++) {
      const w = roundVar[r] as number;
      const u = (w * ((sumDy[r] as number) - mu * (sumD[r] as number))) / (1 + w * (sumD[r] as number));
      uW[r] = u;
      const next = tWeight((u * Math.sqrt(rounds.meanA[r] as number)) / tauW, nu);
      change = Math.max(change, Math.abs(next - (lambdaW[r] as number)));
      lambdaW[r] = next;
    }
    for (let i = 0; i < n; i++) {
      const g = s[i] as PooledGroup;
      const lv = level[i] as number;
      const u = (lv / ((noise[i] as number) + lv)) * (g.y - mu - (uW[rounds.roundOf[i] as number] as number));
      uS[i] = u;
      const next = tWeight((u * Math.sqrt(g.a)) / tauS, nu);
      change = Math.max(change, Math.abs(next - (lambdaS[i] as number)));
      lambdaS[i] = next;
    }
    if (!Number.isFinite(nu) || change < TOLERANCE) break;
  }
  // the working normal model's marginal at the fixed point (μ integrated: flat, or against its prior)
  let logDet = 0;
  let quad = 0;
  let num = prior === undefined ? 0 : prior.mean * p0;
  let prec = p0;
  for (let r = 0; r < nr; r++) {
    const w = roundVar[r] as number;
    let sd = 0;
    let sdy = 0;
    let sdyy = 0;
    for (const i of rounds.members[r] as number[]) {
      const v = (noise[i] as number) + (level[i] as number);
      const y = (s[i] as PooledGroup).y;
      logDet += Math.log(v);
      sd += 1 / v;
      sdy += y / v;
      sdyy += (y * y) / v;
    }
    const k = 1 + w * sd;
    logDet += Math.log(k);
    quad += sdyy - (w * sdy * sdy) / k;
    prec += sd / k;
    num += sdy / k;
  }
  if (prior !== undefined) quad += prior.mean * prior.mean * p0 - Math.log(p0);
  let log = -0.5 * (logDet + Math.log(prec) + quad - (num * num) / prec);
  // the Laplace correction: each level's t density in place of its working normal one
  if (Number.isFinite(nu)) {
    for (let r = 0; r < nr; r++) {
      const u = uW[r] as number;
      log += logStudent(u, tauW / Math.sqrt(rounds.meanA[r] as number), nu) - logNormal(u, roundVar[r] as number);
    }
    for (let i = 0; i < n; i++) {
      const u = uS[i] as number;
      log += logStudent(u, tauS / Math.sqrt((s[i] as PooledGroup).a), nu) - logNormal(u, level[i] as number);
    }
  }
  return { log, mean: mu, sd: 1 / Math.sqrt(precision) };
};

/** The t's predictive variance factor ν / (ν − 2) (math §3.2); ∞ for ν ≤ 2. */
export const predictiveFactor = (nu: number): number => (!Number.isFinite(nu) ? 1 : nu > 2 ? nu / (nu - 2) : Number.POSITIVE_INFINITY);

/** From the log-τ posterior's MAP and covariance: the median and central 95 % interval. */
const posteriorOf = (r: { median: number[]; lo: number[]; hi: number[] }, j: number): TauPosterior => ({
  median: r.median[j] as number,
  lo: r.lo[j] as number,
  hi: r.hi[j] as number,
});

/** The pooled estimate of `s` (see `PooledFamily.estimate`); shared with `perSessionPooled`. */
export const pooledEstimate = (
  s: PooledStat,
  prior: Prior,
  tau: { session: TauPrior; round: TauPrior },
  nu: number,
): PooledEstimate & { tauRound: TauPosterior } => {
  if (s.length === 0) {
    return {
      value: prior.mean,
      spread: prior.sd,
      tau: tauPosterior([], tau.session),
      tauRound: tauPosterior([], tau.round),
      predictive: Math.sqrt(
        (Math.exp(2 * tau.session.logMean) + Math.exp(2 * tau.round.logMean)) * predictiveFactor(nu) + prior.sd * prior.sd,
      ),
      df: 0,
    };
  }
  const rounds = roundsOf(s);
  const taus = penalisedMarginal(
    (lt) => nested(s, rounds, Math.exp(lt[0] as number), Math.exp(lt[1] as number), nu).log,
    [tau.session, tau.round],
  );
  const tauS = taus.median[0] as number;
  const tauW = taus.median[1] as number;
  const fit = nested(s, rounds, tauS, tauW, nu, prior);
  let sa = 0;
  let saa = 0;
  for (const g of s) {
    sa += g.a;
    saa += g.a * g.a;
  }
  return {
    value: fit.mean,
    spread: fit.sd,
    tau: posteriorOf(taus, 0),
    tauRound: posteriorOf(taus, 1),
    predictive: Math.sqrt((tauS * tauS + tauW * tauW) * predictiveFactor(nu) + fit.sd * fit.sd),
    df: (sa * sa) / saa - 1,
  };
};

export const pooled: PooledFamily = {
  empty: [],
  of: (y, v, round) => [{ y, v, a: 1, round }],
  combine: (a, b) => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a, b) => dropTail(a, b),
  discount: (s, factor) => (factor === 1 ? s : s.map((g) => ({ y: g.y, v: g.v, a: g.a * factor, round: g.round }))),
  estimate: pooledEstimate,
};

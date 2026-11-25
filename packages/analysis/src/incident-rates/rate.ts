// A driver role's count entry (race model Plan 2 E16; math §2.6, §2.7, §3.2, §4.3, §8.2; R43, R60, R61, R65; C31,
// C62a, C86): events over laps driven, one statistic per session (its counts per profile), the rate learned on the
// log-rate. Each profile's sessions deviate by their round and session level (Student-t, ν), the round level shared by
// the sessions of one round (`SessionSlice.round`, C62 "Rounds"; supervisor ruling B6FIX Q1 (a)): the nested count
// levels `race-hazard` uses (`nestedLaplace` over the profile's rounds of counts), an age weight multiplying every
// precision of its session; each profile's τs through `profileTaus` toward its population's (R61); the profile's log-rate deviates
// from its population's by a Student-t of scale τ_b / μ (R65: the scale mixture `tShrink` applies to an own normal
// estimate, here against the counts' own likelihood on the log-rate grid, finite for a profile with no events; math
// §4.1: rates pull in logs); the population (a root on its declared default) learns from every profile below it
// (C62a), its value and τ_b on a grid. One pass, no iteration.
import type { EntryKey, ParentRef, ProfileId, ProfileKind, SessionRef, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { levelState, nestedLaplace, thetaLogLik, type LevelObs, type LevelRounds } from '../race-hazard/levels.ts';
import { profileTaus } from '../shared/estimation/profile-taus.ts';
import { logNormal, logStudent } from '../shared/estimation/quadrature.ts';
import type { RateSession } from '../shared/estimation/rate-level.ts';
import type { Counts, SessionCounts } from './counts.ts';
import {
  combineSessions,
  discountSessions,
  dropSessions,
  fromPosterior,
  gridOf,
  groupsOf,
  keysOf,
  logSumExpOf,
  momentsOf,
  refOf,
  resolvedOf,
  tauPriorOf,
  writeGroup,
  type GroupFit,
  type MemberFit,
  type Scalar,
} from './pooling.ts';

/** The rate family's statistic: one entry per session, in the order combined. */
export type RateStat = readonly SessionCounts[];

/** The log-rate grid every profile's likelihood is taken on: rates per lap from 1e-6 to 1. */
const THETA_LO = Math.log(1e-6);
const THETA_HI = 0;
const THETA_POINTS = 321;
/** The population's grid: its value over its prior ± 5 sds (on the log scale), its τ_b over its prior's log ± 5 sds. */
const MU_POINTS = 81;
const TB_POINTS = 41;
const PRIOR_SDS = 5;
/** Below this log sd τ_b's prior holds it: one grid point. */
const TB_FIXED_LOG_SD = 0.05;
/** The smallest rate the population's grid reaches. */
const MU_FLOOR = 1e-6;

const THETA = gridOf(THETA_LO, THETA_HI, THETA_POINTS);
const THETA_STEP = (THETA_HI - THETA_LO) / (THETA_POINTS - 1);

/**
 * A profile's sessions with data (exposure > 0, age weight > 0), age weights kept apart (`rateLevel`'s weight), and the
 * same sessions grouped by their round, in order of first mention.
 */
const sessionsOf = (s: RateStat, profile: ProfileId): { sessions: RateSession[]; rounds: LevelRounds; refs: SessionRef[] } => {
  const sessions: RateSession[] = [];
  const byRound = new Map<string, LevelObs[]>();
  const refs: SessionRef[] = [];
  for (const entry of s) {
    const c = Object.hasOwn(entry.byProfile, profile) ? entry.byProfile[profile] : undefined;
    if (c === undefined || !(c.exposure > 0) || !(entry.weight > 0)) continue;
    sessions.push({ events: c.events, exposure: c.exposure, weight: entry.weight });
    const round = byRound.get(entry.round) ?? [];
    round.push({ kind: 'counts', events: c.events, exposure: c.exposure, weight: entry.weight });
    byRound.set(entry.round, round);
    refs.push(entry.ref);
  }
  return { sessions, rounds: [...byRound.values()], refs };
};

/** Every profile the statistic names. */
const namedOf = (s: RateStat): Set<ProfileId> => {
  const named = new Set<ProfileId>();
  for (const entry of s) for (const p of Object.keys(entry.byProfile)) named.add(p);
  return named;
};

type Member = { id: ProfileId; sessions: RateSession[]; rounds: LevelRounds; refs: SessionRef[] };

/** One member's log-likelihood of its log-rate on the grid, its round and session levels integrated at its τs. */
const likelihoodOn = (m: Member, tau: { round: number; session: number }, nu: number): Float64Array => thetaLogLik(m.rounds, tau.round, tau.session, nu, THETA);

/** The log prior of each grid log-rate for a profile whose population's rate is μ, between spread τ_b (Student-t on the log-rate, scale τ_b / μ). */
const betweenPrior = (mu: number, tb: number, nu: number, into: Float64Array): Float64Array => {
  const m = Math.log(mu);
  const scale = tb / mu;
  for (let g = 0; g < THETA_POINTS; g++) into[g] = logStudent((THETA[g] as number) - m, scale, nu);
  return into;
};

/** A member's posterior rate given its population's μ and τ_b. */
const memberRate = (lik: Float64Array, mu: number, tb: number, nu: number, work: Float64Array): { mean: number; sd: number } => {
  betweenPrior(mu, tb, nu, work);
  for (let g = 0; g < THETA_POINTS; g++) work[g] = (work[g] as number) + (lik[g] as number);
  return momentsOf(THETA, work, Math.exp);
};

/** Fits one group: its members' τs, the population's rate and τ_b, each member's rate (see the file header). */
function fitGroup(key: EntryKey, population: ProfileId, members: readonly Member[], prior: ReadValue, nu: number): GroupFit {
  const k = keysOf(key);
  if (members.length === 0) return { members: new Map() };
  const root = resolvedOf(prior, population, key);
  const tb0 = resolvedOf(prior, population, k.tauBetween);
  // 1. each profile's τs toward its population's (R61); its log-rate's working prior the population's ± its spread
  const events = members.reduce((n, m) => n + m.sessions.reduce((e, s) => e + s.events * s.weight, 0), 0);
  const exposure = members.reduce((n, m) => n + m.sessions.reduce((e, s) => e + s.exposure * s.weight, 0), 0);
  const centre = root.value > 0 ? root.value : (events + 0.5) / exposure;
  const working = { logMean: Math.log(centre), logSd: Math.hypot(tb0.value, root.total) / centre };
  const taus = profileTaus(
    members.map((m) => {
      const state = levelState(m.rounds, working.logMean);
      const thetaPrior = { mean: working.logMean, sd: working.logSd };
      return { id: m.id, logLik: (lr: number, ls: number) => nestedLaplace(m.rounds, Math.exp(lr), Math.exp(ls), nu, { prior: thetaPrior }, state).log };
    }),
    { round: tauPriorOf(resolvedOf(prior, population, k.tauRound)), session: tauPriorOf(resolvedOf(prior, population, k.tauSession)) },
    tauPriorOf(resolvedOf(prior, population, k.tauRoundBetween)),
  );
  const tauOf = (id: ProfileId) => {
    const t = taus.byProfile[id] as { round: { median: number }; session: { median: number } };
    return { round: t.round.median, session: t.session.median };
  };
  const liks = members.map((m) => likelihoodOn(m, tauOf(m.id), nu));
  // 2. the population's rate μ and between spread τ_b on a grid (its root prior on μ, τ_b's on its log)
  const muLo = Math.max(MU_FLOOR, root.value - PRIOR_SDS * root.total);
  const muHi = Math.max(muLo * 10, root.value + PRIOR_SDS * root.total);
  const ms = gridOf(Math.log(muLo), Math.log(muHi), MU_POINTS);
  const tbPrior = tauPriorOf(tb0);
  const tbFixed = tbPrior.logSd <= TB_FIXED_LOG_SD;
  const bs = tbFixed ? Float64Array.of(Math.log(tb0.value)) : gridOf(tbPrior.logMean - PRIOR_SDS * tbPrior.logSd, tbPrior.logMean + PRIOR_SDS * tbPrior.logSd, TB_POINTS);
  const logPost = new Float64Array(ms.length * bs.length);
  const between = new Float64Array(THETA_POINTS);
  const sum = new Float64Array(THETA_POINTS);
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i] as number;
    const mu = Math.exp(m);
    const lpMu = logNormal(mu - root.value, root.total * root.total) + m;
    for (let j = 0; j < bs.length; j++) {
      const b = bs[j] as number;
      let lp = lpMu + (tbFixed ? 0 : -0.5 * ((b - tbPrior.logMean) / tbPrior.logSd) ** 2);
      betweenPrior(mu, Math.exp(b), nu, between);
      for (const lik of liks) {
        for (let g = 0; g < THETA_POINTS; g++) sum[g] = (between[g] as number) + (lik[g] as number);
        lp += logSumExpOf(sum) + Math.log(THETA_STEP);
      }
      logPost[i * bs.length + j] = lp;
    }
  }
  const muMarg = new Float64Array(ms.length);
  const tbMarg = new Float64Array(bs.length);
  for (let i = 0; i < ms.length; i++) muMarg[i] = logSumExpOf(logPost.subarray(i * bs.length, (i + 1) * bs.length));
  for (let j = 0; j < bs.length; j++) {
    const col = new Float64Array(ms.length);
    for (let i = 0; i < ms.length; i++) col[i] = logPost[i * bs.length + j] as number;
    tbMarg[j] = logSumExpOf(col);
  }
  const mu = momentsOf(ms, muMarg, Math.exp);
  const tb = tbFixed ? { mean: tb0.value, sd: tb0.total } : momentsOf(bs, tbMarg, Math.exp);
  // 3. each member's rate given the population (own: the population fixed; its sensitivity a secant at μ's spread)
  const work = new Float64Array(THETA_POINTS);
  const step = Math.max(mu.sd, 1e-9 * mu.mean);
  const fits = new Map<ProfileId, MemberFit>();
  members.forEach((m, n) => {
    if (m.id === population) return;
    const lik = liks[n] as Float64Array;
    const at = memberRate(lik, mu.mean, tb.mean, nu, work);
    const up = memberRate(lik, mu.mean + step, tb.mean, nu, work).mean;
    const down = memberRate(lik, Math.max(MU_FLOOR, mu.mean - step), tb.mean, nu, work).mean;
    const sensitivity = (up - down) / (mu.mean + step - Math.max(MU_FLOOR, mu.mean - step));
    const t = taus.byProfile[m.id] as { round: Parameters<typeof fromPosterior>[0]; session: Parameters<typeof fromPosterior>[0] };
    fits.set(m.id, {
      value: { value: at.mean, own: at.sd, total: Math.hypot(at.sd, sensitivity * mu.sd), sensitivity },
      tau: { round: fromPosterior(t.round), session: fromPosterior(t.session) },
      sessions: m.refs,
    });
  });
  const value: Scalar = { value: mu.mean, total: mu.sd };
  const sessions = [...new Map(members.flatMap((m) => m.refs).map((r) => [`${r.sessionUid}@${r.weekendId}`, r])).values()];
  return {
    population: {
      value,
      tauBetween: { value: tb.mean, total: tb.sd },
      tau: { round: fromPosterior(taus.population.round), session: fromPosterior(taus.population.session) },
      spread: fromPosterior(taus.spread),
      sessions,
    },
    members: fits,
  };
}

/** What a rate estimator needs beyond the family: its id, entry, isolating measurement and one session's counts. */
export type RateSpec = { id: string; key: EntryKey; isolatedBy: string; parents: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>>; measure: (slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx) => SessionCounts };

/** Sums a statistic's counts per profile (weights applied): what one session's observation reports. */
const countsOf = (s: RateStat): Map<ProfileId, Counts> => {
  const out = new Map<ProfileId, Counts>();
  for (const entry of s) {
    for (const [p, c] of Object.entries(entry.byProfile)) {
      const t = out.get(p) ?? { events: 0, exposure: 0 };
      out.set(p, { events: t.events + c.events * entry.weight, exposure: t.exposure + c.exposure * entry.weight });
    }
  }
  return out;
};

/** A count estimator (the rate family with `rateLevel`'s levels; R43): fixed-size counts per session, so incremental (design §8). */
export function rateEstimator(spec: RateSpec): Estimator<RateStat> {
  const k = keysOf(spec.key);
  const entries = [spec.key, k.tauRound, k.tauRoundBetween, k.tauSession, k.tauSessionBetween, k.tauBetween, k.raceLengthBetween];
  return {
    id: spec.id,
    unit: 'incident-rates',
    entries,
    isolatedBy: spec.isolatedBy,
    reads: [],
    kind: 'incremental',
    version: 1,
    parents: spec.parents,
    measure: (slice, ctx) => [spec.measure(slice, ctx)],
    empty: [],
    combine: combineSessions,
    subtract: dropSessions,
    discount: discountSessions,
    estimate: (s, prior, _read, ctx) => {
      const out: ProfileValues = {};
      const nu = ctx.hyper.nu;
      for (const [population, named] of groupsOf(namedOf(s))) {
        const members = named.map((id) => ({ id, ...sessionsOf(s, id) })).filter((m) => m.sessions.length > 0);
        writeGroup(out, spec.key, population, named, fitGroup(spec.key, population, members, prior, nu), prior, ctx.hyper, true);
      }
      return out;
    },
    fromValue: () => [],
    observe: (s) => {
      const values: Record<ValueRef, Observation> = {};
      for (const [p, c] of countsOf(s)) if (c.exposure > 0) values[refOf(p, spec.key)] = { kind: 'counts', events: c.events, exposure: c.exposure, sensitivities: {} };
      return { values, blocks: [] };
    },
    estimateGroup: (s) => {
      const rates: Record<ValueRef, { events: number; exposure: number; weight: number }[]> = {};
      for (const p of namedOf(s)) {
        const { sessions } = sessionsOf(s, p);
        if (sessions.length > 0) rates[refOf(p, spec.key)] = sessions;
      }
      return { values: {}, blocks: [], rates };
    },
  };
}

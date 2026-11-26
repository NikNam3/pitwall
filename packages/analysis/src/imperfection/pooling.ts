// The pooling of `imperfection`'s two kind-1 entries (race model Plan 2 E18; math §3.2, §4.3, §8.2; design §6; R61,
// R62, R65; review B3; supervisor ruling Q6): per profile its sessions' own values on the log (each session's maximum-
// likelihood gamma fit, `gamma.ts`) pooled with their round and session level through `perSessionPooled`, its τs
// through `profileTaus` toward its population's (R61), its value pulled toward its population's by `tShrink`
// (Student-t, R65); the population (a root on its declared default) learns from every profile below it. The same
// shape as `incident-rates`' sizes (E16), on the log.
import type { EntryKey, ProfileId, SessionRef } from '@pitwall/domain';
import type { ReadValue } from '@pitwall/engine/readers';
import { fromPosterior, gridOf, keysOf, logSumExpOf, momentsOf, resolvedOf, tauPriorOf, type GroupFit, type MemberFit } from '../incident-rates/pooling.ts';
import { perSessionPooled } from '../shared/estimation/per-session.ts';
import { profileTaus } from '../shared/estimation/profile-taus.ts';
import { logNormal } from '../shared/estimation/quadrature.ts';
import { tMarginal, tShrink } from '../shared/estimation/student.ts';
import { tauLogLik } from '../shared/estimation/tau.ts';

/** The population's grid: its value over its prior ± 5 sds, its τ_b over its prior's log ± 5 sds. */
const MU_POINTS = 81;
const TB_POINTS = 41;
const PRIOR_SDS = 5;
const TB_FIXED_LOG_SD = 0.05;
/** A τ held where its profile's sessions put it while the sessions are pooled (`perSessionPooled` learns none of its own). */
const HELD_LOG_SD = 1e-3;

/** A value ± its standard error. */
export type Centre = { value: number; se: number };

/** One profile's session: its own value on the log, its age weight, its round (a session no round names: its own), its ref. */
export type PooledSession = { centre: Centre; weight: number; round: string; ref: SessionRef };

export type PooledMember = { id: ProfileId; sessions: PooledSession[] };

/** The log's way back to the entry's unit (delta method). */
const fromLog = (c: Centre): Centre => ({ value: Math.exp(c.value), se: Math.exp(c.value) * c.se });

/** One population's fit of `key` from its members' sessions (on the log). */
export function fitGroup(key: EntryKey, population: ProfileId, members: readonly PooledMember[], prior: ReadValue, nu: number): GroupFit {
  const k = keysOf(key);
  if (members.length === 0) return { members: new Map() };
  const root = resolvedOf(prior, population, key);
  const tb0 = resolvedOf(prior, population, k.tauBetween);
  // 1. each profile's τs (on the log) toward its population's (R61), from its sessions' centres
  const taus = profileTaus(
    members.map((m) => {
      const groups = m.sessions.map((x) => ({ y: x.centre.value, v: (x.centre.se * x.centre.se) / (x.weight || 1) }));
      return { id: m.id, logLik: (lr: number, ls: number) => tauLogLik(groups, Math.hypot(Math.exp(lr), Math.exp(ls)), nu) };
    }),
    { round: tauPriorOf(resolvedOf(prior, population, k.tauRound)), session: tauPriorOf(resolvedOf(prior, population, k.tauSession)) },
    tauPriorOf(resolvedOf(prior, population, k.tauRoundBetween)),
  );
  // 2. each profile's own value ± se from its sessions pooled at its τs (no parent yet), back in the entry's unit
  const owns = members.map((m) => {
    const t = taus.byProfile[m.id] as { round: { median: number }; session: { median: number } };
    const held = (tau: number) => ({ logMean: Math.log(tau), logSd: HELD_LOG_SD });
    const r = perSessionPooled({ estimate: (c: Centre) => c }, m.sessions.map((x) => ({ s: x.centre, weight: x.weight, round: x.round })), { mean: Math.log(root.value), sd: Number.MAX_VALUE }, { session: held(t.session.median), round: held(t.round.median) }, nu);
    return fromLog({ value: r.value, se: r.spread });
  });
  // 3. the population's value μ and between spread τ_b on a grid (its root prior on μ, τ_b's on its log)
  const ms = gridOf(root.value - PRIOR_SDS * root.total, root.value + PRIOR_SDS * root.total, MU_POINTS);
  const tbPrior = tauPriorOf(tb0);
  const tbFixed = tbPrior.logSd <= TB_FIXED_LOG_SD;
  const bs = tbFixed ? Float64Array.of(Math.log(tb0.value)) : gridOf(tbPrior.logMean - PRIOR_SDS * tbPrior.logSd, tbPrior.logMean + PRIOR_SDS * tbPrior.logSd, TB_POINTS);
  const logPost = new Float64Array(ms.length * bs.length);
  for (let i = 0; i < ms.length; i++) {
    const mu = ms[i] as number;
    for (let j = 0; j < bs.length; j++) {
      const b = bs[j] as number;
      let lp = logNormal(mu - root.value, root.total * root.total) + (tbFixed ? 0 : -0.5 * ((b - tbPrior.logMean) / tbPrior.logSd) ** 2);
      for (const o of owns) lp += tMarginal(o.value - mu, o.se, Math.exp(b), nu);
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
  const mu = momentsOf(ms, muMarg);
  const tb = tbFixed ? { mean: tb0.value, sd: tb0.total } : momentsOf(bs, tbMarg, Math.exp);
  // 4. each profile's value pulled toward the population's (R65); own with it fixed, its sensitivity a secant at μ's spread
  const step = Math.max(mu.sd, 1e-9 * Math.abs(mu.mean), 1e-9);
  const fits = new Map<ProfileId, MemberFit>();
  members.forEach((m, n) => {
    if (m.id === population) return;
    const o = owns[n] as Centre;
    const at = tShrink(o, { mean: mu.mean, tauBetween: tb.mean }, nu);
    const sensitivity = (tShrink(o, { mean: mu.mean + step, tauBetween: tb.mean }, nu).value - tShrink(o, { mean: mu.mean - step, tauBetween: tb.mean }, nu).value) / (2 * step);
    const t = taus.byProfile[m.id] as { round: Parameters<typeof fromPosterior>[0]; session: Parameters<typeof fromPosterior>[0] };
    fits.set(m.id, {
      value: { value: at.value, own: at.sd, total: Math.hypot(at.sd, sensitivity * mu.sd), sensitivity },
      tau: { round: fromPosterior(t.round), session: fromPosterior(t.session) },
      sessions: m.sessions.map((x) => x.ref),
    });
  });
  const sessions = [...new Map(members.flatMap((m) => m.sessions.map((x) => x.ref)).map((r) => [`${r.sessionUid}@${r.weekendId}`, r])).values()];
  return {
    population: {
      value: { value: mu.mean, total: mu.sd },
      tauBetween: { value: tb.mean, total: tb.sd },
      tau: { round: fromPosterior(taus.population.round), session: fromPosterior(taus.population.session) },
      spread: fromPosterior(taus.spread),
      sessions,
    },
    members: fits,
  };
}

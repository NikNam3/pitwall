// A driver role's big-mistake size (race model Plan 2 E16; math §2.7, §3.2, §4.3, §8.2; design §6; R60, R61, R65;
// C31, C62a, C86): the raw sizes per session (a quick estimator, design §8); per profile and session a robust centre
// (Huber) whose scale is the session's noise from its sizes (MAD), the statistic's sizes as the shared fallback
// (supervisor ruling Q2), then the sessions pooled with their round and session level (`perSessionPooled`; review B3),
// each profile's τs through `profileTaus` toward its population's (R61), its value pulled toward its population's by
// `tShrink` (Student-t, R65). The population (a root on its declared default) learns from every profile below it.
import type { EntryKey, ParentRef, ProfileId, ProfileKind, SessionRef, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { perSessionPooled } from '../shared/estimation/per-session.ts';
import { profileTaus } from '../shared/estimation/profile-taus.ts';
import { logNormal } from '../shared/estimation/quadrature.ts';
import { robust, type RobustStat } from '../shared/estimation/robust.ts';
import { tMarginal, tShrink } from '../shared/estimation/student.ts';
import { tauLogLik } from '../shared/estimation/tau.ts';
import type { SessionSizes } from './counts.ts';
import { combineSessions, discountSessions, dropSessions, fromPosterior, gridOf, groupsOf, keysOf, logSumExpOf, momentsOf, refOf, resolvedOf, tauPriorOf, writeGroup, type GroupFit, type MemberFit } from './pooling.ts';

/** The statistic: one entry per session, in the order combined. */
export type SizeStat = readonly SessionSizes[];

/** The normal's MAD-to-sd factor. */
const MAD_SD = 1.482602218505602;
/** The population's grid: its value over its prior ± 5 sds, its τ_b over its prior's log ± 5 sds. */
const MU_POINTS = 81;
const TB_POINTS = 41;
const PRIOR_SDS = 5;
const TB_FIXED_LOG_SD = 0.05;
/** A τ held where its profile's sessions put it while the sessions are pooled (`perSessionPooled` learns none of its own). */
const HELD_LOG_SD = 1e-3;

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
};

/** The noise scale of sizes `xs` (MAD × 1.4826); undefined with fewer than two or no spread. */
const madOf = (xs: readonly number[]): number | undefined => {
  if (xs.length < 2) return undefined;
  const m = median(xs);
  const mad = median(xs.map((x) => Math.abs(x - m))) * MAD_SD;
  return mad > 0 ? mad : undefined;
};

/**
 * One loss's noise scale where neither the session nor the statistic gives one (one big mistake in all): the entry's
 * declared spread, the spread of single big-mistake sizes its source measured (see the E16 report's open question).
 */
const declaredSpread = (key: EntryKey): number => {
  const d = entryOf(key);
  if (d === undefined || !('value' in d.declared)) throw new Error(`incident-rates: ${key} has no declared spread`);
  return d.declared.spread;
};

const own = <T>(o: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(o, key) ? o[key] : undefined);

/** Every size in the statistic: the shared noise estimate's data. */
const allSizes = (s: SizeStat): number[] => s.flatMap((e) => Object.values(e.byProfile).flat());

/** One profile's sessions with sizes: each its raw values (weighted), its round (a session no round names: its own), its noise scale. */
type Session = { s: RobustStat; weight: number; round: string; scale: number; n: number; ref: SessionRef };

/** A session's noise scale (ruling Q2): the MAD of its sizes, every profile's; else the shared one. */
const scaleOf = (e: SessionSizes, shared: number): number => madOf(Object.values(e.byProfile).flat()) ?? shared;

const sessionsOf = (s: SizeStat, profile: ProfileId, shared: number): Session[] =>
  s.flatMap((e) => {
    const xs = own(e.byProfile, profile);
    if (xs === undefined || xs.length === 0) return [];
    return [{ s: robust.discount(robust.of(xs), e.weight), weight: e.weight, round: `${e.ref.sessionUid}@${e.ref.weekendId}`, scale: scaleOf(e, shared), n: xs.length, ref: e.ref }];
  });

/** A session's own centre ± se: the Huber centre of its values at its scale, no prior. */
const centreOf = (x: Session): { value: number; se: number } => {
  const r = robust.estimate(x.s, { mean: 0, sd: Number.POSITIVE_INFINITY }, x.scale);
  return { value: r.centre, se: x.scale / Math.sqrt(r.nEff) };
};

const namedOf = (s: SizeStat): Set<ProfileId> => {
  const named = new Set<ProfileId>();
  for (const e of s) for (const p of Object.keys(e.byProfile)) named.add(p);
  return named;
};

type Member = { id: ProfileId; sessions: Session[] };

function fitGroup(key: EntryKey, population: ProfileId, members: readonly Member[], prior: ReadValue, nu: number): GroupFit {
  const k = keysOf(key);
  if (members.length === 0) return { members: new Map() };
  const root = resolvedOf(prior, population, key);
  const tb0 = resolvedOf(prior, population, k.tauBetween);
  // 1. each profile's τs toward its population's (R61), from its sessions' centres
  const centres = members.map((m) => m.sessions.map(centreOf));
  const taus = profileTaus(
    members.map((m, i) => {
      const groups = (centres[i] as { value: number; se: number }[]).map((c, j) => ({ y: c.value, v: (c.se * c.se) / ((m.sessions[j] as Session).weight || 1) }));
      return { id: m.id, logLik: (lr: number, ls: number) => tauLogLik(groups, Math.hypot(Math.exp(lr), Math.exp(ls)), nu) };
    }),
    { round: tauPriorOf(resolvedOf(prior, population, k.tauRound)), session: tauPriorOf(resolvedOf(prior, population, k.tauSession)) },
    tauPriorOf(resolvedOf(prior, population, k.tauRoundBetween)),
  );
  // 2. each profile's own value ± se from its sessions pooled at its τs (no parent yet)
  const owns = members.map((m) => {
    const t = taus.byProfile[m.id] as { round: { median: number }; session: { median: number } };
    const held = (tau: number) => ({ logMean: Math.log(tau), logSd: HELD_LOG_SD });
    const r = perSessionPooled({ estimate: centreOf }, m.sessions.map((x) => ({ s: x, weight: x.weight, round: x.round })), { mean: root.value, sd: Number.MAX_VALUE }, { session: held(t.session.median), round: held(t.round.median) }, nu);
    return { value: r.value, se: r.spread };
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
    const o = owns[n] as { value: number; se: number };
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

/** What the size estimator needs beyond its family. */
export type SizeSpec = { id: string; key: EntryKey; isolatedBy: string; parents: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>>; measure: (slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx) => SessionSizes };

/** The size estimator: raw values per session, so quick (design §8). */
export function sizeEstimator(spec: SizeSpec): Estimator<SizeStat> {
  const k = keysOf(spec.key);
  const entries = [spec.key, k.tauRound, k.tauRoundBetween, k.tauSession, k.tauSessionBetween, k.tauBetween];
  const fallback = declaredSpread(spec.key);
  return {
    id: spec.id,
    unit: 'incident-rates',
    entries,
    isolatedBy: spec.isolatedBy,
    reads: [],
    kind: 'quick',
    version: 1,
    parents: spec.parents,
    measure: (slice, ctx) => [spec.measure(slice, ctx)],
    empty: [],
    combine: combineSessions,
    subtract: dropSessions,
    discount: discountSessions,
    estimate: (s, prior, _read, ctx) => {
      const out: ProfileValues = {};
      const shared = madOf(allSizes(s)) ?? fallback;
      for (const [population, named] of groupsOf(namedOf(s))) {
        const members = named.map((id) => ({ id, sessions: sessionsOf(s, id, shared) })).filter((m) => m.sessions.length > 0);
        writeGroup(out, spec.key, population, named, fitGroup(spec.key, population, members, prior, ctx.hyper.nu), prior, ctx.hyper, false);
      }
      return out;
    },
    fromValue: () => [],
    observe: (s) => {
      // the session's own value of each profile with sizes: their centre at the session's noise scale (C86 observe)
      const scale = madOf(allSizes(s)) ?? fallback;
      const values: Record<ValueRef, Observation> = {};
      for (const p of namedOf(s)) {
        const xs = s.flatMap((e) => own(e.byProfile, p) ?? []);
        if (xs.length === 0) continue;
        const r = robust.estimate(robust.of(xs), { mean: 0, sd: Number.POSITIVE_INFINITY }, scale);
        const se = scale / Math.sqrt(r.nEff);
        values[refOf(p, spec.key)] = { kind: 'normal', value: r.centre, variance: se * se, df: Math.max(0, xs.length - 1), sensitivities: {} };
      }
      return { values, blocks: [] };
    },
  };
}

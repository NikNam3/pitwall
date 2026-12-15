// A driver role's big-mistake size and its log spread (race model Plan 2 E16; math §2.7, §3.2, §4.3, §8.2; design §6;
// R60, R61, R62, R65; C31, C62a, C86; Q2 A, user 2026-11-24). Both keep the raw sizes per session (quick, design §8).
// - The size: per profile and session a robust centre (Huber) of its **log** sizes, its scale the profile's learned
//   log spread `incident-rates.bigMistakeSize.sigmaLog` (read: no per-session MAD, no fallback), converted back to ms
//   (a median, as C6's `bigSize { medianMs, sigmaLog }` describes the distribution; rulings Q1 (a), Q2 (a)).
// - The log spread: per profile and session the sd of its log sizes (two or more), unbiased on the log with its exact
//   spread (½ log of a χ²_k / k), its levels on the log (`levelScale`'s dimensionless scale).
// Then for each the sessions pooled with their round and session level (`perSessionPooled`; review B3), each profile's
// τs through `profileTaus` toward its population's (R61), its value pulled toward its population's by `tShrink`
// (Student-t, R65). The population (a root on its declared default) learns from every profile below it. A profile's
// pooled size stores its sensitivity to its read log spread (C62a, math §8.1; simulator switch IM3).
import type { EntryKey, ParentRef, ProfileId, ProfileKind, SessionRef, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, EstimatorId, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { perSessionPooled } from '../shared/estimation/per-session.ts';
import { profileTaus } from '../shared/estimation/profile-taus.ts';
import { logNormal } from '../shared/estimation/quadrature.ts';
import { robust } from '../shared/estimation/robust.ts';
import { declarationOf, scaleOf, secantOf } from '../shared/refine/secant.ts';
import { tMarginal, tShrink } from '../shared/estimation/student.ts';
import { tauLogLik } from '../shared/estimation/tau.ts';
import type { SessionSizes } from './counts.ts';
import { combineSessions, discountSessions, dropSessions, gridOf, groupsOf, keysOf, logSumExpOf, momentsOf, refOf, resolvedOf, tauPriorOf, writeGroup, type GroupFit, type MemberFit } from './pooling.ts';

/** The statistic: one entry per session, in the order combined. */
export type SizeStat = readonly SessionSizes[];

/** The population's grid: its value over its prior ± 5 sds, its τ_b over its prior's log ± 5 sds. */
const MU_POINTS = 81;
const TB_POINTS = 41;
const PRIOR_SDS = 5;
const TB_FIXED_LOG_SD = 0.05;
/** A τ held where its profile's sessions put it while the sessions are pooled (`perSessionPooled` learns none of its own). */
const HELD_LOG_SD = 1e-3;

const own = <T>(o: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(o, key) ? o[key] : undefined);

/** A value ± its standard error. */
type Centre = { value: number; se: number };

/** One profile's session: its own centre on the entry's level scale, its age weight, its round (`SessionSlice.round`, C62), its ref. */
type Session = { centre: Centre; weight: number; round: string; ref: SessionRef };

/** How an entry's sessions are pooled: its level scale (the τs' scale) and the way back to the entry's unit. */
type LevelScale = { toLevel: (x: number) => number; fromLevel: (c: Centre) => Centre };

const IN_UNIT: LevelScale = { toLevel: (x) => x, fromLevel: (c) => c };
const ON_LOG: LevelScale = { toLevel: Math.log, fromLevel: (c) => ({ value: Math.exp(c.value), se: Math.exp(c.value) * c.se }) };

const namedOf = (s: SizeStat): Set<ProfileId> => {
  const named = new Set<ProfileId>();
  for (const e of s) for (const p of Object.keys(e.byProfile)) named.add(p);
  return named;
};

/** Every size of `profile` in the statistic's sessions, per session. */
const sizesOf = (s: SizeStat, profile: ProfileId): { xs: readonly number[]; e: SessionSizes }[] =>
  s.flatMap((e) => {
    const xs = own(e.byProfile, profile);
    return xs === undefined || xs.length === 0 ? [] : [{ xs, e }];
  });

/**
 * A value a member's session centres rest on (the size's learned log spread): its ref and key, its number, own and total
 * spread, and the member's sessions with it shifted by `by` (every session of the member alike).
 */
type MemberRead = { ref: ValueRef; key: EntryKey; x: number; own: number; total: number; sessionsAt: (by: number) => Session[] };

type Member = { id: ProfileId; sessions: Session[]; reads: readonly MemberRead[] };

function fitGroup(key: EntryKey, population: ProfileId, members: readonly Member[], prior: ReadValue, nu: number, scale: LevelScale): GroupFit {
  const k = keysOf(key);
  if (members.length === 0) return { members: new Map() };
  const root = resolvedOf(prior, population, key);
  const tb0 = resolvedOf(prior, population, k.tauBetween);
  // 1. each profile's τs (on the level scale) toward its population's (R61), from its sessions' centres
  const taus = profileTaus(
    members.map((m) => {
      const groups = m.sessions.map((x) => ({ y: x.centre.value, v: (x.centre.se * x.centre.se) / (x.weight || 1) }));
      return { id: m.id, logLik: (lr: number, ls: number) => tauLogLik(groups, Math.hypot(Math.exp(lr), Math.exp(ls)), nu) };
    }),
    { round: tauPriorOf(resolvedOf(prior, population, k.tauRound)), session: tauPriorOf(resolvedOf(prior, population, k.tauSession)) },
    tauPriorOf(resolvedOf(prior, population, k.tauRoundBetween)),
  );
  // 2. each profile's own value ± se from its sessions pooled at its τs (no parent yet), back in the entry's unit
  const held = (tau: number) => ({ logMean: Math.log(tau), logSd: HELD_LOG_SD });
  const ownOf = (id: ProfileId, sessions: readonly Session[]): Centre => {
    const t = taus.byProfile[id] as { round: { median: number }; session: { median: number } };
    const r = perSessionPooled({ estimate: (c: Centre) => c }, sessions.map((x) => ({ s: x.centre, weight: x.weight, round: x.round })), { mean: scale.toLevel(root.value), sd: Number.MAX_VALUE }, { session: held(t.session.median), round: held(t.round.median) }, nu);
    return scale.fromLevel({ value: r.value, se: r.spread });
  };
  const owns = members.map((m) => ownOf(m.id, m.sessions));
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
  // 4. each profile's value pulled toward the population's (R65); own with it fixed, its sensitivity the §8.1 secant
  //    over μ's own spread within the entry's range; its sensitivity to each value its sessions read (C62a), the §8.1
  //    secant of the whole pooled value over that read's own spread within its range, the read moved in every session
  //    of the profile, the population and the profile's τs held at their fit (as pit-loss' pooled tracks)
  const fits = new Map<ProfileId, MemberFit>();
  members.forEach((m, n) => {
    if (m.id === population) return;
    const o = owns[n] as Centre;
    const pulled = (c: Centre) => tShrink(c, { mean: mu.mean, tauBetween: tb.mean }, nu);
    const at = pulled(o);
    const resultScale = scaleOf(declarationOf(key), at.value);
    const sensitivity = secantOf((by) => tShrink(o, { mean: mu.mean + by, tauBetween: tb.mean }, nu).value, mu.mean, mu.sd, key, at.value, resultScale);
    const reads: Record<ValueRef, number> = {};
    let readVar = 0;
    for (const r of m.reads) {
      const s = secantOf((by) => pulled(ownOf(m.id, r.sessionsAt(by))).value, r.x, r.own, r.key, at.value, resultScale);
      reads[r.ref] = s;
      readVar += (s * r.total) ** 2;
    }
    fits.set(m.id, {
      value: { value: at.value, own: at.sd, total: Math.sqrt(at.sd * at.sd + (sensitivity * mu.sd) ** 2 + readVar), sensitivity, reads },
      tau: taus.byProfile[m.id] as MemberFit['tau'],
      sessions: m.sessions.map((x) => x.ref),
    });
  });
  const sessions = [...new Map(members.flatMap((m) => m.sessions.map((x) => x.ref)).map((r) => [`${r.sessionUid}@${r.weekendId}`, r])).values()];
  return {
    population: {
      value: { value: mu.mean, total: mu.sd },
      tauBetween: { value: tb.mean, total: tb.sd },
      tau: taus.population,
      spread: taus.spread,
      sessions,
    },
    members: fits,
  };
}

/** What a size-family estimator needs beyond its family; its version (default 1, D16). */
export type SizeSpec = { id: string; key: EntryKey; isolatedBy: string; parents: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>>; measure: (slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx) => SessionSizes; version?: number };

/** One session's own value of one profile, on the entry's level scale; undefined where the session tells nothing of it. */
type SessionCentre = (xs: readonly number[], profile: ProfileId, read: ReadValue) => Centre | undefined;

/** A value a profile's session centres read: its holder and key, and one session's centre with it shifted by `by`. */
type CentreRead = { profile: ProfileId; key: EntryKey; centreAt: (xs: readonly number[], by: number) => Centre | undefined };

/** The values a profile's session centres read (none: the centres read nothing). */
type CentreReads = (profile: ProfileId, read: ReadValue) => readonly CentreRead[];

/** The family both estimators share: raw sizes per session, pooled per profile (see the file header). */
function sizeFamily(
  spec: SizeSpec,
  reads: readonly EstimatorId[],
  scale: LevelScale,
  centreOf: SessionCentre,
  observeOf: (xs: readonly number[], profile: ProfileId, read: ReadValue) => Observation | undefined,
  centreReads: CentreReads = () => [],
): Estimator<SizeStat> {
  const k = keysOf(spec.key);
  return {
    id: spec.id,
    unit: 'incident-rates',
    entries: [spec.key, k.tauRound, k.tauRoundBetween, k.tauSession, k.tauSessionBetween, k.tauBetween],
    isolatedBy: spec.isolatedBy,
    reads,
    kind: 'quick',
    version: spec.version ?? 1,
    parents: spec.parents,
    measure: (slice, ctx) => [spec.measure(slice, ctx)],
    empty: [],
    combine: combineSessions,
    subtract: dropSessions,
    discount: discountSessions,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      for (const [population, named] of groupsOf(namedOf(s))) {
        const sessionsOf = (id: ProfileId, centre: (xs: readonly number[]) => Centre | undefined): Session[] =>
          sizesOf(s, id).flatMap(({ xs, e }): Session[] => {
            const c = centre(xs);
            return c === undefined ? [] : [{ centre: c, weight: e.weight, round: e.round, ref: e.ref }];
          });
        // a profile without data rests on no read (C86: its value is its parent's): only members with sessions read theirs
        const members = named
          .map((id) => ({ id, sessions: sessionsOf(id, (xs) => centreOf(xs, id, read)) }))
          .filter((m) => m.sessions.length > 0)
          .map(
            ({ id, sessions }): Member => ({
              id,
              sessions,
              reads: centreReads(id, read).map((r): MemberRead => {
                const v = read(r.profile, r.key);
                if (v === undefined || !v.value.known) throw new Error(`incident-rates: no learned ${r.key} for ${r.profile}`);
                return { ref: refOf(r.profile, r.key), key: r.key, x: v.value.value, own: v.own, total: v.total, sessionsAt: (by) => sessionsOf(id, (xs) => r.centreAt(xs, by)) };
              }),
            }),
          );
        writeGroup(out, spec.key, population, named, fitGroup(spec.key, population, members, prior, ctx.hyper.nu, scale), prior, ctx.hyper, false);
      }
      return out;
    },
    fromValue: () => [],
    observe: (s, read) => {
      // the session's own value of each profile with sizes (C86 observe), in the entry's unit
      const values: Record<ValueRef, Observation> = {};
      for (const p of namedOf(s)) {
        const xs = s.flatMap((e) => own(e.byProfile, p) ?? []);
        const o = xs.length === 0 ? undefined : observeOf(xs, p, read);
        if (o !== undefined) values[refOf(p, spec.key)] = o;
      }
      return { values, blocks: [] };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The size: a Huber centre of the log sizes at the profile's learned log spread, back in ms

/** The profile's learned log spread of sizes (Q2 A), in learning: read, never a fallback; a missing one is a bug there (the chain order learns it first, C3). */
const sigmaOf = (read: ReadValue, profile: ProfileId, sigmaKey: EntryKey): number => {
  const v = read(profile, sigmaKey);
  if (v === undefined || !v.value.known || !(v.value.value > 0)) throw new Error(`incident-rates: no learned ${sigmaKey} for ${profile}`);
  return v.value.value;
};

/**
 * The profile's log spread in a run (`observe`): a run snapshot holds `unknown('notApplicable')` for a declared default no
 * source holds, and a key missing from it reads its declared default (C3, C62a, C62b); either gives none, so no
 * observation of that profile (never a fallback). A known value is `sigmaOf`'s.
 */
const runSigmaOf = (read: ReadValue, profile: ProfileId, sigmaKey: EntryKey): number | undefined => {
  const v = read(profile, sigmaKey);
  return v === undefined || !v.value.known ? undefined : sigmaOf(read, profile, sigmaKey);
};

/** The Huber centre of log sizes `logs` at log scale `sigma`, and its effective count. */
const logCentre = (logs: readonly number[], sigma: number): { centre: number; nEff: number } => {
  const r = robust.estimate(robust.of(logs), { mean: 0, sd: Number.POSITIVE_INFINITY }, sigma);
  return { centre: r.centre, nEff: r.nEff };
};

/** The size of one session's sizes in ms (the median exp(centre)) ± its se (delta: exp(centre) · σ / √nEff). */
const sizeCentre = (xs: readonly number[], sigma: number): Centre => {
  const r = logCentre(xs.map(Math.log), sigma);
  const value = Math.exp(r.centre);
  return { value, se: (value * sigma) / Math.sqrt(r.nEff) };
};

/** The size estimator, its noise scale the read log spread (`sigma`: the spread estimator's id and key). */
export function sizeEstimator(spec: SizeSpec, sigma: { id: EstimatorId; key: EntryKey }): Estimator<SizeStat> {
  return sizeFamily(
    spec,
    [sigma.id],
    IN_UNIT,
    (xs, p, read) => sizeCentre(xs, sigmaOf(read, p, sigma.key)),
    (xs, p, read) => {
      const s = runSigmaOf(read, p, sigma.key);
      if (s === undefined) return undefined;
      const c = sizeCentre(xs, s);
      // its sensitivity to the read log spread: the §8.1 secant of the size over that value's own spread, within its range
      const own = (read(p, sigma.key) as NonNullable<ReturnType<ReadValue>>).own;
      const dSigma = secantOf((by) => sizeCentre(xs, s + by).value, s, own, sigma.key, c.value, scaleOf(declarationOf(spec.key), c.value));
      return { kind: 'normal', value: c.value, variance: c.se * c.se, df: Math.max(0, xs.length - 1), sensitivities: { [refOf(p, sigma.key)]: dSigma } };
    },
    // the pooled size rests on the profile's read log spread (C62a): its sessions' centres at it shifted
    (p, read) => [{ profile: p, key: sigma.key, centreAt: (xs, by) => sizeCentre(xs, sigmaOf(read, p, sigma.key) + by) }],
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// The log spread: the sd of a session's log sizes, unbiased on the log

/** ψ(x), x > 0 (recurrence to x ≥ 6, then the asymptotic series). */
const digamma = (x: number): number => {
  let r = 0;
  let y = x;
  for (; y < 6; y += 1) r -= 1 / y;
  const f = 1 / (y * y);
  return r + Math.log(y) - 0.5 / y - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
};

/** ψ′(x), x > 0 (recurrence to x ≥ 6, then the asymptotic series). */
const trigamma = (x: number): number => {
  let r = 0;
  let y = x;
  for (; y < 6; y += 1) r += 1 / (y * y);
  const f = 1 / (y * y);
  return r + 1 / y + f / 2 + (f / y) * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f / 30)));
};

/**
 * One session's log spread on the log (two or more sizes; else none): with k = n − 1 and s the sd of the log sizes,
 * log s = log σ + ½ log(χ²_k / k), so its own value is log s − ½ (ψ(k/2) + log(2/k)), its se ½ √ψ′(k/2).
 */
const spreadCentre = (xs: readonly number[]): Centre | undefined => {
  const n = xs.length;
  if (n < 2) return undefined;
  const logs = xs.map(Math.log);
  const mean = logs.reduce((a, b) => a + b, 0) / n;
  const ss = logs.reduce((a, b) => a + (b - mean) ** 2, 0);
  if (!(ss > 0)) return undefined;
  const k = n - 1;
  return { value: 0.5 * Math.log(ss / k) - 0.5 * (digamma(k / 2) + Math.log(2 / k)), se: 0.5 * Math.sqrt(trigamma(k / 2)) };
};

/** The log-spread estimator: reads nothing, its levels on the log. */
export function sizeSpreadEstimator(spec: SizeSpec): Estimator<SizeStat> {
  return sizeFamily(spec, [], ON_LOG, spreadCentre, (xs) => {
    const c = spreadCentre(xs);
    if (c === undefined) return undefined;
    const v = ON_LOG.fromLevel(c);
    return { kind: 'normal', value: v.value, variance: v.se * v.se, df: Math.max(0, xs.length - 2), sensitivities: {} };
  });
}

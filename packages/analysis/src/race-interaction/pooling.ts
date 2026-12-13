// The profiles of `race-interaction`'s estimators pooled (race model Plan 2 E17; math §3.2, §4.2, §4.3, §8.1; design §6;
// R61, R63, R65; entry-keys §3; C62a, C86): a kind-1 entry's per-session values (the logistic family's one-session fit,
// `curve.ts`) pooled per profile with its round and session level (`perSessionPooled`; review B3), each profile's τs
// through `profileTaus` toward its population's (R61), its value pulled toward its parent by `tShrink` (Student-t,
// R65). The parent is its population's value (a track's the track population's, a person's driver defaults'), learned
// with its between spread on a grid from the profiles below it, or a zero point (an AI driver's racecraft:
// ai-racecraft-0, math §2.8: the AI field's racecraft is 0), whose group learns only its between spread. The
// populations are roots on their declared defaults (resolved through `prior`). A profile with no data of its own is its
// parent ± spread, flagged (R63).
import { known, type EntryKey, type LearnHyper, type ProfileId, type ProfileValue, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { ProfileValues, ReadValue } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { noDataTauValue, perSessionPooled, profileTaus, storedTau, tauValue, tShrink, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { logNormal } from '../shared/estimation/quadrature.ts';
import { tMarginal } from '../shared/estimation/student.ts';
import { tauLogLik } from '../shared/estimation/tau.ts';
import { secantOf } from '../shared/refine/secant.ts';

/** A value and its total spread. */
export type Scalar = { value: number; total: number };

/** A value ± its standard error. */
export type Centre = { value: number; se: number };

/** One profile's session: its own value (the one-session fit), its age weight, its round, its ref. */
export type PooledSession = { centre: Centre; weight: number; round: string; ref: SessionRef };

/**
 * A value a profile's session values read (C62a): its ref and key, its number, own and total spread, and the profile's
 * sessions with it shifted by `by` (every session that reads it alike).
 */
export type MemberRead = { ref: ValueRef; key: EntryKey; x: number; own: number; total: number; sessionsAt: (by: number) => readonly PooledSession[] };

/** One profile with its sessions (data or none) and the values they read (absent: none). */
export type Member = { id: ProfileId; sessions: readonly PooledSession[]; reads?: readonly MemberRead[] };

/** What a group's profiles shrink toward: the population's learned value, or a zero point's value (C62a). */
export type GroupParent = { kind: 'population' } | { kind: 'zeroPoint'; value: number };

/** The generated spreads of a kind-1 entry `key` (R61). */
export const keysOf = (key: EntryKey) => ({
  tauRound: `${key}.tauRound`,
  tauSession: `${key}.tauSession`,
  tauRoundBetween: `${key}.tauRound.tauBetween`,
  tauSessionBetween: `${key}.tauSession.tauBetween`,
  tauBetween: `${key}.tauBetween`,
});

export const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** `key` in `profile` as `prior` resolves it (a root's current value), else its declared default (C62a). */
export function resolvedOf(prior: ReadValue, profile: ProfileId, key: EntryKey): Scalar {
  const v = prior(profile, key);
  if (v !== undefined && v.value.known) return { value: v.value.value, total: v.total };
  const d = entryOf(key);
  if (d !== undefined && 'value' in d.declared && d.declared.value.known) return { value: d.declared.value.value, total: d.declared.spread };
  throw new Error(`race-interaction: no value of ${key} for ${profile}`);
}

/** The narrowest log sd of a τ's weak log-normal prior (numerical: a spread held exactly is held by a prior this narrow). */
const LOG_SD_FLOOR = 0.01;

/** A spread's weak log-normal prior from its value ± total (math §4.3): log τ ~ N(ln value, (total / value)²). */
const tauPriorOf = (s: Scalar): TauPrior => ({ logMean: Math.log(s.value), logSd: Math.max(s.total / s.value, LOG_SD_FLOOR) });

/** One learned value (math §9.2): `own` given the parent, `total` with it; `sessions` its provenance (C62a). */
function learnedValue(v: { value: number; own: number; total: number; sensitivities?: Record<ValueRef, number> }, hyper: LearnHyper, sessions: readonly SessionRef[], noData = false): ProfileValue {
  return {
    value: known(v.value, 0),
    total: v.total,
    own: v.own,
    df: sessions.length,
    spreadKind: 'parameter',
    sensitivities: v.sensitivities ?? {},
    source: {
      kind: 'learned',
      sessions: sessions.map((ref) => ({ ref, stats: '' })),
      used: {},
      hyper,
      against: '',
      gameVersion: null,
      estimatorVersion: 1,
      learnedAt: '',
      ...(noData && { noData: true as const }),
    },
    stale: false,
  };
}

/** log Σ exp(xs). */
function logSumExpOf(xs: ArrayLike<number>): number {
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < xs.length; i++) if ((xs[i] as number) > max) max = xs[i] as number;
  if (!Number.isFinite(max)) return max;
  let sum = 0;
  for (let i = 0; i < xs.length; i++) sum += Math.exp((xs[i] as number) - max);
  return max + Math.log(sum);
}

/** An even grid of `n` points over [lo, hi]. */
const gridOf = (lo: number, hi: number, n: number): Float64Array => {
  const g = new Float64Array(n);
  const step = n > 1 ? (hi - lo) / (n - 1) : 0;
  for (let i = 0; i < n; i++) g[i] = lo + i * step;
  return g;
};

/** The mean and sd of `f(x_i)` under the unnormalised log weights `logW`. */
function momentsOf(xs: ArrayLike<number>, logW: ArrayLike<number>, f: (x: number) => number = (x) => x): { mean: number; sd: number } {
  const lse = logSumExpOf(logW);
  let m1 = 0;
  let m2 = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = Math.exp((logW[i] as number) - lse);
    const y = f(xs[i] as number);
    m1 += w * y;
    m2 += w * y * y;
  }
  return { mean: m1, sd: Math.sqrt(Math.max(0, m2 - m1 * m1)) };
}

/** The population's grid: its value over its prior ± 5 sds, its τ_b over its prior's log ± 5 sds. */
const MU_POINTS = 81;
const TB_POINTS = 41;
const PRIOR_SDS = 5;
/** A between spread whose prior is this narrow on the log is held at its value. */
const TB_FIXED_LOG_SD = 0.05;
/** A τ held where its profile's sessions put it while the sessions are pooled (`perSessionPooled` learns none of its own). */
const HELD_LOG_SD = 1e-3;

/**
 * A profile's fit: its value with its sensitivity to the population's value (0 under a zero point) and to each value its
 * sessions read (`reads`), its τs, its sessions.
 */
type MemberFit = {
  value: { value: number; own: number; total: number; sensitivity: number; reads: Readonly<Record<ValueRef, number>> };
  tau: { round: TauPosterior; session: TauPosterior };
  sessions: readonly SessionRef[];
};

/** A group's fit: the population's learned values (absent: no data, the roots stand) and each member's with data. */
type GroupFit = {
  population?: { value?: Scalar; tauBetween: Scalar; tau: { round: TauPosterior; session: TauPosterior }; spread: TauPosterior; sessions: readonly SessionRef[] };
  members: ReadonlyMap<ProfileId, MemberFit>;
};

/** One group's fit (see the file header); `members` those with sessions. */
function fitGroup(key: EntryKey, population: ProfileId, members: readonly Member[], prior: ReadValue, nu: number, parent: GroupParent): GroupFit {
  const k = keysOf(key);
  if (members.length === 0) return { members: new Map() };
  const root = resolvedOf(prior, population, key);
  const tb0 = resolvedOf(prior, population, k.tauBetween);
  // 1. each profile's τs toward its population's (R61), from its sessions' values
  const taus = profileTaus(
    members.map((m) => {
      const groups = m.sessions.map((x) => ({ y: x.centre.value, v: (x.centre.se * x.centre.se) / (x.weight || 1) }));
      return { id: m.id, logLik: (lr: number, ls: number) => tauLogLik(groups, Math.hypot(Math.exp(lr), Math.exp(ls)), nu) };
    }),
    { round: tauPriorOf(resolvedOf(prior, population, k.tauRound)), session: tauPriorOf(resolvedOf(prior, population, k.tauSession)) },
    tauPriorOf(resolvedOf(prior, population, k.tauRoundBetween)),
  );
  // 2. each profile's own value ± se from its sessions pooled at its τs (no parent yet)
  const held = (tau: number) => ({ logMean: Math.log(tau), logSd: HELD_LOG_SD });
  const ownOf = (id: ProfileId, sessions: readonly PooledSession[]): Centre => {
    const t = taus.byProfile[id] as { round: { median: number }; session: { median: number } };
    const r = perSessionPooled({ estimate: (c: Centre) => c }, sessions.map((x) => ({ s: x.centre, weight: x.weight, round: x.round })), { mean: root.value, sd: Number.MAX_VALUE }, { session: held(t.session.median), round: held(t.round.median) }, nu);
    return { value: r.value, se: r.spread };
  };
  const owns = members.map((m): Centre => ownOf(m.id, m.sessions));
  // 3. the parent's value μ and the between spread τ_b on a grid: μ under its root prior (a zero point: fixed), τ_b under its prior on its log
  const fixedMu = parent.kind === 'zeroPoint';
  const ms = fixedMu ? Float64Array.of(parent.value) : gridOf(root.value - PRIOR_SDS * root.total, root.value + PRIOR_SDS * root.total, MU_POINTS);
  const tbPrior = tauPriorOf(tb0);
  const tbFixed = tbPrior.logSd <= TB_FIXED_LOG_SD;
  const bs = tbFixed ? Float64Array.of(Math.log(tb0.value)) : gridOf(tbPrior.logMean - PRIOR_SDS * tbPrior.logSd, tbPrior.logMean + PRIOR_SDS * tbPrior.logSd, TB_POINTS);
  const logPost = new Float64Array(ms.length * bs.length);
  for (let i = 0; i < ms.length; i++) {
    const mu = ms[i] as number;
    for (let j = 0; j < bs.length; j++) {
      const b = bs[j] as number;
      let lp = (fixedMu ? 0 : logNormal(mu - root.value, root.total * root.total)) + (tbFixed ? 0 : -0.5 * ((b - tbPrior.logMean) / tbPrior.logSd) ** 2);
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
  const mu = fixedMu ? { mean: parent.value, sd: 0 } : momentsOf(ms, muMarg);
  const tb = tbFixed ? { mean: tb0.value, sd: tb0.total } : momentsOf(bs, tbMarg, Math.exp);
  // 4. each profile's value pulled toward the parent (R65); its sensitivity to the population's value the §8.1 secant
  //    over μ's own spread within the entry's range (none under a zero point); its sensitivity to each value its sessions
  //    read (C62a), the §8.1 secant of the whole pooled value over that read's own spread within its range, the read
  //    moved in every session that reads it, the parent and the profile's τs held at their fit (as pit-loss' pooled tracks)
  const fits = new Map<ProfileId, MemberFit>();
  members.forEach((m, n) => {
    if (m.id === population) return;
    const o = owns[n] as Centre;
    const pulled = (c: Centre) => tShrink(c, { mean: mu.mean, tauBetween: tb.mean }, nu);
    const at = pulled(o);
    const sensitivity = fixedMu ? 0 : secantOf((by) => tShrink(o, { mean: mu.mean + by, tauBetween: tb.mean }, nu).value, mu.mean, mu.sd, key, at.value);
    const reads: Record<ValueRef, number> = {};
    let readVar = 0;
    for (const r of m.reads ?? []) {
      const s = secantOf((by) => pulled(ownOf(m.id, r.sessionsAt(by))).value, r.x, r.own, r.key, at.value);
      reads[r.ref] = s;
      readVar += (s * r.total) ** 2;
    }
    const t = taus.byProfile[m.id] as { round: TauPosterior; session: TauPosterior };
    fits.set(m.id, {
      value: { value: at.value, own: at.sd, total: Math.sqrt(at.sd * at.sd + (sensitivity * mu.sd) ** 2 + readVar), sensitivity, reads },
      tau: t,
      sessions: m.sessions.map((x) => x.ref),
    });
  });
  const sessions = [...new Map(members.flatMap((m) => m.sessions.map((x) => x.ref)).map((r) => [`${r.sessionUid}@${r.weekendId}`, r])).values()];
  return {
    population: {
      ...(!fixedMu && { value: { value: mu.mean, total: mu.sd } }),
      tauBetween: { value: tb.mean, total: tb.sd },
      tau: taus.population,
      spread: taus.spread,
      sessions,
    },
    members: fits,
  };
}

/**
 * Writes a group's values into `out`: the population's (learned, or its roots resolved through `prior` and flagged no
 * data, R63; under a zero point its value stays its root: the zero point stands for it), each member's with data, and
 * each named member without data as its parent ± spread (math §4.3, C86): the population's value ± √(τ_b² + its
 * total²), own τ_b, sensitivity 1 to it; a zero point's value ± τ_b; its τs the population's ± √(spread² + their total²).
 */
function writeGroup(out: ProfileValues, key: EntryKey, population: ProfileId, named: readonly ProfileId[], fit: GroupFit, prior: ReadValue, hyper: LearnHyper, parent: GroupParent): void {
  const k = keysOf(key);
  const p = fit.population;
  const noData = p === undefined;
  const root = (k2: EntryKey): Scalar => resolvedOf(prior, population, k2);
  const value = p?.value ?? root(key);
  const tauBetween = p?.tauBetween ?? root(k.tauBetween);
  // the τs as posteriors: the learned ones, else the roots as the log-normals they are stored as (`storedTau`)
  const tau = p?.tau ?? { round: storedTau(root(k.tauRound)), session: storedTau(root(k.tauSession)) };
  const spread = p?.spread ?? storedTau(root(k.tauRoundBetween));
  const sessionSpread = p?.spread ?? storedTau(root(k.tauSessionBetween));
  const sessions = p?.sessions ?? [];
  const scalar = (s: Scalar, flagged = noData): ProfileValue => learnedValue({ value: s.value, own: s.total, total: s.total }, hyper, flagged ? [] : sessions, flagged);
  const ctx = { hyper };
  const tauOf = (t: TauPosterior): ProfileValue => tauValue(t, ctx, noData ? { noData: true } : { sessions, df: sessions.length });
  out[population] = {
    ...out[population],
    [key]: scalar(value, noData || p?.value === undefined),
    [k.tauBetween]: scalar(tauBetween),
    [k.tauRound]: tauOf(tau.round),
    [k.tauSession]: tauOf(tau.session),
    [k.tauRoundBetween]: tauOf(spread),
    [k.tauSessionBetween]: tauOf(sessionSpread),
  };
  for (const member of named) {
    if (member === population) continue;
    const m = fit.members.get(member);
    if (m !== undefined) {
      const sensitivities = parent.kind === 'population' ? { ...m.value.reads, [refOf(population, key)]: m.value.sensitivity } : { ...m.value.reads };
      out[member] = {
        ...out[member],
        [key]: learnedValue({ value: m.value.value, own: m.value.own, total: m.value.total, sensitivities }, hyper, m.sessions),
        [k.tauRound]: tauValue(m.tau.round, ctx, { sessions: m.sessions, df: m.sessions.length }),
        [k.tauSession]: tauValue(m.tau.session, ctx, { sessions: m.sessions, df: m.sessions.length }),
      };
      continue;
    }
    // no data of its own (R63): its parent ± spread
    const parentOf = (pv: Scalar, between: number, parentKey: EntryKey): ProfileValue =>
      learnedValue({ value: pv.value, own: between, total: Math.hypot(between, pv.total), sensitivities: { [refOf(population, parentKey)]: 1 } }, hyper, [], true);
    out[member] = {
      ...out[member],
      [key]: parent.kind === 'population' ? parentOf(value, tauBetween.value, key) : learnedValue({ value: parent.value, own: tauBetween.value, total: tauBetween.value }, hyper, [], true),
      // its τs the population's widened by the spread of log τ between profiles (R61, C86)
      [k.tauRound]: noDataTauValue(tau.round, spread, ctx, refOf(population, k.tauRound)),
      [k.tauSession]: noDataTauValue(tau.session, sessionSpread, ctx, refOf(population, k.tauSession)),
    };
  }
}

/** One group pooled and written: `named` every profile of the group the statistic names, `members` those of them with sessions. */
export function poolGroup(
  out: ProfileValues,
  o: { key: EntryKey; population: ProfileId; named: readonly ProfileId[]; members: readonly Member[]; prior: ReadValue; hyper: LearnHyper; parent: GroupParent },
): void {
  const withData = o.members.filter((m) => m.sessions.length > 0);
  writeGroup(out, o.key, o.population, o.named, fitGroup(o.key, o.population, withData, o.prior, o.hyper.nu, o.parent), o.prior, o.hyper, o.parent);
}

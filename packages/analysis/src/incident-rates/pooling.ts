// The driver populations of `incident-rates`' estimators (race model Plan 2 E16; math §4.2, §4.3; design §6; R60, R61,
// R63, R65; entry-keys §3; C62a, C86): an AI driver's values pull toward the AI driver population's, a person's toward
// driver defaults', each with the population's between spread `<key>.tauBetween`; each profile's round and session τ
// toward its population's, the spread of log τ between profiles `<key>.tauRound.tauBetween`; the populations are roots
// on their declared defaults (resolved through `prior`) and learn from the sessions of the profiles below them (C62a).
// AI drivers and persons alike (R60): the two groups differ only in their population, so they are solved apart and
// a person's data never moves an AI value (the cut). A profile with no data of its own is its parent ± spread,
// flagged (R63).
import { known, profileKindOf, type EntryKey, type LearnHyper, type ProfileId, type ProfileValue, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { ProfileValues, ReadValue } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { noDataTauValue, storedTau, tauValue, type TauPosterior } from '../shared/estimation/index.ts';
import type { TauPrior } from '../shared/estimation/types.ts';

export const AI_POPULATION: ProfileId = 'driver:ai-population';
export const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

/** The population a driver profile pulls toward (entry-keys §3): AI drivers and the AI population the AI population, persons and driver defaults driver defaults. */
export const populationOf = (profile: ProfileId): ProfileId => {
  const kind = profileKindOf(profile);
  return kind === 'aiDriver' || kind === 'aiPopulation' ? AI_POPULATION : DRIVER_DEFAULTS;
};

/** A value and its total spread. */
export type Scalar = { value: number; total: number };

/** The generated spreads of a kind-1 entry `key` (R61, R68). */
export const keysOf = (key: EntryKey) => ({
  tauRound: `${key}.tauRound`,
  tauSession: `${key}.tauSession`,
  tauRoundBetween: `${key}.tauRound.tauBetween`,
  tauSessionBetween: `${key}.tauSession.tauBetween`,
  tauBetween: `${key}.tauBetween`,
  raceLengthBetween: `${key}.raceLengthBetween`,
});

export const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** `key` in `profile` as `prior` resolves it (a root's current value), else its declared default (C62a). */
export function resolvedOf(prior: ReadValue, profile: ProfileId, key: EntryKey): Scalar {
  const v = prior(profile, key);
  if (v !== undefined && v.value.known) return { value: v.value.value, total: v.total };
  const d = entryOf(key);
  if (d !== undefined && 'value' in d.declared && d.declared.value.known) return { value: d.declared.value.value, total: d.declared.spread };
  throw new Error(`incident-rates: no value of ${key} for ${profile}`);
}

/**
 * The narrowest log sd a τ's weak log-normal prior takes (numerical: a spread `prior` holds exactly, total 0, is
 * held there by a prior this narrow rather than by a degenerate one).
 */
const LOG_SD_FLOOR = 0.01;

/** A spread's weak log-normal prior from its value ± total (math §4.3): log τ ~ N(ln value, (total / value)²). */
export const tauPriorOf = (s: Scalar): TauPrior => ({ logMean: Math.log(s.value), logSd: Math.max(s.total / s.value, LOG_SD_FLOOR) });

/** One learned value (math §9.2): `own` given the parent, `total` with it; `sessions` its provenance (C62a). */
export function learnedValue(
  v: { value: number; own: number; total: number; sensitivities?: Record<ValueRef, number>; df?: number },
  hyper: LearnHyper,
  sessions: readonly SessionRef[],
  noData = false,
): ProfileValue {
  return {
    value: known(v.value, 0),
    total: v.total,
    own: v.own,
    df: v.df ?? sessions.length,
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

/**
 * A profile's value of the entry and its two τs, as a group's fit gives them: `sensitivity` to its population's value,
 * `reads` to each other value it read (absent: none).
 */
export type MemberFit = {
  value: { value: number; own: number; total: number; sensitivity: number; reads?: Readonly<Record<ValueRef, number>> };
  tau: { round: TauPosterior; session: TauPosterior };
  sessions: readonly SessionRef[];
};

/** A group's fit: the population's learned values (absent: no data, the roots stand) and each member's with data. */
export type GroupFit = {
  population?: { value: Scalar; tauBetween: Scalar; tau: { round: TauPosterior; session: TauPosterior }; spread: TauPosterior; sessions: readonly SessionRef[] };
  members: ReadonlyMap<ProfileId, MemberFit>;
};

/**
 * Writes a group's values into `out`: the population's (learned, or its roots resolved through `prior` and flagged no
 * data, R63), each member's with data, and each named member without data as its parent ± spread (math §4.3, C86): the
 * population's value ± √(τ_b² + its total²), own τ_b, sensitivity 1 to it; its τs the population's ± √(spread² + their
 * total²). `rateLength`: the entry has a `raceLengthBetween`, passed through as `prior` resolves it (M7a learns it).
 */
export function writeGroup(
  out: ProfileValues,
  key: EntryKey,
  population: ProfileId,
  named: readonly ProfileId[],
  fit: GroupFit,
  prior: ReadValue,
  hyper: LearnHyper,
  raceLength: boolean,
): void {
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
  const scalar = (s: Scalar): ProfileValue => learnedValue({ value: s.value, own: s.total, total: s.total }, hyper, sessions, noData);
  const ctx = { hyper };
  const tauOf = (t: TauPosterior): ProfileValue => tauValue(t, ctx, { sessions, df: sessions.length, noData });
  out[population] = {
    ...out[population],
    [key]: scalar(value),
    [k.tauBetween]: scalar(tauBetween),
    [k.tauRound]: tauOf(tau.round),
    [k.tauSession]: tauOf(tau.session),
    [k.tauRoundBetween]: tauOf(spread),
    [k.tauSessionBetween]: tauOf(sessionSpread),
    ...(raceLength && { [k.raceLengthBetween]: scalar(root(k.raceLengthBetween)) }),
  };
  for (const member of named) {
    if (member === population) continue;
    const m = fit.members.get(member);
    if (m !== undefined) {
      out[member] = {
        ...out[member],
        [key]: learnedValue({ value: m.value.value, own: m.value.own, total: m.value.total, sensitivities: { ...m.value.reads, [refOf(population, key)]: m.value.sensitivity } }, hyper, m.sessions),
        [k.tauRound]: tauValue(m.tau.round, ctx, { sessions: m.sessions, df: m.sessions.length }),
        [k.tauSession]: tauValue(m.tau.session, ctx, { sessions: m.sessions, df: m.sessions.length }),
      };
      continue;
    }
    // no data of its own (R63): its parent ± spread
    const parentOf = (parent: Scalar, between: number, parentKey: EntryKey): ProfileValue =>
      learnedValue({ value: parent.value, own: between, total: Math.hypot(between, parent.total), sensitivities: { [refOf(population, parentKey)]: 1 } }, hyper, [], true);
    out[member] = {
      ...out[member],
      [key]: parentOf(value, tauBetween.value, key),
      // its τs the population's widened by the spread of log τ between profiles (R61, C86)
      [k.tauRound]: noDataTauValue(tau.round, spread, ctx, refOf(population, k.tauRound)),
      [k.tauSession]: noDataTauValue(tau.session, sessionSpread, ctx, refOf(population, k.tauSession)),
    };
  }
}

/** The groups of the profiles a statistic names: per population, its named profiles (the population itself when named directly). */
export function groupsOf(named: Iterable<ProfileId>): Map<ProfileId, ProfileId[]> {
  const groups = new Map<ProfileId, ProfileId[]>();
  for (const p of named) {
    const pop = populationOf(p);
    const list = groups.get(pop) ?? [];
    if (!list.includes(p)) list.push(p);
    groups.set(pop, list);
  }
  return groups;
}

/** A statistic of one entry per session (its ref and age weight), in the order combined: concatenated, exact to subtract. */
export type PerSession = { ref: SessionRef; weight: number };

export const combineSessions = <T extends PerSession>(a: readonly T[], b: readonly T[]): readonly T[] => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);

/** Every session's age weight × `factor` (math §9.6, R26). */
export const discountSessions = <T extends PerSession>(s: readonly T[], factor: number): readonly T[] => (factor === 1 ? s : s.map((e) => ({ ...e, weight: e.weight * factor })));

/** `a` without `b`'s sessions at its end (leave sessions out, exact); `b` must be `a`'s last entries, else a bug: throws. */
export function dropSessions<T extends PerSession>(a: readonly T[], b: readonly T[]): readonly T[] {
  if (b.length > a.length) throw new Error('incident-rates: subtracting more sessions than the statistic holds');
  const at = a.length - b.length;
  b.forEach((entry, i) => {
    const mine = a[at + i] as T;
    if (mine.ref.sessionUid !== entry.ref.sessionUid || mine.ref.weekendId !== entry.ref.weekendId || mine.weight !== entry.weight) throw new Error('incident-rates: subtracting a session the statistic does not end with');
  });
  return a.slice(0, at);
}

/** log Σ exp(xs) over `n` entries of `xs`. */
export function logSumExpOf(xs: ArrayLike<number>, n = xs.length): number {
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i++) if ((xs[i] as number) > max) max = xs[i] as number;
  if (!Number.isFinite(max)) return max;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.exp((xs[i] as number) - max);
  return max + Math.log(sum);
}

/** An even grid of `n` points over [lo, hi] (one point, `lo`, for n = 1). */
export const gridOf = (lo: number, hi: number, n: number): Float64Array => {
  const g = new Float64Array(n);
  const step = n > 1 ? (hi - lo) / (n - 1) : 0;
  for (let i = 0; i < n; i++) g[i] = lo + i * step;
  return g;
};

/** The mean and sd of `f(x_i)` under the unnormalised log weights `logW` over the points `xs`. */
export function momentsOf(xs: ArrayLike<number>, logW: ArrayLike<number>, f: (x: number) => number = (x) => x): { mean: number; sd: number } {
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

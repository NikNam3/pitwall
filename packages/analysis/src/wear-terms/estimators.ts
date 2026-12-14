// `wear-terms`' estimators (race model Plan 2 E13; math §2.2, §3.2, §4.3, §8.1; design §8 "wear"; R31, R44, R57, R60–R65,
// R68; E13 rulings Q1–Q5; C8, C31, C43, C62a, C86): an actual compound's wear factor under the SC and under the VSC
// (`wear-terms.neutralised.sc`, `.vsc`, R62: kind 1, the field's level per compound, its levels in logs), one estimator
// per condition (F8). Drying and heat stay deferred (R31, R57): no estimator learns them.
//
// A lap the lap classes call neutralised (≥ 2 s under the SC or the VSC, C43) is a mixture by its record's shares (user
// Q11 A): it wears green · (1 − s_sc − s_vsc + s_sc · N_sc + s_vsc · N_vsc), green its prediction by `wear-factors`'
// one formula `greenWearPct` (E13 Q3 a, C43), read, never rewritten. A session's own factor of a compound is the
// weighted least-squares fit of its laps' log wear on that compound, net of the green prediction (every learned factor
// it holds, R44) and of the other neutralisation's learned factor where a lap has a share of it (`subtracts`), each lap
// weighted by its driver's learned lap noise (E13 Q5 a, the batch-5 rule: a noise is a learned entry), R84's
// `driverWearNoise`: the track's `wear-factors.fieldLapNoise` × the role's `wear-factors.driverLapNoiseFactor`. In-laps, out-laps and race lap 1 give none (Q2 a); only a race teaches (`teaches`), and only one whose cars'
// performance is known not to be equal (`teachesWear`, design §4); slick laps only, dry ones (`dryLaps`), the wear the
// mean of the four corners known on both ends (realism-hidden wear is skipped, C8), the fitted set's usable life known.
//
// `measure` keeps those laps raw (quick, no read value, C31). In learning a compound's factor learns from AI-driven
// laps only (the cut, R44, R60: a person never moves a shared value); in a run every car's laps observe it (Q4 a,
// math §3.2). `estimate`, per profile its sessions on the log scale:
// 1. each slick profile's round and session τ from `profileTaus`, pulled toward the tyre population's (R61);
// 2. its data-only value pooled through `perSessionPooled` (design §6); the between spread `<key>.tauBetween` and the
//    population's value from the profiles' data-only values (the population a root on its declared default);
// 3. each profile pulled toward the population through `tShrink` (Student-t, R65); a profile named without data of its
//    own is exactly its parent ± its between spread (R63, C86); the inter's and the wet's value keeps its declared
//    default (R31, R57).
import { actualCompoundFromCode, currentLaps, isDeferred, known, type EntryDeclaration, type EntryKey, type LapRecord, type ParentRef, type ProfileId, type ProfileKind, type ProfileValue, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, FrameRange, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { membershipSourceOf } from '../shared/slices/index.ts';
import { isNeutralisedLap, LAP_CLASSES_CONFIG, neutralisedMsByKind } from '../lap-classes/index.ts';
import { entryOf } from '../shared/entries/index.ts';
import { declarationOf, scaleOf, secantOf } from '../shared/refine/secant.ts';
import { noDataTauValue, perSessionPooled, profileTaus, shrink, storedTau, tauPosterior, tauValue, tShrink, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { greenWearPct, WEAR_FACTORS_ESTIMATORS } from '../wear-factors/index.ts';
import { driverWearNoise } from '../wear-factors/lap-noise.ts';
import { compoundCode, greenLapOf, meanWearPctOf, SLICK_CODES, teachesWear, usableLifeOf } from '../wear-factors/wear.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const UNIT = 'wear-terms';
const VERSION = 1;
const TYRE_POPULATION: ProfileId = 'tyre:population';

const SC_KEY = 'wear-terms.neutralised.sc';
const VSC_KEY = 'wear-terms.neutralised.vsc';

/** Which neutralisation an estimator learns. */
type Cls = 'sc' | 'vsc';

/** The generated spreads of a kind-1 entry (R61, R68). */
const keysOf = (key: EntryKey) => ({
  tauRound: `${key}.tauRound`,
  tauSession: `${key}.tauSession`,
  tauRoundBetween: `${key}.tauRound.tauBetween`,
  tauSessionBetween: `${key}.tauSession.tauBetween`,
  tauBetween: `${key}.tauBetween`,
  raceLengthBetween: `${key}.raceLengthBetween`,
});

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

const SLICKS: ReadonlySet<number> = new Set(SLICK_CODES);

// ---------------------------------------------------------------------------------------------------------------------
// The statistic

type Role = 'ai' | 'human';

/**
 * One counted neutralised lap: its car slot, the driver role driving it and that role's profile, its compound, its
 * fitted set's usable life, the log of its wear (the mean of the four corners, %), and its record's shares of the lap
 * under the estimator's own neutralisation (`s`) and under the other (`t`).
 */
type NLap = { slot: number; role: Role; driver: ProfileId; code: number; life: number; x: number; s: number; t: number };

/** One session: its ref, round (C62), age weight, track, the tyre profile of each compound its association names, its counted laps. */
type SessionN = {
  ref: SessionRef;
  round: string;
  weight: number;
  track: ProfileId | null;
  tyres: readonly (readonly [number, ProfileId])[];
  laps: readonly NLap[];
};

/** The statistic: the sessions in the order combined (raw values, math §8.2). */
type NStat = readonly SessionN[];

const covers = (ranges: readonly DeepReadonly<FrameRange>[], frame: number): boolean => {
  for (const r of ranges) if (r.from <= frame && (r.to === undefined || frame < r.to)) return true;
  return false;
};

/** The tyre profile of each compound the association names, by compound id. */
const tyresOf = (slice: DeepReadonly<SessionSlice>): (readonly [number, ProfileId])[] =>
  Object.entries(slice.association.tyre)
    .filter((e): e is [string, ProfileId] => e[1] !== null && e[1] !== undefined)
    .map(([c, profile]) => [Number(c), profile] as const)
    .sort((x, y) => x[0] - y[0]);

/** One session's statistic for neutralisation `cls` (see the file header); a session that teaches nothing keeps its names only. */
function measureNeutralised(slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx, cls: Cls): NStat {
  const head = {
    ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId },
    round: slice.round,
    weight: 1,
    track: slice.association.track ?? null,
    tyres: tyresOf(slice),
  };
  if (slice.kind !== 'race' || !teachesWear(slice)) return [{ ...head, laps: [] }];
  const opts = LAP_CLASSES_CONFIG.read({ config: ctx.config } as never);
  const a = slice.association;
  const framesByCar = new Map(slice.roleFrames.map((r) => [r.car as number, r]));
  const candidates: { lap: DeepReadonly<LapRecord>; n: NLap }[] = [];
  for (const lap of currentLaps(slice.projection.laps as readonly LapRecord[])) {
    // the lap classes' one neutralised rule (C43): < 2 s under the SC or VSC is green; in-laps, out-laps and race lap 1 teach none (Q2 a)
    if (lap.inLap || lap.outLap || lap.lapNumber <= 1 || !isNeutralisedLap(lap, opts)) continue;
    // the lap's shares under each neutralisation, through lap-classes (C43)
    const ms = neutralisedMsByKind(lap);
    const s = ms[cls] / lap.lapTimeMs;
    if (!(s > 0)) continue;
    const code = compoundCode(lap.actualCompound);
    if (code === undefined || !SLICKS.has(code)) continue;
    // the lap's mean wear and usable life by `wear-factors`' one owner of each (C43)
    const wear = meanWearPctOf(lap);
    if (wear === undefined || !(wear > 0)) continue;
    const life = usableLifeOf(lap);
    if (life === undefined) continue;
    const slot = lap.carId as number;
    const frames = framesByCar.get(slot);
    if (frames === undefined) continue;
    const role: Role | null = covers(frames.ai, lap.frame) ? 'ai' : covers(frames.human, lap.frame) ? 'human' : null;
    if (role === null) continue;
    const driver = (role === 'ai' ? a.aiDriver : a.humanDriver)[slot] ?? null;
    // an unassigned human role names no profile: no learned lap noise or factor, so its laps teach nothing (R49)
    if (driver === null) continue;
    candidates.push({ lap, n: { slot, role, driver, code, life, x: Math.log(wear), s, t: ms[cls === 'sc' ? 'vsc' : 'sc'] / lap.lapTimeMs } });
  }
  // which of them are dry, in one pass (`dryLaps`, R19, R31)
  const dry = candidates.length === 0 ? [] : dryLaps(candidates.map((c) => c.lap), slice.projection.weather, membershipSourceOf(slice));
  const laps = candidates.filter((_, i) => dry[i] === true).map((c) => c.n);
  return [{ ...head, laps }];
}

/** The statistic's algebra (math §8.1): concatenation; `subtract` removes the last sessions; `discount` scales each session's age weight. */
const combine = (a: NStat, b: NStat): NStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const sameSession = (a: SessionN, b: SessionN): boolean => JSON.stringify(a) === JSON.stringify(b);
const subtract = (a: NStat, b: NStat): NStat => {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('wear-terms: subtracting more sessions than the statistic holds');
  a.slice(a.length - b.length).forEach((s, i) => {
    if (!sameSession(s, b[i] as SessionN)) throw new Error('wear-terms: subtracting a session that is not the last ones combined');
  });
  return a.slice(0, a.length - b.length);
};
const discount = (s: NStat, factor: number): NStat => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor })));

// ---------------------------------------------------------------------------------------------------------------------
// One session's own factor of one compound (the mixture's weighted least squares in logs)

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** A positive learned value, or none (R49: a car without learned values leaves). */
const positive = (read: ReadValue, profile: ProfileId, key: EntryKey): number | undefined => {
  const x = numberOf(read(profile, key));
  return x !== undefined && x > 0 ? x : undefined;
};

/** Which laps an observation reads: learning's AI-driven ones (the cut), or a run's every car's (Q4 a). */
type Stage = 'ai' | 'all';

/** One lap at the fit: `y` its log wear net of its green prediction, `s`, `t` its shares, `w` its weight 1 / σ_d² (R84: field × factor). */
type FitLap = { y: number; s: number; t: number; w: number };

/** A session's own value of one compound's factor on the log scale at the values read: `y = log k ± √v`, its degrees of freedom. */
type SessionFit = { y: number; v: number; df: number };

/**
 * A session's own value of one compound's factor (`SessionFit`), and per value read the §8.1 secants over that value's
 * own spread within its range: of `y` (`dy`), of `v` (`dv`), and of the factor in its unit, `exp(y)` (`dk`).
 */
type SessionObs = SessionFit & { dy: Record<ValueRef, number>; dv: Record<ValueRef, number>; dk: Record<ValueRef, number> };

/** The green prediction of each of `laps` (`greenWearPct`, E12's one formula); none without the values it reads, or with one of them not positive (R49). */
function fitLaps(s: SessionN, code: number, tyre: ProfileId, stage: Stage, read: ReadValue): FitLap[] {
  const out: FitLap[] = [];
  for (const l of s.laps) {
    if (l.code !== code || (stage === 'ai' && l.role !== 'ai')) continue;
    const noise = s.track === null ? undefined : driverWearNoise(read, s.track, l.driver);
    if (noise === undefined || !(noise.value > 0)) continue;
    const sigma = noise.value;
    let positiveReads = true;
    const checking: ReadValue = (profile, key) => {
      const v = read(profile, key);
      const x = numberOf(v);
      if (x !== undefined && !(x > 0)) positiveReads = false;
      return v;
    };
    const lapIn = greenLapOf(actualCompoundFromCode(code), l.life);
    const green = greenWearPct(lapIn, checking, { track: s.track, tyre, driver: l.driver });
    if (!green.known || !(green.value > 0) || !positiveReads) continue;
    out.push({ y: l.x - Math.log(green.value), s: l.s, t: l.t, w: 1 / (sigma * sigma) });
  }
  return out;
}

/** `read` with `profile`'s value of `key` moved by `by` (a read value's secant point). */
const movedRead =
  (read: ReadValue, profile: ProfileId, key: EntryKey, by: number): ReadValue =>
  (p, k, session) => {
    const v = read(p, k, session);
    if (p !== profile || k !== key || v === undefined || !v.value.known) return v;
    return { ...v, value: known(v.value.value + by, v.value.at) };
  };

/**
 * The session's own value of compound `code`'s factor at the values `read` gives, with its §8.1 secants to each of them
 * (`SessionObs`): the fit again at each read's two points (`movedRead`), through the one helper (C43); the factor's own
 * secant on its scale (R96; `observed` its key). A secant one of whose points gives no fit is none.
 */
function sessionObs(s: SessionN, code: number, tyre: ProfileId, stage: Stage, read: ReadValue, observed: EntryKey, otherKey: EntryKey): SessionObs | undefined {
  const refs = new Map<ValueRef, readonly [ProfileId, EntryKey]>();
  const recording: ReadValue = (profile, key, session) => {
    const v = read(profile, key, session);
    if (numberOf(v) !== undefined) refs.set(refOf(profile, key), [profile, key]);
    return v;
  };
  const base = sessionFit(s, code, tyre, stage, recording, otherKey);
  if (base === undefined) return undefined;
  const dy: Record<ValueRef, number> = {};
  const dv: Record<ValueRef, number> = {};
  const dk: Record<ValueRef, number> = {};
  const kHat = Math.exp(base.y);
  const kScale = scaleOf(declarationOf(observed), kHat);
  const put =(into: Record<ValueRef, number>, ref: ValueRef, d: number): void => {
    if (d !== 0 && Number.isFinite(d)) into[ref] = d;
  };
  for (const [ref, [profile, key]] of [...refs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const rv = read(profile, key);
    const x = numberOf(rv);
    if (rv === undefined || x === undefined) continue;
    const fits = new Map<number, SessionFit | undefined>();
    const at = (by: number): SessionFit | undefined => {
      if (!fits.has(by)) fits.set(by, sessionFit(s, code, tyre, stage, movedRead(read, profile, key, by), otherKey));
      return fits.get(by);
    };
    put(dy, ref, secantOf((by) => at(by)?.y ?? Number.NaN, x, rv.own, key, base.y));
    put(dv, ref, secantOf((by) => at(by)?.v ?? Number.NaN, x, rv.own, key, base.v));
    put(dk, ref, secantOf((by) => Math.exp(at(by)?.y ?? Number.NaN), x, rv.own, key, kHat, kScale));
  }
  return { ...base, dy, dv, dk };
}

/**
 * The session's own factor `k` of compound `code` (user Q11 A): `y_i = log(a_i + s_i k) + ε_i`, `a_i = 1 − s_i − t_i +
 * t_i k_other`, ε_i of variance σ_i² (its driver's learned lap noise, Q5 a), by weighted Gauss–Newton in `u = log k`
 * (exact in one step when every lap is wholly under it); Var(log k) = 1 / Σ w_i J_i², J_i = s_i k / r_i. None without
 * laps, or when the fit does not converge to a finite value.
 */
function sessionFit(s: SessionN, code: number, tyre: ProfileId, stage: Stage, read: ReadValue, otherKey: EntryKey): SessionFit | undefined {
  const all = fitLaps(s, code, tyre, stage, read);
  // the other neutralisation's learned factor, where a lap has a share of it (R44: `subtracts`)
  const needsOther = all.some((l) => l.t > 0);
  const kOther = needsOther ? positive(read, tyre, otherKey) : undefined;
  const laps = needsOther && kOther === undefined ? all.filter((l) => !(l.t > 0)) : all;
  if (laps.length === 0) return undefined;
  const ko = kOther ?? 0;
  const a = laps.map((l) => 1 - l.s - l.t + l.t * ko);
  // the start: the weighted linear fit of the wear ratios, else the weighted mean log
  let num = 0;
  let den = 0;
  let sw = 0;
  let swy = 0;
  laps.forEach((l, i) => {
    num += l.w * l.s * (Math.exp(l.y) - (a[i] as number));
    den += l.w * l.s * l.s;
    sw += l.w;
    swy += l.w * l.y;
  });
  let u = num > 0 && den > 0 ? Math.log(num / den) : swy / sw;
  const at = (uu: number) => {
    const k = Math.exp(uu);
    return laps.map((l, i) => {
      const r = (a[i] as number) + l.s * k;
      return { r, J: (l.s * k) / r, e: l.y - Math.log(r) };
    });
  };
  for (let it = 0; it < 100; it++) {
    let g = 0;
    let h = 0;
    at(u).forEach((x, i) => {
      const w = (laps[i] as FitLap).w;
      g += w * x.J * x.e;
      h += w * x.J * x.J;
    });
    if (!(h > 0)) return undefined;
    const step = g / h;
    u += step;
    if (!Number.isFinite(u)) return undefined;
    if (Math.abs(step) < 1e-13) break;
  }
  const fit = at(u);
  if (!fit.every((x) => x.r > 0 && Number.isFinite(x.e))) return undefined;
  let jj = 0;
  laps.forEach((l, i) => {
    const { J } = fit[i] as { J: number };
    jj += l.w * J * J;
  });
  if (!(jj > 0)) return undefined;
  return { y: u, v: 1 / jj, df: laps.length - 1 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Values

const Z95 = 1.959963984540054;
/** A flat prior: the data alone. */
const FLAT = { mean: 0, sd: Number.POSITIVE_INFINITY };

/** A value and its total spread. */
type Scalar = { value: number; total: number };

const declaredOf = (key: EntryKey): Scalar => {
  const d: EntryDeclaration | undefined = entryOf(key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`wear-terms: ${key} has no declared number`);
  return { value: d.declared.value.value, total: d.declared.spread };
};

/** `key` in `profile` as `prior` resolves it (a root's current value), else its declared default (C62a). */
const resolvedOf = (prior: ReadValue, profile: ProfileId, key: EntryKey): Scalar => {
  const v = prior(profile, key);
  const x = numberOf(v);
  return v === undefined || x === undefined ? declaredOf(key) : { value: x, total: v.total };
};

/** A positive value ± spread as a log-normal prior on it (a τ's). */
const logPrior = (s: Scalar): TauPrior => ({ logMean: Math.log(s.value), logSd: Math.max(Math.sqrt(Math.log1p((s.total / s.value) ** 2)), 1e-3) });

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
const fromPosterior = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: Math.max((Math.log(p.hi) - Math.log(p.lo)) / (2 * Z95), 1e-6) });

const value = (x: number, total: number, own: number, o: { ctx: EstimatorCtx; df?: number; sensitivities?: Record<ValueRef, number>; sessions?: readonly SessionRef[]; noData?: boolean }): ProfileValue => ({
  value: known(x, 0),
  total,
  own,
  df: o.df ?? 0,
  spreadKind: 'parameter',
  sensitivities: o.sensitivities ?? {},
  source: {
    kind: 'learned',
    sessions: (o.sessions ?? []).map((ref) => ({ ref, stats: '' })),
    used: {},
    hyper: o.ctx.hyper,
    against: '',
    gameVersion: null,
    estimatorVersion: VERSION,
    learnedAt: '',
    ...(o.noData === true && { noData: true as const }),
  },
  stale: false,
});

const scalarValue = (s: Scalar, ctx: EstimatorCtx, o: { sessions?: readonly SessionRef[]; noData?: boolean } = {}): ProfileValue => value(s.value, s.total, s.total, { ctx, ...o });

// ---------------------------------------------------------------------------------------------------------------------
// The estimate

/** One session of one profile on the log scale: `y ± √v`, its age weight, its round, its derivatives in the values it read. */
type Group = { y: number; v: number; a: number; round: string; dy: Readonly<Record<ValueRef, number>>; dv: Readonly<Record<ValueRef, number>> };
type ProfileData = { groups: Group[]; sessions: SessionRef[] };
type Taus = { round: TauPosterior; session: TauPosterior };

/** The estimator's own facts: its key, the other neutralisation's, its neutralisation. */
type Spec = { id: string; key: EntryKey; otherKey: EntryKey; cls: Cls; isolatedBy: string };

/** Every tyre profile the statistic names (data or none), and each slick one's sessions with data of `stage`. */
function stageData(spec: Spec, s: NStat, stage: Stage, read: ReadValue): { named: ProfileId[]; data: Map<ProfileId, ProfileData> } {
  const entry = entryOf(spec.key) as EntryDeclaration;
  const named = new Set<ProfileId>();
  const data = new Map<ProfileId, ProfileData>();
  for (const session of s) {
    for (const [, p] of session.tyres) named.add(p);
    if (!(session.weight > 0) || session.laps.length === 0) continue;
    for (const [code, profile] of session.tyres) {
      if (!SLICKS.has(code) || isDeferred(entry, profile, spec.key)) continue;
      const o = sessionObs(session, code, profile, stage, read, spec.key, spec.otherKey);
      if (o === undefined) continue;
      let d = data.get(profile);
      if (d === undefined) {
        d = { groups: [], sessions: [] };
        data.set(profile, d);
      }
      d.groups.push({ y: o.y, v: o.v, a: session.weight, round: session.round, dy: o.dy, dv: o.dv });
      d.sessions.push(session.ref);
    }
  }
  named.delete(TYRE_POPULATION);
  return { named: [...named].sort(), data };
}

/** The nested model's sums at τs `tauR`, `tauS` (rounds by `SessionSlice.round`, C62): its GLS mean is `num / prec`. */
function nested(groups: readonly Group[], tauR: number, tauS: number): { logDet: number; quad: number; num: number; prec: number } {
  const rounds = new Map<string, Group[]>();
  for (const g of groups) rounds.set(g.round, [...(rounds.get(g.round) ?? []), g]);
  let logDet = 0;
  let quad = 0;
  let num = 0;
  let prec = 0;
  for (const gs of rounds.values()) {
    const meanA = gs.reduce((sum, g) => sum + g.a, 0) / gs.length;
    const w = (tauR * tauR) / meanA;
    let sd = 0;
    let sdy = 0;
    let sdyy = 0;
    for (const g of gs) {
      const v = (g.v + tauS * tauS) / g.a;
      logDet += Math.log(v);
      sd += 1 / v;
      sdy += g.y / v;
      sdyy += (g.y * g.y) / v;
    }
    const k = 1 + w * sd;
    logDet += Math.log(k);
    quad += sdyy - (w * sdy * sdy) / k;
    prec += sd / k;
    num += sdy / k;
  }
  return { logDet, quad, num, prec };
}

/** The normal nested marginal of one profile's sessions, μ flat and integrated out: what `profileTaus` grids. */
const nestedLogLik = (groups: readonly Group[]): ((lr: number, ls: number) => number) => (lr, ls) => {
  const r = nested(groups, Math.exp(lr), Math.exp(ls));
  return -0.5 * (r.logDet + Math.log(r.prec) + r.quad - (r.num * r.num) / r.prec);
};

/** A log-scale mean and sd back in the entry's unit (linearised at the value). */
const offScale = (m: number, sd: number): { value: number; se: number } => {
  const x = Math.exp(m);
  return { value: x, se: x * sd };
};

/** One profile's data-only value in the entry's unit (flat prior): its sessions pooled at its τs through `perSessionPooled` (design §6). */
const ownValue = (groups: readonly Group[], taus: { round: TauPrior; session: TauPrior }, nu: number): { value: number; se: number } => {
  const est = perSessionPooled(
    { estimate: (g: Group) => ({ value: g.y, se: Math.sqrt(g.v) }) },
    groups.map((g) => ({ s: g, weight: g.a, round: g.round })),
    FLAT,
    taus,
    nu,
  );
  return offScale(est.value, est.spread);
};

/** The GLS mean of `groups` at fixed τs in the entry's unit: every read value's secant. */
const glsValue = (groups: readonly Group[], tau: { round: number; session: number }): { value: number; se: number } => {
  const r = nested(groups, tau.round, tau.session);
  return offScale(r.num / r.prec, 1 / Math.sqrt(r.prec));
};

const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => [ref.slice(0, ref.indexOf('|')), ref.slice(ref.indexOf('|') + 1)];

/** `groups` with read value `ref` moved by `by` (linear in it through `dy`, `dv`). */
const shifted = (groups: readonly Group[], ref: ValueRef, by: number): Group[] =>
  groups.map((g) => ({ ...g, y: g.y + by * (g.dy[ref] ?? 0), v: Math.max(g.v + by * (g.dv[ref] ?? 0), Number.MIN_VALUE) }));

const priorsOf = (t: Taus) => ({ round: fromPosterior(t.round), session: fromPosterior(t.session) });

/** The field's fit (learning's AI-driven laps, the cut): the tyre population's values and every named tyre profile's. */
function estimateField(spec: Spec, s: NStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const key = spec.key;
  const k = keysOf(key);
  const nu = ctx.hyper.nu;
  const entry = entryOf(key) as EntryDeclaration;
  const pop = TYRE_POPULATION;
  const out: ProfileValues = {};
  const { named, data } = stageData(spec, s, 'ai', read);
  const withData = [...data.keys()].sort();
  const root = (k2: EntryKey): Scalar => resolvedOf(prior, pop, k2);

  // the population's values: learned from the profiles below it, else its roots as `prior` resolves them (R63)
  // its τs as posteriors: the learned ones, else the roots as the log-normals they are stored as (`storedTau`)
  let population: { value: Scalar; tauBetween: TauPosterior; tauRound: TauPosterior; tauSession: TauPosterior; spread: TauPosterior; sessionSpread: TauPosterior };
  const own = new Map<ProfileId, { value: number; se: number }>();
  let tausOf: (id: ProfileId) => Taus | null = () => null;
  if (withData.length === 0) {
    population = {
      value: root(key),
      tauBetween: storedTau(root(k.tauBetween)),
      tauRound: storedTau(root(k.tauRound)),
      tauSession: storedTau(root(k.tauSession)),
      spread: storedTau(root(k.tauRoundBetween)),
      sessionSpread: storedTau(root(k.tauSessionBetween)),
    };
  } else {
    // 1. each profile's round and session τ, pulled toward the population's (R61)
    const taus = profileTaus(
      withData.map((id) => ({ id, logLik: nestedLogLik((data.get(id) as ProfileData).groups) })),
      { round: logPrior(root(k.tauRound)), session: logPrior(root(k.tauSession)) },
      logPrior(root(k.tauSessionBetween)),
    );
    tausOf = (id) => taus.byProfile[id] ?? taus.population;
    // 2. each profile's data-only value; the between spread; the population's value (a root, shrunk toward its default)
    for (const id of withData) own.set(id, ownValue((data.get(id) as ProfileData).groups, priorsOf(tausOf(id) as Taus), nu));
    const groups = withData.map((id) => ({ y: (own.get(id) as { value: number }).value, v: (own.get(id) as { se: number }).se ** 2 }));
    const tbPost = tauPosterior(groups, logPrior(root(k.tauBetween)), 401, nu);
    const tb = tbPost.median;
    let sw = 0;
    let swy = 0;
    for (const g of groups) {
      const w = 1 / (g.v + tb * tb);
      sw += w;
      swy += w * g.y;
    }
    const r0 = root(key);
    const r = shrink(swy / sw, 1 / Math.sqrt(sw), r0.value, r0.total);
    population = {
      value: { value: r.value, total: r.spread },
      tauBetween: tbPost,
      tauRound: taus.population.round,
      tauSession: taus.population.session,
      spread: taus.spread,
      sessionSpread: taus.spread,
    };
  }
  const noData = withData.length === 0;
  const popSessions = withData.flatMap((id) => (data.get(id) as ProfileData).sessions);
  const popTau = (t: TauPosterior) => tauValue(t, ctx, { sessions: popSessions, noData });
  out[pop] = {
    [key]: scalarValue(population.value, ctx, { sessions: popSessions, noData }),
    [k.tauBetween]: popTau(population.tauBetween),
    [k.tauRound]: popTau(population.tauRound),
    [k.tauSession]: popTau(population.tauSession),
    [k.tauRoundBetween]: popTau(population.spread),
    [k.tauSessionBetween]: popTau(population.sessionSpread),
    // R68: learned by M7a's chain over the settings; passed through as `prior` resolves it
    [k.raceLengthBetween]: scalarValue(root(k.raceLengthBetween), ctx, { noData: true }),
  };

  // a value with no data of its own (R63, C86): its parent ± its between spread, own the spread, sensitivity 1 to it
  const fromParent = (parent: Scalar, between: number, parentKey: EntryKey): ProfileValue =>
    value(parent.value, Math.hypot(between, parent.total), between, { ctx, sensitivities: { [refOf(pop, parentKey)]: 1 }, noData: true });
  const tb = population.tauBetween.median;
  const pulled = (o: { value: number; se: number }, mean: number) => tShrink(o, { mean, tauBetween: tb }, nu);

  // 3. each profile pulled toward the population (R65)
  for (const id of named) {
    const o = own.get(id);
    const t = tausOf(id);
    if (o === undefined || t === null) {
      // R31, R57: the inter's and the wet's value keeps its declared default; its τs, like any profile's without data, its population's
      const deferred = isDeferred(entry, id, key);
      out[id] = {
        ...out[id],
        [key]: deferred ? scalarValue(declaredOf(key), ctx, { noData: true }) : fromParent(population.value, tb, key),
        // its τs the population's widened by the spread of log τ between profiles (R61, C86)
        [k.tauRound]: noDataTauValue(population.tauRound, population.spread, ctx, refOf(pop, k.tauRound)),
        [k.tauSession]: noDataTauValue(population.tauSession, population.sessionSpread, ctx, refOf(pop, k.tauSession)),
      };
      continue;
    }
    const d = data.get(id) as ProfileData;
    const p = pulled(o, population.value.value);
    const sensitivities: Record<ValueRef, number> = {};
    let variance = p.sd * p.sd;
    // the sensitivities (math §8.1): the one helper's secants, each over the read value's own spread within its range
    const pv = population.value;
    const scale = scaleOf(declarationOf(key), p.value);
    const sPop = secantOf((by) => pulled(o, pv.value + by).value, pv.value, pv.total, key, p.value, scale);
    sensitivities[refOf(pop, key)] = sPop;
    variance += (sPop * pv.total) ** 2;
    const at = { round: t.round.median, session: t.session.median };
    const refs = new Set<ValueRef>();
    for (const g of d.groups) for (const r of [...Object.keys(g.dy), ...Object.keys(g.dv)] as ValueRef[]) refs.add(r);
    for (const r of [...refs].sort()) {
      const [rp, rk] = splitRef(r);
      const rv = read(rp, rk);
      const x = numberOf(rv);
      if (rv === undefined || x === undefined) continue;
      const f = (by: number): number => pulled(glsValue(shifted(d.groups, r, by), at), pv.value).value;
      const sens = secantOf(f, x, rv.own, rk, undefined, scale);
      if (sens === 0 || !Number.isFinite(sens)) continue;
      sensitivities[r] = sens;
      variance += (sens * rv.total) ** 2;
    }
    out[id] = {
      ...out[id],
      [key]: value(p.value, Math.sqrt(variance), p.sd, { ctx, sensitivities, sessions: d.sessions, df: Math.max(0, d.groups.length - 1) }),
      [k.tauRound]: tauValue(t.round, ctx, { sessions: d.sessions }),
      [k.tauSession]: tauValue(t.session, ctx, { sessions: d.sessions }),
    };
  }
  return out;
}

/** R68, review M1: one setting group's data-only estimate per tyre profile (flat prior, no parent, no tShrink), its τs given. */
function estimateGroup(spec: Spec, s: NStat, read: ReadValue, taus: Record<ValueRef, { round: number; session: number }>, ctx: EstimatorCtx) {
  const values: Record<ValueRef, { value: number; se: number }> = {};
  const k = keysOf(spec.key);
  const fixed = (tau: number): TauPrior => ({ logMean: Math.log(tau), logSd: 1e-6 });
  // a τ given for the value, else the profile's learned one, else its population's
  const tauAt = (id: ProfileId, tauKey: EntryKey): number => numberOf(read(id, tauKey)) ?? numberOf(read(TYRE_POPULATION, tauKey)) ?? declaredOf(tauKey).value;
  const { data } = stageData(spec, s, 'ai', read);
  for (const [id, d] of [...data].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))) {
    const ref = refOf(id, spec.key);
    const given = taus[ref] ?? { round: tauAt(id, k.tauRound), session: tauAt(id, k.tauSession) };
    values[ref] = ownValue(d.groups, { round: fixed(given.round), session: fixed(given.session) }, ctx.hyper.nu);
  }
  return { values, blocks: [], rates: {} };
}

/** Entry-keys §3: a slick's value and τs pull toward the tyre population's same key; the inter's and the wet's value is a root (deferred); the population's are roots. */
const parentsOf = (key: EntryKey): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = keysOf(key);
  const toPop = (x: EntryKey): ParentRef => ({ profile: TYRE_POPULATION, key: x });
  const root = { tyrePopulation: null };
  const tau = (x: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ slick: toPop(x), inter: toPop(x), wet: toPop(x), tyrePopulation: null });
  return {
    [key]: { slick: toPop(key), inter: null, wet: null, tyrePopulation: null },
    [k.tauRound]: tau(k.tauRound),
    [k.tauSession]: tau(k.tauSession),
    [k.tauRoundBetween]: root,
    [k.tauSessionBetween]: root,
    [k.tauBetween]: root,
    [k.raceLengthBetween]: root,
  };
};

/** The estimator of `spec` (C62a). */
function neutralisedEstimator(spec: Spec): Estimator<NStat> {
  const key = spec.key;
  const k = keysOf(key);
  return {
    id: spec.id,
    unit: UNIT,
    entries: [key, k.tauRound, k.tauRoundBetween, k.tauSession, k.tauSessionBetween, k.tauBetween, k.raceLengthBetween],
    isolatedBy: spec.isolatedBy,
    // the green prediction reads every learned wear factor and the lap noise (R44)
    reads: WEAR_FACTORS_ESTIMATORS.map((e) => e.id),
    subtracts: [spec.otherKey],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(key),
    measure: (slice, ctx) => measureNeutralised(slice, ctx, spec.cls),
    empty: [],
    combine,
    subtract,
    discount,
    estimate: (s, prior, read, ctx) => estimateField(spec, s, prior, read, ctx),
    estimateGroup: (s, read, taus, ctx) => estimateGroup(spec, s, read, taus, ctx),
    fromValue: () => [],
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      const entry = entryOf(key) as EntryDeclaration;
      for (const session of s) {
        if (!(session.weight > 0) || session.laps.length === 0) continue;
        for (const [code, profile] of session.tyres) {
          if (!SLICKS.has(code) || isDeferred(entry, profile, key)) continue;
          // in a run every car's laps (Q4 a, math §3.2)
          const o = sessionObs(session, code, profile, 'all', read, key, spec.otherKey);
          if (o === undefined) continue;
          // in the entry's unit (review F2): the variance linearised at the factor; each sensitivity the factor's own secant
          const x = Math.exp(o.y);
          values[refOf(profile, key)] = { kind: 'normal', value: x, variance: x * x * o.v, df: o.df, sensitivities: { ...o.dk } };
        }
      }
      return { values, blocks: [] };
    },
  };
}

const isolated = (what: string, other: string): string =>
  `a race's dry slick laps with ${what} time (the lap classes' neutralised rule, ≥ 2 s; no in-, out- or first lap; AI-driven in learning, every car's in a run), each a mixture by its record's shares, green · (1 − s_sc − s_vsc + s_sc · N_sc + s_vsc · N_vsc), against its green prediction (wear-factors' greenWearPct: every learned wear factor of the lap) and the learned ${other} factor (R44, user Q11 A); the session's factor per compound by least squares in logs, each lap weighted by its driver's learned lap noise`;

/** The unit's estimators: the SC and the VSC factor, one per condition (F8); drying and heat have none (R31). */
export const WEAR_TERMS_ESTIMATORS: readonly Estimator<unknown>[] = [
  neutralisedEstimator({ id: 'wear-terms.neutralised-sc', key: SC_KEY, otherKey: VSC_KEY, cls: 'sc', isolatedBy: isolated('SC', 'VSC') }),
  neutralisedEstimator({ id: 'wear-terms.neutralised-vsc', key: VSC_KEY, otherKey: SC_KEY, cls: 'vsc', isolatedBy: isolated('VSC', 'SC') }),
].map((e) => e as Estimator<unknown>);

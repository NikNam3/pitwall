// `fuel`'s estimators (race model Plan 2 E14; math §2.3, §3.2, §4.3, §8.1; design §8; entry keys §2, §3; R31, R44,
// R46, R49, R60–R65, R68; C8, C29, C31, C43, C62a): a track's base burn per green lap (`fuel.base`), its burn factors
// under the SC and the VSC (`fuel.sc-burn`, `fuel.vsc-burn`, R62), a driver's burn factor against the leave-one-out
// field (`fuel.burn-factor`), and the scatters they read (E14 Q1 A, the pattern of σ_stop): each lap's log burn
// around its session's centre for that estimator's laps (`fuel.base-noise`, `fuel.sc-noise`, `fuel.vsc-noise`), and
// the burn factor's as a field entry and a driver factor against it (R84: `fuel.field-burn-noise`, the AI roles' log
// scatters pooled by lap count; `fuel.driver-burn-noise`, a role's ÷ the field's session value; a role's burn noise =
// field × factor, `burn-noise.ts`). Every entry is kind 1, its level on the log scale (levelUnit dimensionless).
//
// The chain: the four track scatters first, each reading nothing (every lap net of its driver's learned burn factor
// and, for the SC and VSC scatters, of the learned base burn and the other neutralisation's factor: `subtracts`, R44);
// a session with one such lap gives no observation of one; the driver burn-noise factor reads the field's. Then
// `fuel.base`, reading its scatter, and `fuel.sc-burn`, `fuel.vsc-burn`, reading the base and their own scatter, and
// `fuel.burn-factor`, reading the base and the burn-noise pair. A value's df: its distinct sessions less one (D9). A session's observation of a burn has
// variance σ² / n on the log scale (σ its learned scatter, n its laps); an SC or VSC factor's σ² / Σ J_i² through the
// mixture's derivative (`mixBurnOwn`); the burn factor's adds the field reference's own (`fieldReference`'s SE).
//
// An SC or VSC lap is a mixture by its record's shares (user Q11 A): a lap the lap classes call neutralised burns
// base · f · (1 − s_sc − s_vsc + s_sc · k_sc + s_vsc · k_vsc); each factor's session value is its least-squares fit in
// logs, net of the learned base, driver factor and other factor; a lap with both shares teaches both.
//
// One statistic shape for all eight (`measure`, quick: the raw log burns of the session's dry laps of the estimator's
// class, per car with its driver role, no read value, C31). A lap counts when both its fuel readings are known (a
// rival's fuel realism hides is skipped, never read as 0, C8), it burned fuel, it is no in- or out-lap, it is dry
// (`dryLaps`, R19, R31) and of the estimator's class (`lap-classes`: green below its neutralised threshold, else SC or
// VSC by its shares, C43). The formation lap burns nothing: lap 1 starts with the loaded fuel (C29).
//
// In a run every car's laps refine the track values, each net of its driver's learned factor (E14 round 1 Q2 b, math
// §3.2). Per stage `estimate` (tracks from AI-driven laps only; drivers: AI drivers, then persons with the AI stage
// fixed: the cut, R44, R60):
// 1. per profile and session its own observation on the level's scale (logs), pooled across sessions through
//    `perSessionPooled` with each profile's round and session τ from `profileTaus`, pulled toward its population's (R61);
// 2. the population's value from its profiles' data-only values (a normal–normal mean with the learned between spread
//    `<key>.tauBetween`), shrunk toward its declared default (the population is a root);
// 3. each profile's value pulled toward its population's through `tShrink` (Student-t, R65); a profile the session
//    names without data of its own is exactly its parent ± its between spread (R63, C86).
import {
  currentLaps,
  known,
  type CarId,
  type EntryDeclaration,
  type EntryKey,
  type LapRecord,
  type ProfileId,
  type ProfileValue,
  type SessionKind,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { isNeutralisedLap, LAP_CLASSES_CONFIG, neutralisedMsByKind, type LapClassOptions } from '../lap-classes/index.ts';
import { entryOf } from '../shared/entries/index.ts';
import { noDataTauValue, perSessionPooled, profileTaus, shrink, tauPosterior, tauValue, tShrink, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { fieldReferences, type LapResidual } from '../shared/field-reference/index.ts';
import { declarationOf, scaleOf, secantOf } from '../shared/refine/secant.ts';
// the batch form (one pass per session); `dryLap` is one lap of it
import { dryLaps } from '../shared/slices/dry.ts';
import { membershipSourceOf } from '../shared/slices/membership.ts';
import { DRIVER_BURN_NOISE, driverBurnNoise, FIELD_BURN_NOISE } from './burn-noise.ts';
import { FUEL_CONFIG } from './config.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const BASE = 'fuel.base';
const SC = 'fuel.sc';
const VSC = 'fuel.vsc';
const BURN_FACTOR = 'fuel.burnFactor';
const BASE_NOISE = 'fuel.base.noise';
const SC_NOISE = 'fuel.sc.noise';
const VSC_NOISE = 'fuel.vsc.noise';

const ID = {
  base: 'fuel.base',
  sc: 'fuel.sc-burn',
  vsc: 'fuel.vsc-burn',
  burnFactor: 'fuel.burn-factor',
  baseNoise: 'fuel.base-noise',
  scNoise: 'fuel.sc-noise',
  vscNoise: 'fuel.vsc-noise',
  fieldBurnNoise: 'fuel.field-burn-noise',
  driverBurnNoise: 'fuel.driver-burn-noise',
} as const;

/** D16: every estimator's version (R84 changed the burn factor's input; D9 every value's df). */
const VERSION = 2;

/** R84: an AI driver's burn-noise factor shrinks toward the zero point `ai-burn-noise-1` (the AI field's factor is 1). */
const AI_BURN_NOISE_ZERO = { id: 'ai-burn-noise-1', value: 1 } as const;

const TRACK_POPULATION = 'track:population';
const AI_POPULATION = 'driver:ai-population';
const DRIVER_DEFAULTS = 'driver:defaults';

type Role = 'ai' | 'human';
/** Which laps an estimator reads: green, or under the SC or the VSC (`lap-classes`, C43). */
type LapClassKind = 'green' | 'sc' | 'vsc';


// ---------------------------------------------------------------------------------------------------------------------
// The statistic

/**
 * One counted lap: its car slot, the driver role driving it at the frame it describes and that role's profile, its start
 * on the race clock, its log burn, and its record's shares of the lap under the SC and the VSC (a mixture, user Q11 A).
 */
type FuelLap = { car: number; lap: number; driver: ProfileId; role: Role; startAt: number; logBurn: number; sc: number; vsc: number };

/**
 * One driver role's counted laps in one session as sums of their log burns `x` around its first one `c` (exact, and
 * free of cancellation for the scatter): `n`, `s1 = Σ (x − c)`, `s2 = Σ (x − c)²`.
 */
type DriverSums = { driver: ProfileId; role: Role; n: number; c: number; s1: number; s2: number };

/**
 * One session: its ref, its round (its weekend id), its age weight, its track, every driver role its association names,
 * its counted laps per driver role (`sums`), and lap by lap where an estimator needs each lap's race-clock start (the
 * field reference's window: `fuel.burn-factor` only; else empty).
 */
type SessionFuel = {
  ref: SessionRef;
  round: string;
  weight: number;
  track: ProfileId | null;
  named: readonly { profile: ProfileId; role: Role }[];
  sums: readonly DriverSums[];
  laps: readonly FuelLap[];
};

/** The statistic: the sessions in the order combined (raw values: exact under combine, subtract and the folds, math §8.2). */
export type FuelStat = readonly SessionFuel[];

const covers = (ranges: readonly { from: number; to?: number }[], frame: number): boolean => {
  for (const r of ranges) if (r.from <= frame && (r.to === undefined || frame < r.to)) return true;
  return false;
};

/**
 * Car slot `car`'s driver role at a frame with its profile (the slice's role frames, from the car-driver spans, C26);
 * none for an unassigned role. Each role's answer is built once per car.
 */
const roleAt = (slice: DeepReadonly<SessionSlice>, frames: DeepReadonly<SessionSlice>['roleFrames'][number], car: CarId): ((frame: number) => { profile: ProfileId; role: Role } | null) => {
  const ofRole = (role: Role) => {
    const profile = (role === 'ai' ? slice.association.aiDriver : slice.association.humanDriver)[car] ?? null;
    return profile === null ? null : { profile, role };
  };
  const ai = ofRole('ai');
  const human = ofRole('human');
  return (frame) => (covers(frames.ai, frame) ? ai : covers(frames.human, frame) ? human : null);
};

/** Every driver role the association names (data or none), AI roles first, each once. */
const namedRoles = (slice: DeepReadonly<SessionSlice>): { profile: ProfileId; role: Role }[] => {
  const out: { profile: ProfileId; role: Role }[] = [];
  const seen = new Set<string>();
  for (const role of ['ai', 'human'] as const) {
    for (const p of role === 'ai' ? slice.association.aiDriver : slice.association.humanDriver) {
      if (p === null || seen.has(`${role}|${p}`)) continue;
      seen.add(`${role}|${p}`);
      out.push({ profile: p, role });
    }
  }
  return out;
};

/**
 * Whether a lap is of class `cls` (`lap-classes`, C43): green below the neutralised threshold; else, by its record's
 * shares, an SC lap where any of it ran under the SC and a VSC lap where any ran under the VSC (a lap with both shares
 * is of both: the mixture, user Q11 A).
 */
const ofClass = (l: DeepReadonly<LapRecord>, cls: LapClassKind, opts: Pick<LapClassOptions, 'maxNeutralisedMs'>): boolean => {
  if (!isNeutralisedLap(l, opts)) return cls === 'green';
  if (cls === 'green') return false;
  return neutralisedMsByKind(l)[cls] > 0;
};

/**
 * One session's counted laps of class `cls` (see the header): only sessions of a kind the estimator's entry `teaches`
 * count laps; every session names its track and driver roles. `perLap`: keep each lap (the field reference's window,
 * an SC or VSC lap's shares; a green lap's are 0, read by nothing). One `dryLaps` pass over the session's candidate laps (a long race holds thousands of laps).
 */
function measureFuel(slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx, cls: LapClassKind, teaches: readonly SessionKind[], perLap: boolean): FuelStat {
  const session = {
    ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId },
    round: slice.round,
    weight: 1,
    track: slice.association.track ?? null,
    named: namedRoles(slice),
  };
  if (slice.kind === 'none' || !teaches.includes(slice.kind)) return [{ ...session, sums: [], laps: [] }];
  const opts = LAP_CLASSES_CONFIG.read({ config: ctx.config } as never);
  // each car slot's role frames and the two roles' profiles, looked up once
  const roles = new Map(slice.roleFrames.map((r) => [r.car as number, roleAt(slice, r, r.car as CarId)]));
  // the candidate laps, their log burns and roles (parallel arrays: a long race holds thousands of laps)
  const ls: DeepReadonly<LapRecord>[] = [];
  const xs: number[] = [];
  const ats: { profile: ProfileId; role: Role }[] = [];
  for (const l of currentLaps(slice.projection.laps as readonly LapRecord[])) {
    if (l.inLap || l.outLap || !ofClass(l, cls, opts) || !l.fuelAtStartKg.known || !l.fuelAtEndKg.known) continue;
    const burn = l.fuelAtStartKg.value - l.fuelAtEndKg.value;
    if (!(burn > 0)) continue;
    const at = roles.get(l.carId)?.(l.frame) ?? null;
    if (at === null) continue;
    ls.push(l);
    xs.push(Math.log(burn));
    ats.push(at);
  }
  const dry = ls.length === 0 ? [] : dryLaps(ls, slice.projection.weather, membershipSourceOf(slice));
  const sums: Record<Role, Map<ProfileId, DriverSums>> = { ai: new Map(), human: new Map() };
  const laps: FuelLap[] = [];
  ls.forEach((l, i) => {
    if (dry[i] !== true) return;
    const x = xs[i] as number;
    const at = ats[i] as { profile: ProfileId; role: Role };
    const s = sums[at.role].get(at.profile);
    if (s === undefined) sums[at.role].set(at.profile, { driver: at.profile, role: at.role, n: 1, c: x, s1: 0, s2: 0 });
    else {
      s.n += 1;
      s.s1 += x - s.c;
      s.s2 += (x - s.c) ** 2;
    }
    if (!perLap) return;
    // an SC or VSC lap's shares under each, through lap-classes (C43); a green lap's are read by nothing
    const ms = cls === 'green' ? { sc: 0, vsc: 0 } : neutralisedMsByKind(l);
    laps.push({ car: l.carId, lap: l.lapNumber, driver: at.profile, role: at.role, startAt: l.completedAt - l.lapTimeMs, logBurn: x, sc: ms.sc / l.lapTimeMs, vsc: ms.vsc / l.lapTimeMs });
  });
  return [{ ...session, sums: [...sums.ai.values(), ...sums.human.values()], laps }];
}

/** The statistic's algebra (math §8.1): concatenation; `subtract` removes the last sessions; `discount` scales each session's age weight. */
const combine = (a: FuelStat, b: FuelStat): FuelStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const sameSession = (a: SessionFuel, b: SessionFuel): boolean => JSON.stringify(a) === JSON.stringify(b);
const subtract = (a: FuelStat, b: FuelStat): FuelStat => {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('fuel: subtracting more sessions than the statistic holds');
  const head = a.slice(0, a.length - b.length);
  a.slice(a.length - b.length).forEach((s, i) => {
    if (!sameSession(s, b[i] as SessionFuel)) throw new Error('fuel: subtracting a session that is not the last ones combined');
  });
  return head;
};
const discount = (s: FuelStat, factor: number): FuelStat => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor })));

// ---------------------------------------------------------------------------------------------------------------------
// Values read

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** A learned value an observation needs, as its number and degrees of freedom, or none. */
type Reader = (profile: ProfileId, key: EntryKey) => { x: number; df: number } | null;

/**
 * The reader of the values an observation needs. In learning (a stage) one always exists for a profile its roles name
 * (R33, R63: the chain order learns it first; learning saves one without data), so one missing or unknown is a bug. In a
 * run (`all`) a snapshot holds `unknown('notApplicable')` for a declared default no source holds, and a key missing from
 * it reads its declared default (C3, C62a, C62b): either gives none, so no observation of what needs it (never a stand-in).
 */
const needOf =
  (mode: Mode, read: ReadValue): Reader =>
  (profile, key) => {
    const v = read(profile, key);
    const x = numberOf(v);
    if (v !== undefined && x !== undefined) return { x, df: v.df };
    if (mode.stage === 'all') return null;
    throw new Error(`fuel: no learned ${key} for ${profile}`);
  };

/** A positive learned value, or none (a car with no learned values in the view leaves the reference, R49). */
const positive = (read: ReadValue, profile: ProfileId, key: EntryKey): number | undefined => {
  const x = numberOf(read(profile, key));
  return x !== undefined && x > 0 ? x : undefined;
};

// ---------------------------------------------------------------------------------------------------------------------
// The estimators' own observations of one session

/**
 * A session's own value of one entry for one profile (in the entry's unit, review F2), its spread, the refs it moves
 * with (`moves`: `observe` takes its sensitivity to each, a §8.1 secant) and every ref it read.
 */
type Own = { value: number; variance: number; df: number; moves: readonly ValueRef[]; reads: readonly ValueRef[] };

/** Which roles a session's observation concerns: a learning stage (the cut) or a run (`all`: every car's laps, the track values' included, E14 round 1 Q2 b; the reference every car's, R46). */
type Mode = { stage: Role | 'all' };

/** `read` gives the values the estimator reads and subtracts; `field` each other driver's burn factor in the field reference (R46, R49). */
type OwnOf = (s: SessionFuel, mode: Mode, read: ReadValue, field: ReadValue, ctx: EstimatorCtx) => Map<ProfileId, Own>;

const inStage = (role: Role, mode: Mode): boolean => mode.stage === 'all' || mode.stage === role;

/**
 * One driver role's laps netted on the log scale, `y = x − g` with `g` the logs of the learned values the laps are net
 * of; `moves` the refs of those values.
 */
type Netted = { sums: DriverSums; g: number; moves: readonly ValueRef[] };

/** The refs netted laps move with, each once. */
const movesOf = (xs: readonly Netted[]): ValueRef[] => [...new Set(xs.flatMap((x) => x.moves))];

/**
 * A track's green laps of the mode's roles (in learning AI-driven laps only: the cut, R44, R60; in a run every car's,
 * E14 round 1 Q2 b, math §3.2), each driver role's netted by its learned burn factor (R44).
 */
const trackLaps = (s: SessionFuel, mode: Mode, read: ReadValue): Netted[] => {
  const out: Netted[] = [];
  for (const sums of s.sums) {
    if (!inStage(sums.role, mode)) continue;
    const f = positive(read, sums.driver, BURN_FACTOR);
    if (f === undefined) continue;
    out.push({ sums, g: Math.log(f), moves: [refOf(sums.driver, BURN_FACTOR)] });
  }
  return out;
};

/** The laps' count and their netted mean. */
const meanOf = (xs: readonly Netted[]): { n: number; mean: number } => {
  let n = 0;
  let sum = 0;
  for (const { sums, g } of xs) {
    n += sums.n;
    sum += sums.n * (sums.c - g) + sums.s1;
  }
  return { n, mean: n === 0 ? 0 : sum / n };
};

/** A burn's observation from netted laps (logs): exp of their mean ± its learned scatter σ / √n (Q1 A), none without that scatter. */
const burnOwn = (xs: readonly Netted[], noiseOf: () => { x: number; df: number } | null, noiseRef: ValueRef): Own | null => {
  const { n, mean } = meanOf(xs);
  if (n === 0) return null;
  const noise = noiseOf();
  if (noise === null) return null;
  const value = Math.exp(mean);
  const moves = movesOf(xs);
  return { value, variance: (value * value * noise.x * noise.x) / n, df: noise.df, moves, reads: [noiseRef, ...moves] };
};

/**
 * A scatter's observation from netted laps (logs): the sample sd around their own mean (n − 1 degrees of freedom) ± its
 * sampling spread sd / √(2 df); none with fewer than two laps or no spread. Per driver role, `k = c − g − ȳ` and
 * `SS_d = s2 + 2 k s1 + n k²`.
 */
const scatterOwn = (xs: readonly Netted[]): Own | null => {
  const { n, mean } = meanOf(xs);
  if (n < 2) return null;
  let ss = 0;
  for (const { sums, g } of xs) {
    const k = sums.c - g - mean;
    ss += sums.s2 + 2 * k * sums.s1 + sums.n * k * k;
  }
  const df = n - 1;
  const sd = Math.sqrt(Math.max(0, ss) / df);
  if (!(sd > 0)) return null;
  const moves = movesOf(xs);
  return { value: sd, variance: (sd * sd) / (2 * df), df, moves, reads: moves };
};

// ---------------------------------------------------------------------------------------------------------------------
// The SC and VSC laps: a mixture by the lap record's shares (user Q11 A)

/**
 * One SC or VSC lap of the estimator's own neutralisation: `y` its log burn net of the track's learned base burn and its
 * driver's learned factor (R44), `s` its share under the own neutralisation, `t` under the other.
 */
type MixLap = { driver: ProfileId; f: number; y: number; s: number; t: number };

/** A session's SC or VSC laps, with the learned values they are net of (the other factor read only where a lap has a share of it). */
type MixData = { track: ProfileId; b: number; kOther: number | null; otherKey: EntryKey; laps: MixLap[] };

/** The session's laps of neutralisation `cls` of the mode's roles (as `trackLaps`), net of the learned base and each driver's factor; none without such laps, or in a run without a track value they are net of (`needOf`). */
const mixData = (s: SessionFuel, mode: Mode, read: ReadValue, cls: 'sc' | 'vsc'): MixData | null => {
  const track = s.track as ProfileId;
  const factors = new Map<ProfileId, number | undefined>();
  const kept: { l: FuelLap; f: number }[] = [];
  for (const l of s.laps) {
    if (!inStage(l.role, mode)) continue;
    if (!factors.has(l.driver)) factors.set(l.driver, positive(read, l.driver, BURN_FACTOR));
    const f = factors.get(l.driver);
    if (f !== undefined) kept.push({ l, f });
  }
  // a session without laps of its own reads nothing (its track may hold no learned values yet)
  if (kept.length === 0) return null;
  const need = needOf(mode, read);
  const base = need(track, BASE);
  if (base === null) return null;
  const b = base.x;
  const otherKey = cls === 'sc' ? VSC : SC;
  const share = (l: FuelLap, k: 'sc' | 'vsc'): number => (k === 'sc' ? l.sc : l.vsc);
  const other = cls === 'sc' ? 'vsc' : 'sc';
  let kOther: number | null = null;
  if (kept.some(({ l }) => share(l, other) > 0)) {
    const k = need(track, otherKey);
    if (k === null) return null;
    kOther = k.x;
  }
  const logB = Math.log(b);
  return { track, b, kOther, otherKey, laps: kept.map(({ l, f }) => ({ driver: l.driver, f, y: l.logBurn - logB - Math.log(f), s: share(l, cls), t: share(l, other) })) };
};

/** One lap at the fit: its mixture `r = a + s k`, `J = d log r / d log k = s k / r`, its residual `e = y − log r`. */
type AtFit = { r: number; J: number; e: number };

/**
 * The session's own factor `k` by least squares on the log scale: `y_i = log(a_i + s_i k) + ε_i`, `a_i = 1 − s_i − t_i +
 * t_i k_other` (user Q11 A), by Gauss–Newton in `u = log k` (exact in one step when every lap is wholly under it);
 * none when it does not converge to a finite value.
 */
const fitMix = (d: MixData): { k: number; at: AtFit[] } | null => {
  const ko = d.kOther ?? 0;
  const a = d.laps.map((l) => 1 - l.s - l.t + l.t * ko);
  // the start: the linear fit of the burns' ratios, else the mean log
  let num = 0;
  let den = 0;
  let mean = 0;
  d.laps.forEach((l, i) => {
    num += l.s * (Math.exp(l.y) - (a[i] as number));
    den += l.s * l.s;
    mean += l.y;
  });
  let u = num > 0 && den > 0 ? Math.log(num / den) : mean / d.laps.length;
  const atU = (uu: number): AtFit[] => {
    const k = Math.exp(uu);
    return d.laps.map((l, i) => {
      const r = (a[i] as number) + l.s * k;
      return { r, J: (l.s * k) / r, e: l.y - Math.log(r) };
    });
  };
  for (let it = 0; it < 100; it++) {
    let g = 0;
    let h = 0;
    for (const x of atU(u)) {
      g += x.J * x.e;
      h += x.J * x.J;
    }
    if (!(h > 0)) return null;
    const step = g / h;
    u += step;
    if (!Number.isFinite(u)) return null;
    if (Math.abs(step) < 1e-13) break;
  }
  const at = atU(u);
  return at.every((x) => x.r > 0 && Number.isFinite(x.e)) ? { k: Math.exp(u), at } : null;
};

/** The refs a mixture's observation moves with: the track's base, each driver's factor, the other factor where read. */
const mixMoves = (d: MixData): ValueRef[] => [
  refOf(d.track, BASE),
  ...new Set(d.laps.map((l) => refOf(l.driver, BURN_FACTOR))),
  ...(d.kOther === null ? [] : [refOf(d.track, d.otherKey)]),
];

/**
 * `fuel.sc-burn`, `fuel.vsc-burn`: the session's fitted factor `k` ± its learned scatter σ through the mixture's
 * derivative, Var(log k) = σ² / Σ J_i² (J_i = s_i k / r_i; σ² / n when every lap is wholly under it; E14 round 2 Q3 a).
 */
const mixBurnOwn = (d: MixData, noise: { x: number; df: number }, noiseRef: ValueRef): Own | null => {
  const fit = fitMix(d);
  if (fit === null) return null;
  const { k, at } = fit;
  let jj = 0;
  for (const { J } of at) jj += J * J;
  if (!(jj > 0)) return null;
  const moves = mixMoves(d);
  return { value: k, variance: (k * k * noise.x * noise.x) / jj, df: noise.df, moves, reads: [noiseRef, ...moves] };
};

/**
 * `fuel.sc-noise`, `fuel.vsc-noise`: the laps' scatter around the mixture at the session's own fitted k (E14 round 2
 * Q1 a), sd = √(Σ e_i² / (n − 1)) ± sd / √(2 (n − 1)); none with fewer than two laps or no spread.
 */
const mixScatterOwn = (d: MixData): Own | null => {
  if (d.laps.length < 2) return null;
  const fit = fitMix(d);
  if (fit === null) return null;
  let ss = 0;
  for (const { e } of fit.at) ss += e * e;
  const df = d.laps.length - 1;
  const sd = Math.sqrt(ss / df);
  if (!(sd > 0)) return null;
  const moves = mixMoves(d);
  return { value: sd, variance: (sd * sd) / (2 * df), df, moves, reads: moves };
};

/** A track estimator's observation (one profile: the session's track). */
const forTrack =
  (own: (s: SessionFuel, mode: Mode, read: ReadValue) => Own | null): OwnOf =>
  (s, mode, read) => {
    const out = new Map<ProfileId, Own>();
    if (s.track === null) return out;
    const o = own(s, mode, read);
    if (o !== null) out.set(s.track, o);
    return out;
  };

/** A mixture estimator's observation: none without laps of its neutralisation (`need`: the reader of the values it needs, `needOf`). */
const forMix = (cls: 'sc' | 'vsc', own: (d: MixData, need: Reader) => Own | null): OwnOf =>
  forTrack((s, mode, read) => {
    const d = mixData(s, mode, read, cls);
    return d === null ? null : own(d, needOf(mode, read));
  });

/** A mixture's burn observation at the track's learned scatter `noiseKey`; none without it (in a run, `needOf`). */
const mixBurnAt = (noiseKey: EntryKey) => (d: MixData, need: Reader): Own | null => {
  const noise = need(d.track, noiseKey);
  return noise === null ? null : mixBurnOwn(d, noise, refOf(d.track, noiseKey));
};

/** ψ, the digamma function (recurrence to x ≥ 6, then its asymptotic series). */
const digamma = (x: number): number => {
  let r = 0;
  let z = x;
  for (; z < 6; z += 1) r -= 1 / z;
  const f = 1 / (z * z);
  return r + Math.log(z) - 0.5 / z - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
};

/**
 * One driver role's log scatter in a session (R84): its green laps' log burns around their own mean (its base burn and
 * factor constant within the session), `y` = log sd unbiased on the log scale (s² ~ σ² χ²_df / df: E log s = log σ +
 * (ψ(df/2) − log(df/2)) / 2), `v` ≈ 1 / (2 df), `n` its laps; none with fewer than two laps or no spread.
 */
const roleLogScatter = (sums: DriverSums): { y: number; v: number; df: number; n: number } | null => {
  const o = scatterOwn([{ sums, g: 0, moves: [] }]);
  if (o === null) return null;
  const half = o.df / 2;
  return { y: Math.log(o.value) + 0.5 * (Math.log(half) - digamma(half)), v: 1 / (2 * o.df), df: o.df, n: sums.n };
};

/**
 * `fuel.field-burn-noise` (R84): the session's AI roles' log scatters pooled as their lap-count-weighted mean (a
 * person's laps never enter, in learning and in a run); its variance Σ n_r² v_r / N² on the log scale.
 */
const fieldScatter: OwnOf = (s) => {
  const out = new Map<ProfileId, Own>();
  if (s.track === null) return out;
  let n = 0;
  let sy = 0;
  let sv = 0;
  let df = 0;
  for (const sums of s.sums) {
    if (sums.role !== 'ai') continue;
    const r = roleLogScatter(sums);
    if (r === null) continue;
    n += r.n;
    sy += r.n * r.y;
    sv += r.n * r.n * r.v;
    df += r.df;
  }
  if (n === 0) return out;
  const value = Math.exp(sy / n);
  out.set(s.track, { value, variance: (value * value * sv) / (n * n), df, moves: [], reads: [] });
  return out;
};

/**
 * `fuel.driver-burn-noise` (R84): each driver role's log scatter ÷ the field's burn noise at the session's value (its
 * track's `fuel.fieldBurnNoise` read at the session, `levelReads`, R88); none without a positive field value.
 */
const driverNoiseOwn: OwnOf = (s, mode, read) => {
  const out = new Map<ProfileId, Own>();
  if (s.track === null) return out;
  const field = numberOf(read(s.track, FIELD_BURN_NOISE, s.ref));
  if (field === undefined || !(field > 0)) return out;
  const fieldRef = refOf(s.track, FIELD_BURN_NOISE);
  for (const sums of s.sums) {
    if (!inStage(sums.role, mode)) continue;
    const r = roleLogScatter(sums);
    if (r === null) continue;
    const value = Math.exp(r.y) / field;
    out.set(sums.driver, { value, variance: value * value * r.v, df: r.df, moves: [fieldRef], reads: [fieldRef] });
  }
  return out;
};

/**
 * `fuel.burn-factor` (R42, R46, R49): each lap's full residual `log burn − log base − log f` (each driver's learned
 * factor from `field`; a car without one leaves the reference); per lap of a driver of the mode's roles its residual
 * against the track's base, `log burn − log base`, minus its field reference (`fieldReference`: the other cars' full
 * residuals in the race-clock window, AI-driven laps only in learning's AI stage). The session's value: exp of their
 * mean; its variance on the log scale σ_d² / n (the driver's learned scatter, Q1 A) plus the mean of its laps'
 * reference variances (the leave-one-out field's own, E14 test round 2 Q2 a). The base cancels between the two
 * residuals; another driver's factor is this estimator's own entry, held at its prior in learning (R49): no sensitivity.
 */
const burnFactorOwn: OwnOf = (s, mode, read, field, ctx) => {
  const out = new Map<ProfileId, Own>();
  if (s.track === null || s.laps.length === 0) return out;
  // in a run without the track's base no driver observes (`needOf`)
  const base = needOf(mode, read)(s.track, BASE);
  if (base === null) return out;
  const logB = Math.log(base.x);
  const residuals: LapResidual[] = [];
  const of: FuelLap[] = [];
  // each driver's learned factor (as a log), read once; a car's laps come together, so the last driver's is kept at hand
  const logF = new Map<ProfileId, number | null>();
  let lastDriver: ProfileId | undefined;
  let lf: number | null = null;
  for (const l of s.laps) {
    if (l.driver !== lastDriver) {
      lastDriver = l.driver;
      const known = logF.get(l.driver);
      if (known === undefined) {
        const f = positive(field, l.driver, BURN_FACTOR);
        lf = f === undefined ? null : Math.log(f);
        logF.set(l.driver, lf);
      } else lf = known;
    }
    if (lf === null) continue;
    residuals.push({ car: l.car as CarId, lap: l.lap, startAt: l.startAt, residualMs: l.logBurn - logB - lf, clean: true, ai: l.role === 'ai', warmup: false });
    of.push(l);
  }
  const refs = fieldReferences(residuals, FUEL_CONFIG.read({ config: ctx.config } as never).fieldWindowMs, { aiOnly: mode.stage === 'ai' });
  // each driver's laps of the mode's roles against their references, in one pass
  const acc = new Map<ProfileId, { sum: number; fieldVar: number; n: number }>();
  let a: { sum: number; fieldVar: number; n: number } | undefined;
  let aDriver: ProfileId | undefined;
  of.forEach((l, i) => {
    const se = refs.se[i] as number;
    if (refs.n[i] === 0 || !Number.isFinite(se) || !inStage(l.role, mode)) return;
    if (l.driver !== aDriver || a === undefined) {
      aDriver = l.driver;
      a = acc.get(l.driver);
      if (a === undefined) {
        a = { sum: 0, fieldVar: 0, n: 0 };
        acc.set(l.driver, a);
      }
    }
    a.sum += l.logBurn - logB - (refs.refMs[i] as number);
    a.fieldVar += se * se;
    a.n += 1;
  });
  for (const [driver, { sum, fieldVar, n }] of acc) {
    // R84: the driver role's burn noise = the track's field noise × its factor (`driverBurnNoise`)
    const noise = driverBurnNoise(read, s.track, driver);
    if (noise === undefined) {
      // in a run (C3, C62a): no observation of this driver; in learning the chain order guarantees it (`needOf`)
      if (mode.stage === 'all') continue;
      throw new Error(`fuel: no learned burn noise for ${driver} on ${s.track}`);
    }
    const dfs = [read(s.track, FIELD_BURN_NOISE)?.df ?? 0, read(driver, DRIVER_BURN_NOISE)?.df ?? 0];
    const value = Math.exp(sum / n);
    const logVar = (noise.value * noise.value) / n + fieldVar / n;
    out.set(driver, { value, variance: value * value * logVar, df: Math.min(...dfs), moves: [], reads: Object.keys(noise.sensitivities) as ValueRef[] });
  }
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------
// The declarations

type Spec = {
  id: string;
  key: EntryKey;
  type: 'track' | 'driver';
  cls: LapClassKind;
  isolatedBy: string;
  reads: readonly string[];
  /** The reads whose session value an observation reads (R88). */
  levelReads?: readonly string[];
  subtracts?: readonly EntryKey[];
  own: OwnOf;
  /** A zero point the AI stage's profiles shrink toward instead of their population's value (R84). */
  zero?: { id: string; value: number };
  /** Its statistic keeps each lap (the field reference's race-clock window), not only each driver role's sums. */
  perLap?: true;
};

const SPECS: readonly Spec[] = [
  {
    id: ID.baseNoise,
    key: BASE_NOISE,
    type: 'track',
    cls: 'green',
    isolatedBy: "the scatter of a session's green dry laps' log burns (AI-driven in learning, every car's in a run), each net of its driver's learned burn factor (R44), around their own mean; a session with one such lap gives none",
    reads: [],
    subtracts: [BURN_FACTOR],
    own: forTrack((s, mode, read) => scatterOwn(trackLaps(s, mode, read))),
  },
  {
    id: ID.scNoise,
    key: SC_NOISE,
    type: 'track',
    cls: 'sc',
    isolatedBy: "the scatter of a race's dry SC laps' log burns (AI-driven in learning, every car's in a run) around the mixture by each lap's shares at the race's own fitted SC factor, each net of the track's learned base burn, the learned VSC factor and its driver's learned burn factor (R44, user Q11 A); a race with one such lap gives none",
    reads: [],
    subtracts: [BURN_FACTOR, BASE, VSC],
    perLap: true,
    own: forMix('sc', (d) => mixScatterOwn(d)),
  },
  {
    id: ID.vscNoise,
    key: VSC_NOISE,
    type: 'track',
    cls: 'vsc',
    isolatedBy: "the scatter of a race's dry VSC laps' log burns (AI-driven in learning, every car's in a run) around the mixture by each lap's shares at the race's own fitted VSC factor, each net of the track's learned base burn, the learned SC factor and its driver's learned burn factor (R44, user Q11 A); a race with one such lap gives none",
    reads: [],
    subtracts: [BURN_FACTOR, BASE, SC],
    perLap: true,
    own: forMix('vsc', (d) => mixScatterOwn(d)),
  },
  {
    id: ID.fieldBurnNoise,
    key: FIELD_BURN_NOISE,
    type: 'track',
    cls: 'green',
    isolatedBy:
      "the field's burn scatter (R84): each AI role's green dry laps' log burns in a session around their own mean (its log scatter, unbiased on the log scale), pooled over the session's AI roles as the lap-count-weighted mean; a person's laps never enter; a role with one such lap gives none",
    reads: [],
    own: fieldScatter,
  },
  {
    id: ID.driverBurnNoise,
    key: DRIVER_BURN_NOISE,
    type: 'driver',
    cls: 'green',
    isolatedBy: "a driver role's log scatter of its green dry laps' burns in a session around their own mean ÷ the field's burn noise at the session's value (R84, R88); a session with one such lap gives none",
    reads: [ID.fieldBurnNoise],
    levelReads: [ID.fieldBurnNoise],
    own: driverNoiseOwn,
    zero: AI_BURN_NOISE_ZERO,
  },
  {
    id: ID.base,
    key: BASE,
    type: 'track',
    cls: 'green',
    isolatedBy: "the field's burn on green dry laps (lap-classes; AI-driven in learning, every car's in a run; lap 1 from the loaded fuel, the formation lap burns nothing), each net of its driver's learned burn factor (R44), in logs; its variance from the learned scatter",
    reads: [ID.baseNoise],
    subtracts: [BURN_FACTOR],
    own: forTrack((s, mode, read) => burnOwn(trackLaps(s, mode, read), () => needOf(mode, read)(s.track as ProfileId, BASE_NOISE), refOf(s.track as ProfileId, BASE_NOISE))),
  },
  {
    id: ID.sc,
    key: SC,
    type: 'track',
    cls: 'sc',
    isolatedBy: "a race's dry laps with an SC share (lap-classes; AI-driven in learning, every car's in a run), each a mixture by its shares, base · f · (1 − s_sc − s_vsc + s_sc · k_sc + s_vsc · k_vsc), net of the track's learned base burn, the learned VSC factor and its driver's learned burn factor (R44, user Q11 A); the race's k_sc by least squares in logs, its variance from the learned SC scatter",
    reads: [ID.base, ID.scNoise],
    subtracts: [BURN_FACTOR, VSC],
    perLap: true,
    own: forMix('sc', mixBurnAt(SC_NOISE)),
  },
  {
    id: ID.vsc,
    key: VSC,
    type: 'track',
    cls: 'vsc',
    isolatedBy: "a race's dry laps with a VSC share (lap-classes; AI-driven in learning, every car's in a run), each a mixture by its shares, base · f · (1 − s_sc − s_vsc + s_sc · k_sc + s_vsc · k_vsc), net of the track's learned base burn, the learned SC factor and its driver's learned burn factor (R44, user Q11 A); the race's k_vsc by least squares in logs, its variance from the learned VSC scatter",
    reads: [ID.base, ID.vscNoise],
    subtracts: [BURN_FACTOR, SC],
    perLap: true,
    own: forMix('vsc', mixBurnAt(VSC_NOISE)),
  },
  {
    id: ID.burnFactor,
    key: BURN_FACTOR,
    type: 'driver',
    cls: 'green',
    isolatedBy: "a driver role's green dry laps' log burns against the leave-one-out field (fieldReference: the other cars' laps in a race-clock window, each against its full learned prediction, R42, R46, R49), in logs",
    reads: [ID.base, ID.driverBurnNoise, ID.fieldBurnNoise],
    own: burnFactorOwn,
    perLap: true,
  },
];

// ---------------------------------------------------------------------------------------------------------------------
// Numbers: the level's scale is logs for every fuel entry (levelUnit dimensionless)

/** A session's observation on the log scale, or none (a value ≤ 0). */
const onScale = (o: Own): { y: number; v: number } | null => (o.value > 0 ? { y: Math.log(o.value), v: o.variance / (o.value * o.value) } : null);

/** A log-scale mean and sd back in the entry's unit (linearised at the value). */
const offScale = (m: number, sd: number): { value: number; se: number } => {
  const value = Math.exp(m);
  return { value, se: value * sd };
};

const Z95 = 1.959963984540054;
/** A flat prior: the data alone. */
const FLAT = { mean: 0, sd: Number.POSITIVE_INFINITY };

/** A positive value ± spread as a log-normal prior on it. */
const logPrior = (v: DeepReadonly<ProfileValue> | undefined, fallback: { value: number; spread: number }): TauPrior => {
  const value = numberOf(v) ?? fallback.value;
  const spread = v === undefined ? fallback.spread : v.total;
  // numerics only: a log-normal needs a positive sd
  return { logMean: Math.log(value), logSd: Math.max(Math.sqrt(Math.log1p((spread / value) ** 2)), 1e-3) };
};

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
const fromPosterior = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: Math.max((Math.log(p.hi) - Math.log(p.lo)) / (2 * Z95), 1e-6) });

/** A log-normal prior as a τ posterior (no data). */
const asPosterior = (p: TauPrior): TauPosterior => ({ median: Math.exp(p.logMean), lo: Math.exp(p.logMean - Z95 * p.logSd), hi: Math.exp(p.logMean + Z95 * p.logSd) });

/** A fixed τ as a prior (estimateGroup: its levels' τs given). */
const fixedTau = (tau: number): TauPrior => ({ logMean: Math.log(tau), logSd: 1e-6 });

const declaredOf = (key: EntryKey): { value: number; spread: number } => {
  const d: EntryDeclaration | undefined = entryOf(key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`fuel: ${key} has no declared number`);
  return { value: d.declared.value.value, spread: d.declared.spread };
};

/** One session of one profile on the level's scale: `y ± √v`, its age weight and its round. */
type Group = { y: number; v: number; a: number; round: string };

/**
 * The normal nested marginal of one profile's sessions, `y_i = μ + u_round + u_session + e_i`, μ flat and integrated out
 * (as `pooled`'s, at ν = ∞), an age weight `a` multiplying each session's precision: what `profileTaus` grids.
 */
const nestedLogLik = (groups: readonly Group[]): ((lr: number, ls: number) => number) => {
  const rounds = new Map<string, Group[]>();
  for (const g of groups) rounds.set(g.round, [...(rounds.get(g.round) ?? []), g]);
  const byRound = [...rounds.values()].map((gs) => ({ gs, meanA: gs.reduce((s, g) => s + g.a, 0) / gs.length }));
  return (lr, ls) => {
    const tauR2 = Math.exp(2 * lr);
    const tauS2 = Math.exp(2 * ls);
    let logDet = 0;
    let quad = 0;
    let num = 0;
    let prec = 0;
    for (const { gs, meanA } of byRound) {
      const w = tauR2 / meanA;
      let sd = 0;
      let sdy = 0;
      let sdyy = 0;
      for (const g of gs) {
        const v = (g.v + tauS2) / g.a;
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
    return -0.5 * (logDet + Math.log(prec) + quad - (num * num) / prec);
  };
};

/** D9: the degrees of freedom of a value resting on `sessions` (distinct sessions less one, at least one). */
const dfOf = (sessions: readonly SessionRef[]): number => Math.max(1, new Set(sessions.map((r) => `${r.sessionUid}|${r.weekendId}`)).size - 1);

const value = (x: number, total: number, own: number, o: { sensitivities?: Record<ValueRef, number>; sessions?: readonly SessionRef[]; noData?: boolean; ctx: EstimatorCtx }): ProfileValue => ({
  value: known(x, 0),
  total,
  own,
  df: o.sessions === undefined || o.sessions.length === 0 ? 0 : dfOf(o.sessions),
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

// ---------------------------------------------------------------------------------------------------------------------
// The estimate

/** The stages of an estimator: a track estimator's one (AI-driven laps), a driver estimator's AI drivers then persons (the cut). */
type Stage = 'track' | Role;

const POPULATION_OF: Readonly<Record<Stage, ProfileId>> = { track: TRACK_POPULATION, ai: AI_POPULATION, human: DRIVER_DEFAULTS };

/** A learning stage's roles: a track's values learn from AI-driven laps only (the cut, R44, R60). */
const modeOf = (stage: Stage): Mode => ({ stage: stage === 'track' ? 'ai' : stage });

/** Every profile the stage names (data or none), sorted. */
const namedIn = (s: FuelStat, stage: Stage): ProfileId[] => {
  const named = new Set<ProfileId>();
  for (const session of s) {
    if (stage === 'track') {
      if (session.track !== null) named.add(session.track);
    } else for (const r of session.named) if (r.role === stage) named.add(r.profile);
  }
  return [...named].sort();
};

/** One profile's sessions on the level's scale, the refs of the sessions it learned from and the values its observations moved with. */
type ProfileData = { groups: Group[]; sessions: SessionRef[]; reads: Set<ValueRef> };

/** Each profile's data in `s` for one stage. */
function stageData(spec: Spec, s: FuelStat, stage: Stage, read: ReadValue, field: ReadValue, ctx: EstimatorCtx, only?: ProfileId): Map<ProfileId, ProfileData> {
  const data = new Map<ProfileId, ProfileData>();
  const mode = modeOf(stage);
  for (const session of s) {
    if (!(session.weight > 0)) continue;
    if (only !== undefined && (stage === 'track' ? session.track !== only : !session.sums.some((x) => x.driver === only))) continue;
    for (const [profile, own] of spec.own(session, mode, read, field, ctx)) {
      if (only !== undefined && profile !== only) continue;
      const at = onScale(own);
      if (at === null) continue;
      let d = data.get(profile);
      if (d === undefined) {
        d = { groups: [], sessions: [], reads: new Set() };
        data.set(profile, d);
      }
      d.groups.push({ y: at.y, v: at.v, a: session.weight, round: session.round });
      d.sessions.push(session.ref);
      for (const r of own.reads) d.reads.add(r);
    }
  }
  return data;
}

/** One profile's data-only value in the entry's unit from its sessions, its τs given (`perSessionPooled`, design §6). */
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

const tauPriors = (t: { round: TauPosterior; session: TauPosterior }) => ({ round: fromPosterior(t.round), session: fromPosterior(t.session) });

/** The estimate of one stage: the stage's population and every profile it names. */
function estimateStage(spec: Spec, s: FuelStat, stage: Stage, prior: ReadValue, read: ReadValue, field: ReadValue, ctx: EstimatorCtx, out: ProfileValues): void {
  const key = spec.key;
  const nu = ctx.hyper.nu;
  const named = namedIn(s, stage);
  const data = stageData(spec, s, stage, read, field, ctx);
  const pop = POPULATION_OF[stage];
  const neutral = (k: EntryKey) => declaredOf(k);

  // 1. each profile's round and session τ, pulled toward the population's (R61)
  const tauR = logPrior(prior(pop, `${key}.tauRound`), neutral(`${key}.tauRound`));
  const tauS = logPrior(prior(pop, `${key}.tauSession`), neutral(`${key}.tauSession`));
  const spread = logPrior(prior(pop, `${key}.tauSession.tauBetween`), neutral(`${key}.tauSession.tauBetween`));
  const withData = [...data.keys()].sort();
  const taus =
    withData.length === 0
      ? { population: { round: asPosterior(tauR), session: asPosterior(tauS) }, spread: asPosterior(spread), byProfile: {} as Record<ProfileId, { round: TauPosterior; session: TauPosterior }> }
      : profileTaus(
          withData.map((id) => ({ id, logLik: nestedLogLik((data.get(id) as ProfileData).groups) })),
          { round: tauR, session: tauS },
          spread,
        );
  const tausOf = (id: ProfileId) => taus.byProfile[id] ?? taus.population;

  // 2. each profile's data-only value; the between spread and the population's value from them (the population a root)
  const own = new Map<ProfileId, { value: number; se: number }>();
  for (const id of withData) own.set(id, ownValue((data.get(id) as ProfileData).groups, tauPriors(tausOf(id)), nu));
  const tbPrior = logPrior(prior(pop, `${key}.tauBetween`), neutral(`${key}.tauBetween`));
  const groups = withData.map((id) => ({ y: (own.get(id) as { value: number }).value, v: (own.get(id) as { se: number }).se ** 2 }));
  const tbPost: TauPosterior = groups.length === 0 ? asPosterior(tbPrior) : tauPosterior(groups, tbPrior, 401, nu);
  const tb = tbPost.median;
  const root = declaredOf(key);
  const population = (() => {
    if (groups.length === 0) return { value: root.value, sd: root.spread };
    let sw = 0;
    let swy = 0;
    for (const g of groups) {
      const w = 1 / (g.v + tb * tb);
      sw += w;
      swy += w * g.y;
    }
    const r = shrink(swy / sw, 1 / Math.sqrt(sw), root.value, root.spread);
    return { value: r.value, sd: r.spread };
  })();
  const popRef = refOf(pop, key);
  const popSessions = withData.flatMap((id) => (data.get(id) as ProfileData).sessions);
  out[pop] = {
    ...out[pop],
    [key]: value(population.value, population.sd, population.sd, { ctx, sessions: popSessions, ...(groups.length === 0 && { noData: true }) }),
    [`${key}.tauRound`]: tauValue(taus.population.round, ctx),
    [`${key}.tauSession`]: tauValue(taus.population.session, ctx),
    [`${key}.tauBetween`]: tauValue(tbPost, ctx),
    [`${key}.tauRound.tauBetween`]: tauValue(taus.spread, ctx),
    [`${key}.tauSession.tauBetween`]: tauValue(taus.spread, ctx),
  };

  // 3. each profile pulled toward its parent, the population or a zero point (R65, R84); without data exactly its parent
  // ± its between spread (C86)
  const zero = stage === 'ai' ? spec.zero : undefined;
  const pulled = (o: { value: number; se: number }, mean: number) => tShrink(o, { mean: zero?.value ?? mean, tauBetween: tb }, nu);
  for (const id of named) {
    const t = taus.byProfile[id];
    // a profile without data: its population's τs widened by the spread of log τ between profiles (R61, C86)
    const levelTaus =
      t === undefined
        ? {
            [`${key}.tauRound`]: noDataTauValue(taus.population.round, taus.spread, ctx, refOf(pop, `${key}.tauRound`)),
            [`${key}.tauSession`]: noDataTauValue(taus.population.session, taus.spread, ctx, refOf(pop, `${key}.tauSession`)),
          }
        : { [`${key}.tauRound`]: tauValue(t.round, ctx), [`${key}.tauSession`]: tauValue(t.session, ctx) };
    const o = own.get(id);
    if (o === undefined) {
      const none =
        zero === undefined
          ? value(population.value, Math.hypot(tb, population.sd), tb, { ctx, sensitivities: { [popRef]: 1 }, noData: true })
          : value(zero.value, tb, tb, { ctx, noData: true });
      out[id] = { ...out[id], [key]: none, ...levelTaus };
      continue;
    }
    const d = data.get(id) as ProfileData;
    const p = pulled(o, population.value);
    // the sensitivities (math §8.1, R18): the one helper's secants over the read's own spread within its range; a zero
    // point (exact) has none
    const sensitivities: Record<ValueRef, number> = {};
    const scale = scaleOf(declarationOf(key), p.value);
    if (zero === undefined) sensitivities[popRef] = secantOf((by) => pulled(o, population.value + by).value, population.value, population.sd, key, p.value, scale);
    let readVar = 0;
    for (const ref of [...d.reads].sort()) {
      const [profile, rk] = [ref.slice(0, ref.indexOf('|')), ref.slice(ref.indexOf('|') + 1)];
      const rv = read(profile, rk);
      const x = numberOf(rv);
      if (rv === undefined || x === undefined) continue;
      const at = (by: number): number => {
        const moved: ReadValue = (pp, kk, at) => (pp === profile && kk === rk ? { ...rv, value: known(x + by, 0) } : read(pp, kk, at));
        const again = stageData(spec, s, stage, moved, field, ctx, id).get(id);
        if (again === undefined) return p.value;
        return pulled(ownValue(again.groups, tauPriors(tausOf(id)), nu), population.value).value;
      };
      const sens = secantOf(at, x, rv.own, rk, p.value, scale);
      if (sens === 0) continue;
      sensitivities[ref] = sens;
      readVar += (sens * rv.total) ** 2;
    }
    const total = Math.sqrt(p.sd * p.sd + ((sensitivities[popRef] ?? 0) * population.sd) ** 2 + readVar);
    out[id] = { ...out[id], [key]: value(p.value, total, p.sd, { ctx, sensitivities, sessions: d.sessions }), ...levelTaus };
  }
}

/** The stages of `spec` in order: a driver estimator's persons after the AI drivers, reading the AI stage's factors (the cut). */
const stagesOf = (spec: Spec): readonly Stage[] => (spec.type === 'track' ? ['track'] : ['ai', 'human']);

/**
 * The field's burn factors a driver stage reads: the prior's in the AI stage; the AI stage's own in the persons', fixed
 * as the stage starts (R44, R49): a person's value written during the stage moves no other person's field, so each
 * person's secants pass through the value it was estimated at (math §8.1).
 */
const fieldFor = (stage: Stage, prior: ReadValue, out: ProfileValues): ReadValue => {
  if (stage !== 'human') return prior;
  const fixed: ProfileValues = { ...out };
  return (p, k) => fixed[p]?.[k] ?? prior(p, k);
};

/** `read` with `profile`'s value of `key` moved by `by` (a read value's secant point). */
const movedRead =
  (read: ReadValue, profile: ProfileId, key: EntryKey, by: number): ReadValue =>
  (p, k, session) => {
    const v = read(p, k, session);
    if (p !== profile || k !== key || v === undefined || !v.value.known) return v;
    return { ...v, value: known(v.value.value + by, v.value.at) };
  };

/**
 * A run's observations of one session (`base`, `spec.own` in a run) with their sensitivities (math §8.1, R18): to each
 * value an observation moves with (`moves`) the one helper's secant over that value's own spread within its range (C43),
 * the session's observations again at the read's two points (one pass per point, shared by every observation moving
 * with it). A secant one of whose points gives no observation of the profile is none; a zero one is left out.
 */
function observedSecants(spec: Spec, session: SessionFuel, read: ReadValue, ctx: EstimatorCtx, base: ReadonlyMap<ProfileId, Own>): Map<ProfileId, Record<ValueRef, number>> {
  const out = new Map<ProfileId, Record<ValueRef, number>>();
  const refs = new Set<ValueRef>();
  for (const own of base.values()) for (const r of own.moves) refs.add(r);
  for (const r of [...refs].sort()) {
    const at = r.indexOf('|');
    const [rp, rk] = [r.slice(0, at), r.slice(at + 1)];
    const rv = read(rp, rk);
    const x = numberOf(rv);
    if (rv === undefined || x === undefined) continue;
    const passes = new Map<number, ReadonlyMap<ProfileId, Own>>();
    const valueAt = (by: number, profile: ProfileId): number => {
      let pass = passes.get(by);
      if (pass === undefined) {
        const moved = movedRead(read, rp, rk, by);
        pass = spec.own(session, { stage: 'all' }, moved, moved, ctx);
        passes.set(by, pass);
      }
      return pass.get(profile)?.value ?? Number.NaN;
    };
    for (const [profile, own] of base) {
      if (!own.moves.includes(r)) continue;
      const d = secantOf((by) => valueAt(by, profile), x, rv.own, rk, own.value, scaleOf(declarationOf(spec.key), own.value));
      if (d === 0 || !Number.isFinite(d)) continue;
      const sens = out.get(profile) ?? {};
      sens[r] = d;
      out.set(profile, sens);
    }
  }
  return out;
}

/** The estimator of `spec` (C62a): parents per entry-keys §3; every population a root on its declared default. */
function fuelEstimator(spec: Spec): Estimator<FuelStat> {
  const key = spec.key;
  const teaches = entryOf(key)?.teaches ?? [];
  const parents =
    spec.type === 'track'
      ? { [key]: { track: { profile: TRACK_POPULATION, key }, trackPopulation: null } }
      : {
          [key]: {
            aiDriver: spec.zero === undefined ? { profile: AI_POPULATION, key } : { zeroPoint: spec.zero.id },
            person: { profile: DRIVER_DEFAULTS, key },
            aiPopulation: null,
            driverDefaults: null,
          },
        };
  const perSetting = (entryOf(key)?.conditions ?? []).includes('raceLength');
  return {
    id: spec.id,
    unit: 'fuel',
    entries: [key],
    isolatedBy: spec.isolatedBy,
    reads: spec.reads,
    ...(spec.levelReads !== undefined && { levelReads: spec.levelReads }),
    ...(spec.subtracts !== undefined && { subtracts: spec.subtracts }),
    kind: 'quick',
    version: VERSION,
    parents,
    measure: (slice, ctx) => measureFuel(slice, ctx, spec.cls, teaches, spec.perLap === true),
    empty: [],
    combine,
    subtract,
    discount,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      for (const stage of stagesOf(spec)) estimateStage(spec, s, stage, prior, read, fieldFor(stage, prior, out), ctx, out);
      return out;
    },
    fromValue: () => [],
    observe: (s, read, ctx) => {
      const values: Record<ValueRef, Observation> = {};
      for (const session of s) {
        const base = spec.own(session, { stage: 'all' }, read, read, ctx);
        const secants = observedSecants(spec, session, read, ctx, base);
        for (const [profile, own] of base) {
          values[refOf(profile, key)] = { kind: 'normal', value: own.value, variance: own.variance, df: own.df, sensitivities: secants.get(profile) ?? {} };
        }
      }
      return { values, blocks: [] };
    },
    // R68: one setting group's data-only value per profile (flat prior, no parent, no pull), its levels' τs given
    ...(perSetting && {
      estimateGroup: (s: FuelStat, read: ReadValue, taus: Record<ValueRef, { round: number; session: number }>, ctx: EstimatorCtx) => {
        const values: Record<ValueRef, { value: number; se: number }> = {};
        const out: ProfileValues = {};
        for (const stage of stagesOf(spec)) {
          for (const [profile, d] of stageData(spec, s, stage, read, fieldFor(stage, read, out), ctx)) {
            const t = taus[refOf(profile, key)];
            if (t === undefined) continue;
            values[refOf(profile, key)] = ownValue(d.groups, { round: fixedTau(t.round), session: fixedTau(t.session) }, ctx.hyper.nu);
          }
        }
        return { values, blocks: [], rates: {} };
      },
    }),
  };
}

/** The unit's estimators, one per entry (C62a), in chain order: the four scatters first, then the base, then what reads it. */
export const FUEL_ESTIMATORS: readonly Estimator<unknown>[] = SPECS.map((spec) => fuelEstimator(spec) as Estimator<unknown>);

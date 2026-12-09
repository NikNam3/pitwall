// The toy world of the chain runner's tests (race model Plan 2 Task M7a; C84: synthetic sessions only, no data dir, no
// profile file, no storage). Stored slices built by hand (`toySession`), entry declarations with their generated spreads
// (`withTau`, P1's generator), their declared defaults (`declaredOf`, the bridge's `declaredValue`), and toy estimators
// whose every call is logged (`ToyLog`), so a test can see what the runner handed each estimator: which sessions, which
// age weight, which values its reads gave.
//
// A toy session's laps carry the toy's samples in `lapTimeMs` (and an input `x` in `tyreAgeAtStart`); lap `j` of slot
// `s` completes on frame `1000·(j + 1) + s`. A slot's role frames (`SessionSlice.roleFrames`, C62c: the frames the
// association gives each role) say which laps its AI and its human drove; a toy counts a lap only where a role frame of
// its slot covers it, so a slice the runner hands a stage with only that stage's role frames is all a toy sees.
import { carId, known, unknown, type ActualCompound, type EntryDeclaration, type EntryKey, type FrameNumber, type LearnHyper, type ProfileId, type ProfileKind, type ProfileValue, type RaceLength, type SessionKind, type SessionRef, type ValueRef, type WeatherRecord } from '@pitwall/domain';
import { LEARN_HYPER_DEFAULTS, profileKindOf } from '@pitwall/domain';
import { dryLap } from '@pitwall/analysis';
import type { DeepReadonly, Estimator, EstimatorCtx, EstimatorId, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { withTau } from '../../../../../packages/analysis/src/shared/entries/tau.ts';
import { dropTail } from '../../../../../packages/analysis/src/shared/estimation/matrix.ts';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { heldName } from '../../../src/profiles/check/held-out.ts';
import { declaredValue, holds } from '../../../src/profiles/defaults.ts';
import { compoundCode } from '../../../src/profiles/basis/slots-association.ts';
import type { ChainInput, StatsCache } from '../../../src/profiles/learn/chain.ts';
import type { StoredSlice } from '../../../src/profiles/slices.ts';
import { history, lap } from '../../storage/records.ts';
import { RATINGS, trackFiles } from '../support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The world

export const TRACK: ProfileId = 'track:3';
export const AI: readonly ProfileId[] = ['driver:ai:1', 'driver:ai:2', 'driver:ai:3'];
export const PERSON: ProfileId = 'driver:person:p';
export const CARS: readonly ProfileId[] = ['car:0', 'car:1', 'car:2', 'car:3'];
export const AI_POP: ProfileId = 'driver:ai-population';

/** The newest session's start: every toy session's age is counted back from it (R26). */
export const NEWEST = '2026-11-01T12:00:00.000Z';
const DAY_MS = 86_400_000;

export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** A value's ref. */
export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** A known number, failing the test on an unknown. */
export const num = (v: { value: { known: boolean; value?: number } } | undefined): number => {
  if (v === undefined) throw new Error('expected a value, got none');
  if (!v.value.known) throw new Error('expected a known value');
  return v.value.value as number;
};

// ---------------------------------------------------------------------------------------------------------------------
// Sessions

/** One lap's sample `y` (its `lapTimeMs`), its input `x` (its `tyreAgeAtStart`) and its compound. */
export type ToyLap = number | { y: number; x?: number; compound?: ActualCompound };

/** One car slot: its car's profile, the AI driver and the person its roles name, and from which lap its human drives (a handover; default: an AI or a person throughout). */
export type ToySlot = { car?: ProfileId; ai?: ProfileId | null; human?: ProfileId | null; humanFrom?: number; laps: readonly ToyLap[] };

export type ToySessionSpec = {
  uid: number;
  weekend?: string;
  /** The slice's round (C62: never a weekend id). Default `r<uid>`. */
  round?: string;
  open?: boolean;
  kind?: SessionKind;
  /** Days before `NEWEST`. */
  daysOld?: number;
  raceLength?: RaceLength | 'unknown';
  equalCars?: boolean;
  track?: ProfileId;
  gameVersion?: string | null;
  /** From this lap index on, light rain (one weather record just before it); before it clear. */
  rainFromLap?: number;
  slots: readonly ToySlot[];
};

export const frameOf = (lapIndex: number, slot: number): number => 1000 * (lapIndex + 1) + slot;

export const sessionRef = (uid: number, weekend = 'w1'): SessionRef => ({ sessionUid: String(1000 + uid), weekendId: weekend });

/** A stored slice as `readStoredSlices` gives one (M12's `StoredSlice`). */
export function toySession(spec: ToySessionSpec): StoredSlice {
  const r = sessionRef(spec.uid, spec.weekend ?? 'w1');
  const laps = spec.slots.flatMap((s, slot) =>
    s.laps.map((l, j) => {
      const o = typeof l === 'number' ? { y: l } : l;
      const frame = frameOf(j, slot);
      return lap(slot, j + 1, {
        lapTimeMs: o.y,
        tyreAgeAtStart: o.x ?? 0,
        frame: frame as FrameNumber,
        completedAt: frame * 10,
        ...(o.compound !== undefined && { actualCompound: o.compound }),
      });
    }),
  );
  const weather: WeatherRecord[] = [{ frame: 0 as FrameNumber, at: 0, weather: known('clear', 0), trackTempC: known(30, 0), airTempC: known(20, 0) }];
  if (spec.rainFromLap !== undefined) {
    const frame = frameOf(spec.rainFromLap, 0) - 1;
    weather.push({ frame: frame as FrameNumber, at: frame * 10, weather: known('lightRain', 0), trackTempC: known(25, 0), airTempC: known(18, 0) });
  }
  const codes = [...new Set(laps.map((l) => compoundCode(l.actualCompound)).filter((c): c is number => c !== undefined))];
  // A slot with an AI (`ai` given, even null: an AI no profile names) drives AI frames, up to `humanFrom` if given; a
  // slot with a human (`human` given, null: unassigned) or a handover drives human frames from `humanFrom` (else from 0).
  const roleFrames = spec.slots.map((s, slot) => {
    const handover = s.humanFrom === undefined ? undefined : (frameOf(s.humanFrom, 0) as FrameNumber);
    const ai = s.ai === undefined ? [] : [handover === undefined ? { from: 0 as FrameNumber } : { from: 0 as FrameNumber, to: handover }];
    const human = s.human === undefined && handover === undefined ? [] : [{ from: handover ?? (0 as FrameNumber) }];
    return { car: carId(slot), ai, human };
  });
  const slice: SessionSlice = {
    ref: r,
    round: r.weekendId,
    feedCar: carId(0),
    kind: spec.kind ?? 'race',
    startedAt: new Date(Date.parse(NEWEST) - (spec.daysOld ?? 0) * DAY_MS).toISOString(),
    projection: history({ laps, weather }),
    settings: {
      aiDifficulty: known(90, 0),
      equalCars: known(spec.equalCars ?? false, 0),
      totalLaps: unknown('notApplicable'),
      raceLength: spec.raceLength ?? 'full',
    },
    track: unknown('notApplicable'),
    association: {
      track: spec.track ?? TRACK,
      car: spec.slots.map((s, slot) => s.car ?? CARS[slot] ?? null),
      tyre: Object.fromEntries(codes.map((c) => [c, `tyre:${c}`])),
      aiDriver: spec.slots.map((s) => s.ai ?? null),
      humanDriver: spec.slots.map((s) => s.human ?? null),
    },
    gameVersion: spec.gameVersion === undefined ? '25.1' : spec.gameVersion,
    roleFrames,
  };
  return { ref: r, slice: slice as DeepReadonly<SessionSlice>, round: spec.round ?? `r${spec.uid}`, open: spec.open ?? false, gameVersion: slice.gameVersion };
}

/** Laps of one value each (`n` laps at `y`, a small deterministic wobble of ± `wobble`). */
export const laps = (n: number, y: number, wobble = 0): number[] => Array.from({ length: n }, (_, j) => y + wobble * Math.sin(1.7 * j + 0.3 * y));

/** Three AI cars (AI drivers 1–3 in cars 0–2) and, optionally, a person in car 3, each with `perCar` laps around `base`. */
export function field(o: { perCar?: number; base?: number; offsets?: readonly number[]; person?: number | null; wobble?: number } = {}): ToySlot[] {
  const perCar = o.perCar ?? 6;
  const base = o.base ?? 1000;
  const slots: ToySlot[] = AI.map((ai, slot) => ({ ai, laps: laps(perCar, base + (o.offsets?.[slot] ?? 0), o.wobble ?? 3) }));
  if (o.person !== undefined && o.person !== null) slots.push({ human: PERSON, laps: laps(perCar, o.person, o.wobble ?? 3) });
  return slots;
}

// ---------------------------------------------------------------------------------------------------------------------
// Entries and their declared defaults

/** A toy entry declaration (its estimator id `estimator`). Driver entries act on both kinds of frames unless `frames` says otherwise. */
export function entry(
  key: EntryKey,
  type: EntryDeclaration['type'],
  o: {
    estimator: EstimatorId;
    kind?: EntryDeclaration['kind'];
    value?: number;
    spread?: number;
    holder?: ProfileId;
    frames?: 'ai' | 'human' | 'both';
    teaches?: readonly SessionKind[];
    conditions?: EntryDeclaration['conditions'];
    between?: boolean;
    unit?: EntryDeclaration['unit'];
    /** Its range (default ± 400): the generated spreads' declared priors are a quarter of half of it (P1's generator). */
    range?: readonly [number, number];
  },
): EntryDeclaration {
  return {
    key,
    type,
    owner: 'toy',
    estimator: o.estimator,
    unit: o.unit ?? 'ms',
    range: o.range ?? [-400, 400],
    scope: o.holder === undefined ? 'each' : 'population',
    ...(o.holder !== undefined && { holder: o.holder }),
    ...(type === 'driver' && { frames: o.frames ?? 'both' }),
    declared: { value: known(o.value ?? 0, 0), spread: o.spread ?? 1e4, from: { kind: 'neutral', note: 'toy' } },
    kind: o.kind ?? 3,
    between: o.between ?? false,
    teaches: o.teaches ?? ['practice', 'qualifying', 'race'],
    conditions: o.conditions ?? [],
  };
}

/** The entries with every generated spread (P1's generator: τs of kind 1, `<key>#<rl>` and `raceLengthBetween` of a per-setting entry). */
export const withGenerated = (entries: readonly EntryDeclaration[]): readonly EntryDeclaration[] => withTau(entries);

/**
 * Every value's declared default as the bridge declares it (`declaredValue` where the entry holds, `holds`), with
 * `override` replacing single values (a generated τ's neutral default made a test's planted τ).
 */
export function declaredOf(entries: readonly EntryDeclaration[], override: Readonly<Record<ValueRef, ProfileValue>> = {}): ReadValue {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const sources = { tracks: trackFiles(), ratings: RATINGS }; // once per reader, not per read (CTSLOW)
  return (profile, key) => {
    const o = override[ref(profile, key)];
    if (o !== undefined) return o;
    const e = byKey.get(key);
    if (e === undefined || !holds(e, profile)) return undefined;
    return declaredValue(e, profile, sources);
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The toy estimators and their log

/** One profile's moments in one session: n, Σy, Σx, Σx², Σxy. */
export type Cell = { n: number; sy: number; sx: number; sxx: number; sxy: number };
/** One session's statistic: its name (`heldName`), its setting, its age weight (1 until `discount`), whether its slice held human frames, its cells by profile. */
export type ToySession = { name: string; ref: SessionRef; rl:RaceLength | 'unknown'; w: number; human: boolean; cells: Readonly<Record<ProfileId, Cell>> };
/** The toys' statistic: one entry per session (a pooled-sessions family: combine concatenates, subtract drops, discount scales each weight). */
export type ToyStat = readonly ToySession[];

/** A value read through `prior` or `read`, as the runner's function returned it; `session`: the session the read named (its `heldName`), if any. */
export type Read = { profile: ProfileId; key: EntryKey; value: ProfileValue | undefined; session?: string };

/**
 * A read that may name a session (E10 Q2 c; requested change to `ReadValue`): in learning, the read the chain hands
 * `estimate` gives, for a value of one of the estimator's `levelReads`, that session's session value when the call names
 * a session, else the learned value; every other read's learned value either way.
 */
export type SessionReadValue = (profile: ProfileId, key: EntryKey, session?: DeepReadonly<SessionRef>) => ProfileValue | undefined;
export type ToyCall =
  | { est: EstimatorId; fn: 'measure'; session: string; human: boolean }
  | { est: EstimatorId; fn: 'discount'; session: string; human: boolean; factor: number }
  | { est: EstimatorId; fn: 'estimate'; sessions: string[]; human: boolean; prior: Read[]; read: Read[] }
  | { est: EstimatorId; fn: 'observe'; sessions: string[]; human: boolean; read: Read[] }
  | { est: EstimatorId; fn: 'estimateGroup'; sessions: string[]; rl: (RaceLength | 'unknown')[]; read: Read[]; taus: Record<ValueRef, { round: number; session: number }>; out: Record<ValueRef, { value: number; se: number }> };
export type ToyLog = ToyCall[];

/** Who a toy's value is about: the lap's driver role's profile, its car's, the track's, its compound's, or the AI driver population (every driven lap). */
export type Who = 'driver' | 'car' | 'track' | 'tyre' | 'aiPopulation';

export type ToyOptions = {
  id: EstimatorId;
  key: EntryKey;
  who: Who;
  log: ToyLog;
  reads?: readonly EstimatorId[];
  levelReads?: readonly EstimatorId[];
  subtracts?: readonly EntryKey[];
  version?: number;
  /** The per-lap noise σ of the samples (known). */
  sigma?: number;
  /** What each profile's samples are reduced by, from the values `read` gives (logged); per session, its setting and the session itself given. */
  minus?: (read: SessionReadValue, profile: ProfileId, rl: RaceLength | 'unknown', session: DeepReadonly<SessionRef>) => number;
  /** The parent of `profile`'s value (default: AI drivers the AI driver population, persons driver defaults, every other profile its own declared default, a root). */
  parentOf?: (profile: ProfileId) => { profile: ProfileId; key: EntryKey };
  /** `identity`: an unweighted value's estimator (R16: track, car and tyre values). */
  discount?: 'weight' | 'identity';
  /**
   * `tail`: `subtract` removes only the statistic's last entries, through the shared `dropTail` (as `pooled` and
   * `robust`, and the real units' list statistics: the spec's property is only `subtract(combine(a, b), b) = a`, math
   * :460, C86); it throws on entries the statistic does not end with. Default `anywhere`: it drops the named sessions
   * wherever they are.
   */
  subtract?: 'anywhere' | 'tail';
  /** A slope toy: its value is the slope of y on x (centred), its parent the prior of the slope; with x never varied the posterior is the prior. */
  slope?: boolean;
  /** A slick value: only laps L1's `dryLap` calls dry, over the slice's weather list (R19, R23). */
  dryOnly?: boolean;
  /** An `estimateGroup` (R68): each profile's data-only mean ± σ/√N, the τs it is given added per session (kind 1). */
  perSetting?: boolean;
  /** Also estimate `<key>.tauRound` and `<key>.tauSession` per profile, from the spread of its session means (τs learned inside `estimate`, R61). */
  ownTau?: boolean;
  /** Where its `levelReads`' session values are read (R88; run5 revision §1): `'roundPush'`, race mode's, at its round's push sessions. */
  levelsAt?: 'roundPush';
  /** Its declared parents of `key` per kind of profile (default none declared: the toy's `parentOf` alone). */
  parents?: Estimator<ToyStat>['parents'][EntryKey];
};

const PARENT_OF_KIND: Partial<Record<ProfileKind, ProfileId>> = { aiDriver: AI_POP, person: 'driver:defaults' };

/** Wraps `read` so every value it gives is logged, with the session a read named. */
const logged =
  (read: ReadValue, into: Read[]): SessionReadValue =>
  (profile, key, session) => {
    const value = session === undefined ? read(profile, key) : (read as SessionReadValue)(profile, key, session);
    into.push({ profile, key, value, ...(session !== undefined && { session: heldName(session) }) });
    return value;
  };

const isIn = (frame: number, ranges: readonly { from: number; to?: number }[]): boolean => ranges.some((r) => frame >= r.from && (r.to === undefined || frame < r.to));

/** The profile a lap of `slot` counts for, or none (no role frame covers it, or its role names none). */
function profileOfLap(slice: DeepReadonly<SessionSlice>, who: Who, slot: number, frame: number, compound: ActualCompound): ProfileId | null {
  const frames = slice.roleFrames.find((r) => (r.car as number) === slot);
  if (frames === undefined) return null;
  const role = isIn(frame, frames.ai) ? 'ai' : isIn(frame, frames.human) ? 'human' : null;
  if (role === null) return null;
  switch (who) {
    case 'driver':
      return (role === 'ai' ? slice.association.aiDriver[slot] : slice.association.humanDriver[slot]) ?? null;
    case 'car':
      return slice.association.car[slot] ?? null;
    case 'track':
      return slice.association.track;
    case 'tyre': {
      const code = compoundCode(compound);
      return code === undefined ? null : (slice.association.tyre[code] ?? null);
    }
    case 'aiPopulation':
      return AI_POP;
  }
}

const emptyCell = (): Cell => ({ n: 0, sy: 0, sx: 0, sxx: 0, sxy: 0 });

/** A toy estimator of one entry `key`: per profile a normal mean (or a slope) with known noise, shrunk toward its parent's declared value. */
export function toy(o: ToyOptions): Estimator<ToyStat> {
  const sigma = o.sigma ?? 10;
  const parentOf = o.parentOf ?? ((p: ProfileId) => ({ profile: PARENT_OF_KIND[profileKindOf(p)] ?? p, key: o.key }));
  const names = (s: ToyStat): string[] => s.map((x) => x.name);
  const anyHuman = (s: ToyStat): boolean => s.some((x) => x.human);
  const profilesOf = (s: ToyStat): ProfileId[] => [...new Set(s.flatMap((x) => Object.keys(x.cells)))].sort();

  /** Per profile, weighted: N, the mean of (y − minus) and, for a slope, the centred x moments. */
  const pooledOf = (s: ToyStat, p: ProfileId, read: SessionReadValue) => {
    let N = 0;
    let Y = 0;
    let X = 0;
    let XX = 0;
    let XY = 0;
    for (const x of s) {
      const c = x.cells[p];
      if (c === undefined || c.n === 0) continue;
      const m = o.minus?.(read, p, x.rl, x.ref) ?? 0;
      N += x.w * c.n;
      Y += x.w * (c.sy - m * c.n);
      X += x.w * c.sx;
      XX += x.w * c.sxx;
      XY += x.w * (c.sxy - m * c.sx);
    }
    return { N, Y, X, XX, XY };
  };

  const estimateOne = (s: ToyStat, p: ProfileId, prior: ReadValue, read: SessionReadValue): ProfileValue | undefined => {
    const { N, Y, X, XX, XY } = pooledOf(s, p, read);
    if (!(N > 0)) return undefined;
    const parent = parentOf(p);
    const pr = prior(parent.profile, parent.key);
    const mu = pr !== undefined && pr.value.known ? pr.value.value : 0;
    const V = pr === undefined ? 1e8 : Math.max(pr.total, 1e-9) ** 2;
    if (o.slope === true) {
      const sxx = XX - (X * X) / N;
      const sxy = XY - (X * Y) / N;
      const precision = 1 / V + sxx / sigma ** 2;
      const value = (mu / V + sxy / sigma ** 2) / precision;
      return pv(value, 1 / Math.sqrt(precision));
    }
    const precision = 1 / V + N / sigma ** 2;
    const value = (mu / V + Y / sigma ** 2) / precision;
    return pv(value, 1 / Math.sqrt(precision));
  };

  const e: Estimator<ToyStat> = {
    id: o.id,
    unit: 'toy',
    entries: [o.key],
    isolatedBy: 'the toy\'s own samples',
    reads: o.reads ?? [],
    ...(o.levelReads !== undefined && { levelReads: o.levelReads }),
    ...(o.subtracts !== undefined && { subtracts: o.subtracts }),
    ...(o.levelsAt !== undefined && { levelsAt: o.levelsAt }),
    kind: 'quick',
    version: o.version ?? 1,
    parents: { [o.key]: o.parents ?? {} },
    measure: (slice) => {
      const cells: Record<ProfileId, Cell> = {};
      for (const l of slice.projection.laps) {
        const slot = l.carId as number;
        if (o.dryOnly === true && !dryLap(l, slice.projection.weather, { history: slice.projection })) continue;
        const p = profileOfLap(slice, o.who, slot, l.frame as number, l.actualCompound);
        if (p === null) continue;
        const c = (cells[p] ??= emptyCell());
        const y = l.lapTimeMs as number;
        const x = l.tyreAgeAtStart;
        c.n += 1;
        c.sy += y;
        c.sx += x;
        c.sxx += x * x;
        c.sxy += x * y;
      }
      const human = slice.roleFrames.some((r) => r.human.length > 0);
      const name = heldName(slice.ref);
      o.log.push({ est: o.id, fn: 'measure', session: name, human });
      return [{ name, ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId }, rl: slice.settings.raceLength, w: 1, human, cells }];
    },
    empty: [],
    combine: (a, b) => [...a, ...b],
    subtract: (a, b) => {
      if (o.subtract === 'tail') return dropTail(a, b);
      const drop = new Map<string, number>();
      for (const x of b) drop.set(x.name, (drop.get(x.name) ?? 0) + 1);
      return a.filter((x) => {
        const left = drop.get(x.name) ?? 0;
        if (left === 0) return true;
        drop.set(x.name, left - 1);
        return false;
      });
    },
    discount: (s, factor) => {
      for (const x of s) o.log.push({ est: o.id, fn: 'discount', session: x.name, human: x.human, factor });
      return o.discount === 'identity' ? s : s.map((x) => ({ ...x, w: x.w * factor }));
    },
    estimate: (s, prior, read) => {
      const priorReads: Read[] = [];
      const reads: Read[] = [];
      const pr = logged(prior, priorReads);
      const rd = logged(read, reads);
      const out: ProfileValues = {};
      for (const p of profilesOf(s)) {
        const v = estimateOne(s, p, pr, rd);
        if (v === undefined) continue;
        out[p] = { [o.key]: v };
        if (o.ownTau === true) {
          const means = s.flatMap((x) => (x.cells[p] === undefined || x.cells[p].n === 0 ? [] : [x.cells[p].sy / x.cells[p].n]));
          const mean = means.reduce((a, b) => a + b, 0) / Math.max(means.length, 1);
          const tau = Math.sqrt(means.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(means.length, 1)) + 1;
          out[p][`${o.key}.tauRound`] = pv(tau, tau / 2);
          out[p][`${o.key}.tauSession`] = pv(tau, tau / 2);
        }
      }
      o.log.push({ est: o.id, fn: 'estimate', sessions: names(s), human: anyHuman(s), prior: priorReads, read: reads });
      return out;
    },
    fromValue: () => [],
    observe: (s, read) => {
      const reads: Read[] = [];
      const rd = logged(read, reads);
      const values: Record<ValueRef, Observation> = {};
      for (const p of profilesOf(s)) {
        const { N, Y } = pooledOf(s, p, rd);
        if (!(N > 0)) continue;
        values[ref(p, o.key)] = { kind: 'normal', value: Y / N, variance: sigma ** 2 / N, df: Math.max(N - 1, 1), sensitivities: {} };
      }
      o.log.push({ est: o.id, fn: 'observe', sessions: names(s), human: anyHuman(s), read: reads });
      return { values, blocks: [] };
    },
  };
  if (o.perSetting === true) {
    e.estimateGroup = (s, read, taus) => {
      const reads: Read[] = [];
      const rd = logged(read, reads);
      const out: Record<ValueRef, { value: number; se: number }> = {};
      for (const p of profilesOf(s)) {
        const { N, Y } = pooledOf(s, p, rd);
        if (!(N > 0)) continue;
        const k = s.filter((x) => (x.cells[p]?.n ?? 0) > 0).length;
        const t = taus[ref(p, o.key)];
        const levels = t === undefined ? 0 : (t.round ** 2 + t.session ** 2) / k;
        out[ref(p, o.key)] = { value: Y / N, se: Math.sqrt(sigma ** 2 / N + levels) };
      }
      o.log.push({ est: o.id, fn: 'estimateGroup', sessions: names(s), rl: s.map((x) => x.rl), read: reads, taus: { ...taus }, out });
      return { values: out, blocks: [], rates: {} };
    };
  }
  return e;
}

// ---------------------------------------------------------------------------------------------------------------------
// A count toy (R43, R68): events over laps on the track

/** One session's counts per track: its name, its setting, its age weight (1 until `discount`), its events and exposure. */
export type RateToySession = { name: string; rl: RaceLength | 'unknown'; w: number; profile: ProfileId; events: number; exposure: number };
export type RateToyStat = readonly RateToySession[];
export type RateToyCall =
  | { fn: 'measure'; session: string }
  | { fn: 'estimateGroup'; sessions: string[]; rl: (RaceLength | 'unknown')[]; taus: Record<ValueRef, { round: number; session: number }>; rates: Record<ValueRef, { events: number; exposure: number; weight: number }[]> };

/**
 * A per-setting rate toy of `key` (a track's events per lap): each lap the track's driven laps hold is one lap of
 * exposure, an event where its sample `y` is 1. Every session records its track, with no lap an exposure of 0 (as
 * `race-hazard` records a race that teaches nothing). `estimateGroup` returns each session's counts (`rates`), the
 * rate form `settingPoolRate` pools; `observe` the session's counts.
 */
export function rateToy(o: { id: EstimatorId; key: EntryKey; log: RateToyCall[]; who?: Who }): Estimator<RateToyStat> {
  const who = o.who ?? 'track';
  const profilesOf = (s: RateToyStat): ProfileId[] => [...new Set(s.map((x) => x.profile))].sort();
  return {
    id: o.id,
    unit: 'toy',
    entries: [o.key],
    isolatedBy: 'the toy\'s events over its laps',
    reads: [],
    kind: 'quick',
    version: 1,
    parents: { [o.key]: {} },
    measure: (slice) => {
      // per profile the lap's role names (`who`); a track's session recorded even with no lap
      const counts = new Map<ProfileId, { events: number; exposure: number }>();
      if (who === 'track') counts.set(slice.association.track, { events: 0, exposure: 0 });
      for (const l of slice.projection.laps) {
        const p = profileOfLap(slice, who, l.carId as number, l.frame as number, l.actualCompound);
        if (p === null) continue;
        const c = counts.get(p) ?? { events: 0, exposure: 0 };
        c.exposure += 1;
        if ((l.lapTimeMs as number) === 1) c.events += 1;
        counts.set(p, c);
      }
      const name = heldName(slice.ref);
      o.log.push({ fn: 'measure', session: name });
      return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([profile, c]) => ({ name, rl: slice.settings.raceLength, w: 1, profile, ...c }));
    },
    empty: [],
    combine: (a, b) => [...a, ...b],
    subtract: (a, b) => {
      const drop = new Set(b.map((x) => x.name));
      return a.filter((x) => !drop.has(x.name));
    },
    discount: (s, factor) => s.map((x) => ({ ...x, w: x.w * factor })),
    estimate: (s) => {
      const out: ProfileValues = {};
      for (const p of profilesOf(s)) {
        const mine = s.filter((x) => x.profile === p);
        const k = mine.reduce((a, x) => a + x.w * x.events, 0);
        const e = mine.reduce((a, x) => a + x.w * x.exposure, 0);
        if (!(e > 0)) continue;
        const rate = (k + 0.5) / e;
        out[p] = { [o.key]: pv(rate, rate / Math.sqrt(k + 0.5)) };
      }
      return out;
    },
    fromValue: () => [],
    observe: (s) => {
      const values: Record<ValueRef, Observation> = {};
      for (const p of profilesOf(s)) {
        const mine = s.filter((x) => x.profile === p);
        values[ref(p, o.key)] = { kind: 'counts', events: mine.reduce((a, x) => a + x.events, 0), exposure: mine.reduce((a, x) => a + x.exposure, 0), sensitivities: {} };
      }
      return { values, blocks: [] };
    },
    estimateGroup: (s, _read, taus) => {
      const rates: Record<ValueRef, { events: number; exposure: number; weight: number }[]> = {};
      for (const p of profilesOf(s)) rates[ref(p, o.key)] = s.filter((x) => x.profile === p).map((x) => ({ events: x.events, exposure: x.exposure, weight: x.w }));
      o.log.push({ fn: 'estimateGroup', sessions: s.map((x) => x.name), rl: s.map((x) => x.rl), taus: { ...taus }, rates });
      return { values: {}, blocks: [], rates };
    },
  };
}

/** `n` laps of a count toy, `events` of them events (spread over the laps). */
export const countLaps = (n: number, events: number): number[] => Array.from({ length: n }, (_, j) => (events > 0 && j % Math.max(1, Math.floor(n / events)) === 0 && Math.floor(j / Math.max(1, Math.floor(n / events))) < events ? 1 : 0));

/** The calls of `fn` an estimator got. */
export const callsOf = <F extends ToyCall['fn']>(log: ToyLog, est: EstimatorId, fn: F): Extract<ToyCall, { fn: F }>[] =>
  log.filter((c): c is Extract<ToyCall, { fn: F }> => c.est === est && c.fn === fn);

// ---------------------------------------------------------------------------------------------------------------------
// The run's input

/** A statistics cache in a map that logs each key it was asked for and given (the tests' stand-in, so no test depends on `memoryStatsCache`'s body). */
export function recordingCache(): StatsCache & { gets: string[]; sets: string[]; map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  const gets: string[] = [];
  const sets: string[] = [];
  return {
    map,
    gets,
    sets,
    get: (key) => {
      gets.push(key);
      return map.get(key);
    },
    set: (key, stat) => {
      sets.push(key);
      map.set(key, stat);
    },
  };
}

/** A chain run's input over toy estimators and sessions; `entries` with their generated spreads; declared defaults from them. */
export function chainInput(o: {
  estimators: readonly Estimator<unknown>[];
  sessions: readonly StoredSlice[];
  entries: readonly EntryDeclaration[];
  declared?: ReadValue;
  stats?: StatsCache;
  hyper?: LearnHyper;
  excluded?: ChainInput['excluded'];
  rulesVersion?: string;
  /** The profiles in the store when learning runs (R85): each gets a value of every entry of its type. */
  profiles?: readonly ProfileId[];
}): ChainInput {
  const entries = withGenerated(o.entries);
  const hyper = o.hyper ?? LEARN_HYPER_DEFAULTS;
  return {
    ...(o.profiles !== undefined && { profiles: o.profiles }),
    estimators: o.estimators,
    sessions: o.sessions,
    hyper,
    excluded: o.excluded ?? (() => false),
    declared: o.declared ?? declaredOf(entries),
    ctx: { ...CTX, hyper },
    stats: o.stats ?? recordingCache(),
    entries,
    rulesVersion: o.rulesVersion ?? 'rules-test',
  };
}

/** Every learned value without its learning date (two runs differ only there). */
export function withoutDates(values: ProfileValues): ProfileValues {
  return Object.fromEntries(
    Object.entries(values).map(([p, byKey]) => [
      p,
      Object.fromEntries(
        Object.entries(byKey).map(([k, v]) => {
          if (v.source.kind !== 'learned') return [k, v];
          const { learnedAt: _date, ...source } = v.source;
          return [k, { ...v, source }];
        }),
      ),
    ]),
  );
}

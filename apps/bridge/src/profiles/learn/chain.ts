// The chain runner (race model Plan 2 Task M7a; design §9, math §8.1, §9; R16, R26, R29, R33, R37, R44, R46, R49, R51,
// R53, R54, R61, R63, R64, R68, R69, R74, R75, R77; C32, C62a, C86): one run over the chosen stored sessions fits every
// profile, the AI stage in chain order on AI-driven frames, then the whole human stage with every AI-stage value fixed.
//
// Per estimator and stage: each session's statistic (`measure` on a slice holding only that stage's role frames, cached
// by estimator, version, session, feed car, rules version, stage and the final association's fingerprint, C32), weighted
// by age through `discount` (R16, R26); grouped by the sessions each entry may learn from (its `teaches`, closed rounds
// only, equal-car sessions only for driver values; design §9, R6); `estimate` with every prior the declared parent
// (C86) and every read the value this run learned before it (R44), or, for a per-setting entry, each setting's τs, its
// data-only groups and the parent once (R68, R74, R77); sensitivities by central secants, step the read's own spread
// (math §8.1); then each session's own value (`sessionValue`, as in a run) for the estimators downstream. Once the chain
// has run, every total spread is `chainCovariance`'s diagonal over the learned layer.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  aiRatingDefault,
  ageWeight,
  levelScale,
  profileTaus,
  raceLengthBetween,
  rateSessionValue,
  sessionValue,
  roundLevelValue,
  settingPool,
  settingPoolBlock,
  settingPoolRate,
  shrink,
  tauPosterior,
  termMembers,
  termVariance,
  ZERO_POINTS,
  type LapState,
  type RoundObservation,
  type TermSlot,
} from '@pitwall/analysis';
import {
  fileStatedNumber,
  isDeferred,
  isPerRaceLength,
  known,
  profileAbove,
  profileKindOf,
  RACE_LENGTHS,
  tausAt,
  type EntryDeclaration,
  type EntryKey,
  type LearnHyper,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import { chainOrder, type DeepReadonly, type Estimator, type EstimatorCtx, type EstimatorId, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { holds } from '../defaults.ts';
import { isNoData, parentOf } from './identify.ts';
import { chainTotals, countLaplace, countLogLik, fingerprint, logPrior, nestedLogLik, tauNumbers, valueFingerprint, type CountSession, type LevelGroup } from './spreads.ts';

/**
 * One stored session as the chain reads it: M12's `StoredSlice` (`readStoredSlices`, one feed per session, R29), declared
 * here by shape so the held-out check can run the chain without a module cycle.
 */
export type ChainSession = { ref: SessionRef; slice: DeepReadonly<SessionSlice>; round: string; open: boolean; gameVersion: string | null };

/**
 * The per-session statistics cache the chain reads and fills (C32): one statistic per estimator id, estimator version,
 * `SessionRef`, feed car, rules version, stage and the fingerprint of the session's final association (a correction
 * re-cuts the slices; review C7). A cache, rebuilt freely.
 */
export type StatsCache = { get(key: string): unknown | undefined; set(key: string, stat: unknown): void };

/**
 * One chain run's input. `declared` gives every value's declared default (the parents' roots: every `estimate`'s
 * prior, C86); `entries` the entry declarations the run reads (teaches, kind, conditions, frames, holders; the real run
 * passes `ALL_ENTRIES`); `rulesVersion` the rules version the sessions were read under (a part of the cache key, C61).
 */
export type ChainInput = {
  estimators: readonly Estimator<unknown>[];
  sessions: readonly ChainSession[];
  hyper: LearnHyper;
  excluded: (profile: ProfileId, ref: SessionRef) => boolean;
  declared: ReadValue;
  ctx: EstimatorCtx;
  stats: StatsCache;
  entries: readonly EntryDeclaration[];
  rulesVersion: string;
  /** The profiles in the store (R85): every one of an entry's type gets a value, deferred entries excepted; one without data its parent ± spread. */
  profiles?: readonly ProfileId[];
};

/**
 * One chain run's result: every learned value by profile and entry (with its provenance); each session's own values
 * after each estimator (`sessionValue`, by `heldName`); each statistic's fingerprint by `<estimatorId>/<heldName>`; the
 * values saved as their parent ± spread for want of data of their own (R63); the run's newest session (the age
 * reference, R26) and its game version.
 */
export type ChainResult = {
  values: ProfileValues;
  bySession: Record<string, ProfileValues>;
  statsFingerprints: Record<string, string>;
  noData: ValueRef[];
  newestSession: SessionRef;
  gameVersion: string | null;
  /**
   * With `RunOptions.held` only: each held session's own values of every `levelReads` estimator's kind-1 values, per stage and estimator, by `heldName` (the held-out check's reads,
   * `heldLevelRead`, CHECKLEVEL; the closure check's, `heldValueOf`, CLOSURELEVEL).
   */
  held?: SessionLevels;
};

/** Session values per stage, per estimator, by session name. */
export type SessionLevels = Record<Stage, Record<EstimatorId, Record<string, ProfileValues>>>;

/**
 * `runChain`'s options. `held`: sessions the run never learns from whose own session values it computes as it computes
 * a training session's (`sessionValues`: the run's learned value, else its resolved value, updated by the observations of that session's round,
 * R35, R40; C62a "In a run"), but from only its round's sessions, training or held, that started before it, and itself
 * (CHECKEARLY, user 2026-12-01: a live run's basis holds only earlier sessions, C62); a held session's own data enters
 * only the held sessions' values, never a training session's or a fit (the held-out check, CHECKLEVEL; the closure
 * check, CLOSURELEVEL, user 2026-12-01 option a: only the level nuisance, never a term a closure window tests).
 * `listing`: the check's session listing (the stored order), which breaks a tie in start time: the session listed
 * earlier started before (supervisor Q1 a); default the run's sessions, then the held ones.
 */
export type RunOptions = {
  held?: readonly ChainSession[];
  listing?: readonly ChainSession[];
  /** D6: per held session (by `sessionName`), the window starts it also observes itself as of (only its laps on frames before each); results under `heldAsOfName(name, frame)`. */
  heldAsOf?: Readonly<Record<string, readonly number[]>>;
};

/** D6: the `held` key of a held session observed as of a window start (its laps before `frame` only): never a session's name (`<uid>/<weekend>`). */
export const heldAsOfName = (name: string, frame: number): string => `${name}@${frame}`;

/**
 * A held session as of a window start (D6; run5 revision §1): its slice with only the facts describing frames before
 * `frame` and the spans opened before it, under the ref whose `sessionName` is `heldAsOfName` (so its statistic is
 * cached apart and its reads name it), as a run at that moment sees it. The one cut: the closure check measures the
 * copies' statistics for its fold threads with it.
 */
export function heldAsOf(s: ChainSession, frame: number): ChainSession {
  const ref: SessionRef = { sessionUid: s.ref.sessionUid, weekendId: `${s.ref.weekendId}@${frame}` };
  const cut: Record<string, unknown> = {};
  for (const [list, entries] of Object.entries(s.slice.projection)) {
    if (list === 'appendedAt') cut[list] = {};
    else if (list === 'spans')
      cut[list] = Object.fromEntries(Object.entries(entries as Record<string, readonly { startFrame: number }[]>).map(([m, spans]) => [m, spans.filter((x) => x.startFrame < frame)]));
    else if (Array.isArray(entries)) cut[list] = (entries as readonly { frame?: unknown }[]).filter((x) => typeof x.frame !== 'number' || x.frame < frame);
    else cut[list] = entries;
  }
  return { ...s, ref, slice: { ...s.slice, ref, projection: cut } as unknown as DeepReadonly<SessionSlice> };
}

/** The two stages (math §9.4, R44): AI-driven frames first, then human-driven ones with every AI-stage value fixed. */
export type Stage = 'ai' | 'human';
export const STAGES: readonly Stage[] = ['ai', 'human'];

/** A session's name (`HeldOutRow.held`, `bySession`'s keys): `<sessionUid>/<weekendId>`. */
export const sessionName = (ref: SessionRef): string => `${ref.sessionUid}/${ref.weekendId}`;

/** Whether a profile's values belong to the human stage (the cut, R44; supervisor ruling Q2 a): persons and driver defaults. */
export const isHumanProfile = (profile: ProfileId): boolean => {
  try {
    const kind = profileKindOf(profile);
    return kind === 'person' || kind === 'driverDefaults';
  } catch {
    return false;
  }
};

const DAY_MS = 86_400_000;

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;
const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => {
  const at = ref.indexOf('|');
  return [ref.slice(0, at), ref.slice(at + 1)];
};

/** The generated spreads' suffixes (a τ, a between spread, a race-length spread). */
const GENERATED = /\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/;

/** The entry a held key belongs to: its key without `#<rl>` and without a generated spread's suffix. */
const rootOf = (key: EntryKey): EntryKey => {
  let k = key;
  while (GENERATED.test(k)) k = k.replace(GENERATED, '');
  const hash = k.indexOf('#');
  return hash < 0 ? k : k.slice(0, hash);
};

/** Where the rating parent's inputs live (R60, R70; math §4): β_guess, r_ref and the ratings' spread, on the AI driver population. */
const RATING_PARENT = { holder: 'driver:ai-population', slope: 'driver-pace.ratingGuess', ref: 'ratings.paceRef', sd: 'ratings.paceSd', pace: 'ratings.pace' } as const;

/**
 * A parent with no data of its own: `mean ± sd`, `sd` = √(own² + Σ (sensitivity · the read value's total)²), `own` the
 * part no read value carries, `sensitivities` to the read values it moves with (math §8.1).
 */
type ParentPrior = { mean: number; sd: number; own: number; sensitivities: Record<ValueRef, number> };

const numOf = (v: ProfileValue | undefined): number | undefined => (v?.value.known === true ? v.value.value : undefined);

/**
 * The prior a per-setting pool shrinks `profile`'s `key` toward, and the value of a profile without data of its own
 * (R85): its declared parent (math §4.2, §4.3; entry keys §3; CHAINZP), τ_b the entry's between spread
 * (`<key>.tauBetween` in `tauHolder`, when it has one):
 * - `null`, a root: its declared default and spread, unwidened;
 * - a key in a profile: its value ± √(τ_b² + total²);
 * - `{ zeroPoint }`: the zero point's exact value ± τ_b;
 * - `{ rating }` (an AI driver): the shared `aiRatingDefault` β · (r − r_ref) ± √(τ_b² + ((r − r_ref) · β.total)²); unrated,
 *   the AI driver population's value of the key ± √(τ_b² + (sd · β)² + its total²);
 * - `{ file }` (R85's file layer, run5 revision §3): the profile's file value F (its declared default, `declared`, where
 *   its source names the file: `fileStatedNumber`, ruling Q4 a)
 *   corrected by `tauHolder`'s `<key>.fileCorrection` c ± `<key>.fileTauBetween` f_b: a `factor` correction
 *   F · c ± √(f_b² + (F · c.total)²), a `logOdds` one p = expit(logit(F) + c) ± √(f_b² + (p(1 − p) · c.total)²); no
 *   file value: `tauHolder`'s value of the key as a key in a profile.
 * A string says what is missing (a bug, C3).
 */
function parentPrior(
  e: Estimator<unknown>,
  d: EntryDeclaration,
  profile: ProfileId,
  key: EntryKey,
  tauHolder: ProfileId,
  read: ReadValue,
  declared: ReadValue,
  declOfKey: (key: EntryKey) => EntryDeclaration | undefined,
): ParentPrior | string {
  const ref = e.parents[key]?.[profileKindOf(profile)];
  if (ref === undefined || ref === null) {
    const own = read(profile, key);
    const value = numOf(own);
    return value === undefined || own === undefined ? 'has no declared default' : { mean: value, sd: own.total, own: own.total, sensitivities: {} };
  }
  const tb = d.between ? numOf(read(tauHolder, `${key}.tauBetween`)) : undefined;
  const inProfile = (holder: ProfileId, at: EntryKey): ParentPrior | string => {
    const parent = read(holder, at);
    const p = numOf(parent);
    if (parent === undefined || p === undefined) return `has no declared parent ${at} in ${holder}`;
    return { mean: p, sd: Math.hypot(parent.total, tb ?? 0), own: tb ?? 0, sensitivities: { [refOf(holder, at)]: 1 } };
  };
  if ('zeroPoint' in ref) {
    const zp = ZERO_POINTS.find((z) => z.id === ref.zeroPoint);
    if (zp === undefined) return `names an unknown zero point ${ref.zeroPoint}`;
    if (tb === undefined) return `has a zero-point parent ${ref.zeroPoint} but no between spread ${key}.tauBetween in ${tauHolder}`;
    return { mean: zp.value, sd: tb, own: tb, sensitivities: {} };
  }
  if ('rating' in ref) {
    if (tb === undefined) return `has a rating parent but no between spread ${key}.tauBetween in ${tauHolder}`;
    const beta = read(RATING_PARENT.holder, RATING_PARENT.slope);
    const b = numOf(beta);
    if (beta === undefined || b === undefined) return `has a rating parent but no ${RATING_PARENT.slope} in ${RATING_PARENT.holder}`;
    const r = numOf(read(profile, RATING_PARENT.pace));
    if (r !== undefined) {
      const rRef = numOf(read(RATING_PARENT.holder, RATING_PARENT.ref));
      if (rRef === undefined) return `has a rating parent but no ${RATING_PARENT.ref} in ${RATING_PARENT.holder}`;
      const value = aiRatingDefault(known(b, 0), known(r, 0), known(rRef, 0));
      if (!value.known) return 'has an unknown rating default';
      return { mean: value.value, sd: Math.hypot(tb, (r - rRef) * beta.total), own: tb, sensitivities: { [refOf(RATING_PARENT.holder, RATING_PARENT.slope)]: r - rRef } };
    }
    const pop = read(RATING_PARENT.holder, key);
    const a = numOf(pop);
    const sd = numOf(read(RATING_PARENT.holder, RATING_PARENT.sd));
    if (pop === undefined || a === undefined || sd === undefined) return `is unrated, and ${RATING_PARENT.holder} has no ${key} or ${RATING_PARENT.sd}`;
    return { mean: a, sd: Math.hypot(tb, sd * b, pop.total), own: Math.hypot(tb, sd * b), sensitivities: { [refOf(RATING_PARENT.holder, key)]: 1 } };
  }
  if ('file' in ref) {
    const f = fileStatedNumber(declared(profile, key));
    if (f === undefined) return inProfile(tauHolder, key);
    const corrKey = `${key}.fileCorrection`;
    const corr = read(tauHolder, corrKey);
    const c = numOf(corr);
    if (corr === undefined || c === undefined) return `has a file parent but no ${corrKey} in ${tauHolder}`;
    const fb = numOf(read(tauHolder, `${key}.fileTauBetween`));
    if (fb === undefined) return `has a file parent but no ${key}.fileTauBetween in ${tauHolder}`;
    const cRef = refOf(tauHolder, corrKey);
    if (declOfKey(corrKey)?.unit === 'logOdds') {
      if (!(f > 0 && f < 1)) return `has a log-odds file correction but a file value ${f} that is no share`;
      const p = 1 / (1 + Math.exp(-(Math.log(f / (1 - f)) + c)));
      const slope = p * (1 - p);
      return { mean: p, sd: Math.hypot(fb, slope * corr.total), own: fb, sensitivities: { [cRef]: slope } };
    }
    return { mean: f * c, sd: Math.hypot(fb, f * corr.total), own: fb, sensitivities: { [cRef]: f } };
  }
  return inProfile(ref.profile === 'self' ? profile : ref.profile, ref.key);
}

/** Whether `e`'s value of `profile`'s `key` rests on its file value (R85: a file parent, the profile's file stating it, ruling Q4 a). */
const restsOnFile = (e: Estimator<unknown>, root: EntryKey, profile: ProfileId, key: EntryKey, declared: ReadValue): boolean => {
  let ref;
  try {
    ref = e.parents[root]?.[profileKindOf(profile)];
  } catch {
    return false;
  }
  return ref !== undefined && ref !== null && 'file' in ref && fileStatedNumber(declared(profile, key)) !== undefined;
};

/** The population that holds a per-setting entry's `raceLengthBetween` and τ spreads in this stage (review N3). */
const populationOf = (e: EntryDeclaration, stage: Stage): ProfileId => {
  if (e.type === 'driver') return stage === 'human' ? 'driver:defaults' : 'driver:ai-population';
  return `${e.type}:population`;
};

// ---------------------------------------------------------------------------------------------------------------------
// Statistics

/**
 * The session's slice as `stage` measures it (the cut, spec §2, R44, R46; B12FIX): the AI stage holds the AI role frames
 * only (its reference holds AI-driven laps only); the human stage holds every car's role frames, the AI ones as
 * reference context (the persons' field reference holds every counted lap, as `observe` sees the full slice in a run,
 * C62a), while what it learns stays persons and driver defaults (`isHumanProfile`). Null where the stage has no frames
 * of its own role.
 */
function stageSlice(slice: DeepReadonly<SessionSlice>, stage: Stage): DeepReadonly<SessionSlice> | null {
  if (stage === 'human') return slice.roleFrames.some((r) => r.human.length > 0) ? slice : null;
  const roleFrames = slice.roleFrames.map((r) => ({ car: r.car, ai: r.ai, human: [] }));
  if (!roleFrames.some((r) => r.ai.length > 0)) return null;
  return { ...slice, roleFrames } as DeepReadonly<SessionSlice>;
}

/** The cut `stageSlice` makes, part of the cache key: a statistic cached under an earlier cut is never read (C32; B12FIX). */
const CUT = 'cut-2';

/** The statistics cache key (C32; review C7). */
const statKey = (e: Estimator<unknown>, s: ChainSession, stage: Stage, rulesVersion: string): string =>
  JSON.stringify([e.id, e.version, sessionName(s.ref), s.slice.feedCar, rulesVersion, stage, fingerprint(JSON.stringify(s.slice.association)), CUT]);

/** One session's statistic of `e` in `stage`, from the cache or measured once (C32); undefined where the stage has no frames in it. */
export function statOf(e: Estimator<unknown>, s: ChainSession, stage: Stage, i: Pick<ChainInput, 'stats' | 'rulesVersion' | 'ctx'>): unknown {
  const slice = stageSlice(s.slice, stage);
  if (slice === null) return undefined;
  const key = statKey(e, s, stage, i.rulesVersion);
  const cached = i.stats.get(key);
  if (cached !== undefined) return cached;
  const stat = e.measure(slice, i.ctx);
  i.stats.set(key, stat);
  return stat;
}

/** A cache in memory: every CLI command (check, closure, learn, score) uses it, so a diagnostic stores nothing (C47; review I11). */
export function memoryStatsCache(): StatsCache {
  const map = new Map<string, unknown>();
  return { get: (key) => map.get(key), set: (key, stat) => void map.set(key, stat) };
}

/** The bridge's learning only (M7): the per-session statistics cache in the data dir (C32), one file per statistic. */
export function diskStatsCache(dataDir: string): StatsCache {
  const dir = join(dataDir, 'profile-stats');
  const path = (key: string): string => join(dir, `${fingerprint(key)}.json`);
  return {
    get: (key) => {
      const p = path(key);
      if (!existsSync(p)) return undefined;
      const stored = JSON.parse(readFileSync(p, 'utf8')) as { key: string; stat: unknown };
      return stored.key === key ? stored.stat : undefined;
    },
    set: (key, stat) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path(key), JSON.stringify({ key, stat }));
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The run

type Learned = Map<ProfileId, Map<EntryKey, ProfileValue>>;

/** A session of a group with its statistic weighted by age. */
type Weighted = { s: ChainSession; name: string; raw: unknown; stat: unknown };

/**
 * One fit's output with what it read (provenance), the part of that it read through its `read` (what a secant moves:
 * a value only a prior or a declared default gave the fit has none) and the sessions each profile learned from.
 */
type Fit = { values: ProfileValues; used: Set<ValueRef>; moved: Set<ValueRef>; sessionsOf: (profile: ProfileId) => readonly ChainSession[] };

/** What a run knows while it runs. */
type Run = {
  i: ChainInput;
  byKey: ReadonlyMap<EntryKey, EntryDeclaration>;
  learnable: readonly ChainSession[];
  newest: ChainSession;
  learnedAt: string;
  /** Values learned in each stage so far. */
  learned: Record<Stage, Learned>;
  /** Each value's provenance before fingerprints: its sessions and the refs it used. */
  provenance: Map<ValueRef, { sessions: readonly ChainSession[]; used: Set<ValueRef>; estimator: Estimator<unknown>; stage: Stage }>;
  /** Each estimator's session values per stage, by session name. */
  bySession: Record<Stage, Map<EstimatorId, Map<string, ProfileValues>>>;
  /** The held sessions (`RunOptions.held`), learned from by no fit, and their copies as of each window start (D6). */
  held: readonly ChainSession[];
  /** Each held copy as of a window start (by `heldAsOfName`): the held session it copies (D6). */
  asOfOrigin: ReadonlyMap<string, ChainSession>;
  /** Each estimator's session values of the held sessions per stage, by session name. */
  heldBySession: Record<Stage, Map<EstimatorId, Map<string, ProfileValues>>>;
  /**
   * R88's `roundPush` reads (run5 revision §1, review 3 N2): per stage and estimator a `levelsAt: 'roundPush'` estimator
   * reads, each session's round level given its round's push-session observations only, by session name (held ones too).
   */
  roundPush: Record<Stage, Map<EstimatorId, Map<string, ProfileValues>>>;
  /** The estimators some `levelsAt: 'roundPush'` estimator's `levelReads` names. */
  pushRead: ReadonlySet<EstimatorId>;
  /** The values that rest on their profile's file value (R85): their provenance records its fingerprint (C62a). */
  fileUsed: Set<ValueRef>;
  /** Each session's place in the check's listing (`RunOptions.listing`), by session name: breaks a tie in start time. */
  listed: ReadonlyMap<string, number>;
  /** The statistics read, per estimator and session name. */
  statsRead: Map<string, { ai?: unknown; human?: unknown }>;
  /** The estimators some estimator's `levelReads` names: only theirs get session values (user 2026-11-28 Q3). */
  levelRead: ReadonlySet<EstimatorId>;
};

const get = (l: Learned, profile: ProfileId, key: EntryKey): ProfileValue | undefined => l.get(profile)?.get(key);
const put = (l: Learned, profile: ProfileId, key: EntryKey, v: ProfileValue): void => {
  let m = l.get(profile);
  if (m === undefined) l.set(profile, (m = new Map()));
  m.set(key, v);
};

/**
 * What an estimator in `stage` reads (R44): this run's values learned before it in the stage, in the human stage also
 * every AI-stage value; else the declared default. Never a previous run's value.
 */
const stageRead = (run: Run, stage: Stage): ReadValue => (profile, key) =>
  (stage === 'human' ? (get(run.learned.human, profile, key) ?? get(run.learned.ai, profile, key)) : get(run.learned.ai, profile, key)) ?? run.i.declared(profile, key);

/** The declaration of a held key: its own, else its root's. */
const declOf = (run: Run, key: EntryKey): EntryDeclaration | undefined => run.byKey.get(key) ?? run.byKey.get(rootOf(key));

/**
 * The read `estimate` gets (R38, R40; E10 Q2 c; C62a): a call naming a session gives that session's own value of the
 * estimator's `levelReads` entries (their `sessionValue`, by `heldName`), else `base`'s learned value; a call naming
 * none, or a key no `levelReads` estimator holds a session value of, `base`'s.
 */
const levelRead = (run: Run, e: Estimator<unknown>, stage: Stage, base: ReadValue): ReadValue => levelReadOf(valuesAtOf(run, e), e, stage, base);

/** One stage's session values of estimator `id` in session `name`, if it holds any. */
type SessionValuesAt = (stage: Stage, id: EstimatorId, name: string) => ProfileValues | undefined;

/** A run's session values: the training sessions', else the held sessions' (their names never meet). */
const runSessionValues = (run: Run, stage: Stage, id: EstimatorId, name: string): ProfileValues | undefined =>
  run.bySession[stage].get(id)?.get(name) ?? run.heldBySession[stage].get(id)?.get(name);

/**
 * Where `e` reads its `levelReads` in a session (R88, run5 revision §1): each session's own session values, a race's
 * included; a `levelsAt: 'roundPush'` estimator (race mode) the round level given the round's push sessions.
 */
const valuesAtOf = (run: Run, e: Estimator<unknown>): SessionValuesAt =>
  e.levelsAt === 'roundPush' ? (stage, id, name) => run.roundPush[stage].get(id)?.get(name) : (stage, id, name) => runSessionValues(run, stage, id, name);

/** `levelRead` over session values `at`: a call naming a session gives its `levelReads` values, else `base`'s. */
function levelReadOf(at: SessionValuesAt, e: Estimator<unknown>, stage: Stage, base: ReadValue): ReadValue {
  const levelReads = e.levelReads ?? [];
  if (levelReads.length === 0) return base;
  return (profile, key, session) => {
    if (session !== undefined) {
      const name = sessionName(session);
      for (const id of levelReads) {
        const v = sessionValueOf(at, stage, id, name, profile, key);
        if (v !== undefined) return v;
      }
    }
    return base(profile, key);
  };
}

/**
 * The held-out check's read of a held session (CHECKLEVEL; R40, C62a "In a run"): `levelRead` over the run's held
 * session values (`RunOptions.held`), each other read `base`'s; `base` itself for an estimator without `levelReads`
 * or a run without held sessions.
 */
export function heldLevelRead(result: ChainResult, e: Estimator<unknown>, stage: Stage, base: ReadValue): ReadValue {
  const held = result.held;
  if (held === undefined) return base;
  return levelReadOf((s, id, name) => held[s][id]?.[name], e, stage, base);
}

/**
 * A held session's own value of `profile`'s `key` (CLOSURELEVEL; C62a "In a run"): the human stage's (the stage whose
 * value `values` keeps), else the AI stage's, of whichever estimator holds one, of the estimators `ids` names only when
 * given; undefined where none does (a value of no kind-1 entry, a population value, a run without held sessions).
 */
export function heldValueOf(result: ChainResult, name: string, profile: ProfileId, key: EntryKey, ids?: readonly string[]): ProfileValue | undefined {
  const held = result.held;
  if (held === undefined) return undefined;
  for (const stage of ['human', 'ai'] as const)
    for (const [id, byName] of Object.entries(held[stage])) {
      if (ids !== undefined && !ids.includes(id)) continue;
      const v = byName[name]?.[profile]?.[key];
      if (v !== undefined) return v;
    }
  return undefined;
}

/**
 * A `levelReads` estimator's session value in `stage` (R40): the stage's own; in the human stage else the AI stage's,
 * the AI values the cut keeps fixed (spec §2), so a person's race mode reads T's round level as in a run (B13FIX).
 */
const sessionValueOf = (at: SessionValuesAt, stage: Stage, id: string, name: string, profile: ProfileId, key: EntryKey): ProfileValue | undefined =>
  at(stage, id, name)?.[profile]?.[key] ?? (stage === 'human' ? at('ai', id, name)?.[profile]?.[key] : undefined);

/** Whether session `s` may teach entry `d` (design §9; R6, R58; C62a): of a kind it teaches, a closed round, equal cars only for driver values. */
const teaches = (d: EntryDeclaration, s: ChainSession): boolean => {
  const kind = s.slice.kind;
  if (s.open || kind === 'none' || !d.teaches.includes(kind)) return false;
  const equal = s.slice.settings.equalCars;
  return d.type === 'driver' || !(equal.known && equal.value);
};

/** One chain run over `i.sessions`, every profile (R33). */
export function runChain(i: ChainInput, o: RunOptions = {}): ChainResult {
  if (i.sessions.length === 0) throw new Error('runChain: no session');
  const seen = new Set<string>();
  const once = i.sessions.filter((s) => {
    const name = sessionName(s.ref);
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const learnable = once.filter((s) => !s.open);
  const pool = learnable.length > 0 ? learnable : once;
  const newest = pool.reduce((a, b) => (Date.parse(b.slice.startedAt) > Date.parse(a.slice.startedAt) ? b : a));
  // a held session once, never one the run learns from or lists; then its copies as of each window start (D6)
  const held = (o.held ?? []).filter((s) => !seen.has(sessionName(s.ref)) && seen.add(sessionName(s.ref)) !== undefined);
  const asOfOrigin = new Map<string, ChainSession>();
  const copies = held.flatMap((s) =>
    [...new Set(o.heldAsOf?.[sessionName(s.ref)] ?? [])].map((frame) => {
      const copy = heldAsOf(s, frame);
      asOfOrigin.set(sessionName(copy.ref), s);
      return copy;
    }),
  );
  const roundPushEstimators = i.estimators.filter((e) => e.levelsAt === 'roundPush');
  const run: Run = {
    i,
    byKey: new Map(i.entries.map((e) => [e.key, e])),
    learnable,
    newest,
    learnedAt: new Date().toISOString(),
    learned: { ai: new Map(), human: new Map() },
    provenance: new Map(),
    bySession: { ai: new Map(), human: new Map() },
    held: [...held, ...copies],
    asOfOrigin,
    heldBySession: { ai: new Map(), human: new Map() },
    roundPush: { ai: new Map(), human: new Map() },
    pushRead: new Set(roundPushEstimators.flatMap((e) => e.levelReads ?? [])),
    fileUsed: new Set(),
    listed: listedOf(o.listing ?? [...i.sessions, ...(o.held ?? [])]),
    statsRead: new Map(),
    levelRead: new Set(i.estimators.flatMap((e) => e.levelReads ?? [])),
  };
  const order = roundPushFirst(chainOrder(i.estimators));
  // race mode first (R88; review 3 N1): up to the last `roundPush` estimator, session values are formed for the push
  // sessions from push-session observations only; once it has run, every session's of those estimators again, in chain
  // order, each race observation now subtracting the stage's learned race mode
  const last = order.reduce((at, e, k) => (e.levelsAt === 'roundPush' ? k : at), -1);
  for (const stage of STAGES) {
    order.forEach((e, k) => {
      runEstimator(run, e, stage, k < last ? 'push' : 'all');
      if (k === last) for (const early of order.slice(0, last)) formSessionValues(run, early, stage, 'all');
    });
  }
  const result = finish(run);
  if (o.held === undefined) return result;
  const plainOf = (m: Map<EstimatorId, Map<string, ProfileValues>>): Record<EstimatorId, Record<string, ProfileValues>> =>
    Object.fromEntries([...m].map(([id, byName]) => [id, Object.fromEntries(byName)]));
  return { ...result, held: { ai: plainOf(run.heldBySession.ai), human: plainOf(run.heldBySession.human) } };
}

/** Each session's first place in `listing`, by session name. */
function listedOf(listing: readonly ChainSession[]): Map<string, number> {
  const out = new Map<string, number>();
  listing.forEach((s, n) => {
    const name = sessionName(s.ref);
    if (!out.has(name)) out.set(name, n);
  });
  return out;
}

/**
 * Whether session `s` started before session `t` (CHECKEARLY): an earlier `startedAt`; at an equal one, listed earlier
 * in the run's listing (`RunOptions.listing`; a session it does not list after every listed one).
 */
const startedBefore = (run: Run, s: ChainSession, t: ChainSession): boolean => {
  const a = Date.parse(s.slice.startedAt);
  const b = Date.parse(t.slice.startedAt);
  if (a !== b) return a < b;
  const place = (x: ChainSession): number => run.listed.get(sessionName(x.ref)) ?? Number.POSITIVE_INFINITY;
  return place(s) < place(t);
};

/** What a target's session value reads of its round: every session (learning), or those before it and itself (a held one). */
type RoundReads = (target: ChainSession, s: ChainSession) => boolean;
const wholeRound: RoundReads = () => true;
/**
 * A held session's round reads (CHECKEARLY): itself and the sessions that started before it; a copy as of a window start
 * (D6) reads itself and the sessions that started before the session it copies, never that session's later laps, and no
 * copy is ever another session's.
 */
const earlierAndOwn =
  (run: Run): RoundReads =>
  (t, s) => {
    const sn = sessionName(s.ref);
    if (sn === sessionName(t.ref)) return true;
    if (run.asOfOrigin.has(sn)) return false;
    const origin = run.asOfOrigin.get(sessionName(t.ref)) ?? t;
    return sn !== sessionName(origin.ref) && startedBefore(run, s, origin);
  };

/** A push session (R88's `roundPush`): a practice or a qualifying. */
const isPush = (s: ChainSession): boolean => s.slice.kind === 'practice' || s.slice.kind === 'qualifying';

/**
 * Chain order with each `levelsAt: 'roundPush'` estimator as early as its reads allow (race mode first, R88; review 3
 * N1): `order` stays a valid chain order, the others in their order.
 */
function roundPushFirst(order: readonly Estimator<unknown>[]): Estimator<unknown>[] {
  const ids = new Set(order.map((e) => e.id));
  const placed = new Set<EstimatorId>();
  const out: Estimator<unknown>[] = [];
  const ready = (e: Estimator<unknown>): boolean => e.reads.every((id) => !ids.has(id) || placed.has(id));
  const place = (e: Estimator<unknown>): void => {
    out.push(e);
    placed.add(e.id);
  };
  while (out.length < order.length) {
    const early = order.find((e) => e.levelsAt === 'roundPush' && !placed.has(e.id) && ready(e));
    place(early ?? (order.find((e) => !placed.has(e.id)) as Estimator<unknown>));
  }
  return out;
}

/** The age weight of session `s` in `stage` (R16, R26; math §9.6): by the days to the run's newest session. */
const ageOf = (run: Run, s: ChainSession, stage: Stage): number => {
  const days = Math.max(0, (Date.parse(run.newest.slice.startedAt) - Date.parse(s.slice.startedAt)) / DAY_MS);
  return ageWeight(days, stage === 'ai' ? run.i.hyper.halfLifeAiDays : run.i.hyper.halfLifeHumanDays);
};

/**
 * The groups an estimator's entries fit in (C86; D4): entries with the same sessions and path fit together; a generated
 * spread (`<key>.tauBetween`, `.raceLengthBetween`, a τ) with its entry; a block's entries (`blockBecause`) as one group
 * over the union of their sessions, the per-setting path when any of them is per setting, never a partial block;
 * `teaches` still gates which sessions each value learns from (`keep`'s provenance).
 */
function groupsOf(run: Run, e: Estimator<unknown>, roots: readonly EntryDeclaration[]): { perSetting: boolean; roots: EntryDeclaration[]; sessions: ChainSession[] }[] {
  const byKey = new Map(roots.map((d) => [d.key, d]));
  const block = e.blockBecause !== undefined && roots.length > 1;
  const perSettingAll = roots.some(isPerRaceLength);
  const teachers = (ds: readonly EntryDeclaration[], perSetting: boolean): ChainSession[] =>
    run.learnable.filter((s) => ds.some((d) => teaches(d, s)) && (!perSetting || s.slice.settings.raceLength !== 'unknown'));
  if (block) return [{ perSetting: perSettingAll, roots: [...roots], sessions: teachers(roots, perSettingAll) }];
  const groups = new Map<string, { perSetting: boolean; roots: EntryDeclaration[]; sessions: ChainSession[] }>();
  for (const d of roots) {
    const root = rootOf(d.key);
    const anchor = root !== d.key ? (byKey.get(root) ?? d) : d;
    const perSetting = isPerRaceLength(anchor);
    const sessions = teachers([anchor], perSetting);
    const key = `${perSetting}|${sessions.map((s) => sessionName(s.ref)).join(',')}`;
    const g = groups.get(key) ?? { perSetting, roots: [], sessions };
    g.roots.push(d);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** One estimator in one stage: its groups fitted, its values kept, every profile in the store given one (R85), its session values for the estimators downstream (`mode`: R88's push pass or every session). */
function runEstimator(run: Run, e: Estimator<unknown>, stage: Stage, mode: 'push' | 'all'): void {
  const roots = e.entries.map((k) => declOf(run, k)).filter((d): d is EntryDeclaration => d !== undefined);
  const groups = groupsOf(run, e, roots);
  const read = levelRead(run, e, stage, stageRead(run, stage));
  for (const g of groups) {
    const weighted: Weighted[] = g.sessions.flatMap((s) => {
      const raw = statOf(e, s, stage, run.i);
      if (raw === undefined) return [];
      const name = sessionName(s.ref);
      const seenStats = run.statsRead.get(`${e.id}/${name}`) ?? {};
      seenStats[stage] = raw;
      run.statsRead.set(`${e.id}/${name}`, seenStats);
      return [{ s, name, raw, stat: e.discount(raw, ageOf(run, s, stage)) }];
    });
    if (weighted.length === 0) continue;
    const owned = new Set(g.roots.map((d) => d.key));
    const totals = groupTotals(e);
    const fitter = g.perSetting ? perSettingFitter(run, e, stage, g.roots, weighted, read, totals) : (r: ReadValue, list: readonly Weighted[]) => estimateFit(run, e, list, r, totals);
    const fit = withExclusions(run, weighted, (list, r) => fitter(r, list), read);
    const sensitivities = secants(run, e, fit, (r) => withExclusions(run, weighted, (list, rr) => fitter(rr, list), r).values, read, stage);
    keep(run, e, stage, fit, sensitivities, owned, !g.perSetting);
  }
  fillNoData(run, e, stage, roots);
  formSessionValues(run, e, stage, mode);
}

/**
 * The estimator's session values (math §3.2; R40; R88), only where an estimator's levelReads reads them (user 2026-11-28
 * Q3): the training sessions' from their rounds; the held sessions' (and their copies as of a window start, D6) from
 * the observations of their rounds' sessions, training or held, that started before them, and their own (CHECKLEVEL,
 * CLOSURELEVEL, CHECKEARLY): no fit reads a held session's value. `push` (race mode first): only the push sessions',
 * from push-session observations; `all`: every session's from every observation. A `roundPush` estimator's reads
 * (`pushRead`) also get each session's round level given its round's push sessions, in the first pass that forms them.
 */
function formSessionValues(run: Run, e: Estimator<unknown>, stage: Stage, mode: 'push' | 'all'): void {
  if (!run.levelRead.has(e.id)) return;
  const roots = e.entries.map((k) => declOf(run, k)).filter((d): d is EntryDeclaration => d !== undefined);
  const read = levelRead(run, e, stage, stageRead(run, stage));
  const withPush = run.pushRead.has(e.id) && (mode === 'push' || !run.roundPush[stage].has(e.id));
  const only = mode === 'push' ? isPush : () => true;
  // the push pass keeps no race's own value (formed once race mode has run); its round push level every target's
  const kept = (values: Map<string, ProfileValues>, targets: readonly ChainSession[]): Map<string, ProfileValues> => {
    if (mode === 'all') return values;
    const races = new Set(targets.filter((s) => s.slice.kind === 'race').map((s) => sessionName(s.ref)));
    return new Map([...values].filter(([name]) => !races.has(name)));
  };
  const train = sessionValues(run, e, stage, roots, read, run.learnable.filter(only), run.learnable, wholeRound, withPush);
  run.bySession[stage].set(e.id, kept(train.values, run.learnable));
  const push = new Map(train.push);
  if (run.held.length > 0) {
    const observed = [...run.learnable, ...run.held].filter(only);
    const held = sessionValues(run, e, stage, roots, read, observed, run.held, earlierAndOwn(run), withPush);
    run.heldBySession[stage].set(e.id, kept(held.values, run.held));
    for (const [name, v] of held.push) push.set(name, v);
  }
  if (withPush) run.roundPush[stage].set(e.id, push);
}

/**
 * Every profile of an entry's type in the store gets a value (R85; C62a "one run fits every profile"; C86): one this
 * stage holds no value of, its parent ± spread (`parentPrior`, the parents read as this run learned them, a population
 * first), flagged noData; a per-setting entry's settings with it, each ± the learned race-length spread (R63, R76).
 * Deferred entries (R57) none; a root without data none (its declared default stands, C86); only the profiles
 * `ChainInput.profiles` names.
 */
function fillNoData(run: Run, e: Estimator<unknown>, stage: Stage, roots: readonly EntryDeclaration[]): void {
  const store = run.i.profiles;
  if (store === undefined) return;
  const read = stageRead(run, stage);
  const learned = run.learned[stage];
  const isLearned = (ref: ValueRef): boolean => {
    const [p, k] = splitRef(ref);
    return get(learned, p, k) !== undefined || (stage === 'human' && get(run.learned.ai, p, k) !== undefined);
  };
  const ordered = [...store].sort((a, b) => Number(isPopulation(b)) - Number(isPopulation(a)));
  for (const d of roots) {
    if (rootOf(d.key) !== d.key || d.kind === 'deferred') continue;
    for (const profile of ordered) {
      if ((stage === 'human') !== isHumanProfile(profile) || !holds(d, profile) || isDeferred(d, profile, d.key) || get(learned, profile, d.key) !== undefined) continue;
      // a driver entry of one role's frames only: no value for a driver of the other role
      if (d.type === 'driver' && d.frames !== undefined && d.frames !== 'both' && (d.frames === 'human') !== isHumanProfile(profile)) continue;
      // a root (no parent declared for its kind) without data is its declared default as it stands (C86): nothing to save
      if (isRootOf(e, d.key, profile)) continue;
      const parent = parentPrior(e, d, profile, d.key, populationOf(d, stage), read, run.i.declared, (k) => declOf(run, k));
      if (typeof parent === 'string') throw new Error(`chain: ${refOf(profile, d.key)} ${parent}`);
      // a parent whose spread rests on values this run learned moves with them (math §8.1); else its spread is its own
      const linked = Object.keys(parent.sensitivities).every((r) => isLearned(r as ValueRef));
      const v: ProfileValue = {
        ...plain(parent.mean, parent.sd),
        own: linked ? parent.own : parent.sd,
        sensitivities: linked ? parent.sensitivities : {},
        source: { ...learnedSource(), noData: true },
      };
      put(learned, profile, d.key, v);
      const used = new Set(Object.keys(parent.sensitivities) as ValueRef[]);
      if (restsOnFile(e, d.key, profile, d.key, run.i.declared)) {
        run.fileUsed.add(refOf(profile, d.key));
        used.add(refOf(profile, d.key));
      }
      run.provenance.set(refOf(profile, d.key), { sessions: [], used, estimator: e, stage });
      if (!isPerRaceLength(d)) continue;
      const b = numOf(read(populationOf(d, stage), `${d.key}.raceLengthBetween`));
      for (const rl of RACE_LENGTHS) {
        const key = `${d.key}#${rl}`;
        put(learned, profile, key, { ...plain(parent.mean, b ?? 0), sensitivities: { [refOf(profile, d.key)]: 1 }, source: { ...learnedSource(), noData: true } });
        run.provenance.set(refOf(profile, key), { sessions: [], used: new Set([refOf(profile, d.key)]), estimator: e, stage });
      }
    }
  }
}

/** A group's combines (C31: `combine` reads no value, so one combine per list serves every fit and secant of the group). */
type GroupTotals = {
  /** The combine of every weighted statistic of `list`. */
  total: (list: readonly Weighted[]) => unknown;
  /** The combine of `list`'s sessions of setting `rl`; undefined with none. */
  bySetting: (list: readonly Weighted[], rl: RaceLength) => unknown;
};

/** The group's combines, each list's once (by its sessions' names), from its sessions' weighted statistics. */
function groupTotals(e: Estimator<unknown>): GroupTotals {
  const memo = new Map<string, unknown>();
  const combineAll = (list: readonly Weighted[]): unknown => list.reduce<unknown>((acc, w) => e.combine(acc, w.stat), e.empty);
  const memoised = (key: string, compute: () => unknown): unknown => {
    if (memo.has(key)) return memo.get(key);
    const value = compute();
    memo.set(key, value);
    return value;
  };
  return {
    total: (list) => memoised(list.map((w) => w.name).join(','), () => combineAll(list)),
    bySetting: (list, rl) => {
      const members = list.filter((w) => w.s.slice.settings.raceLength === rl);
      if (members.length === 0) return undefined;
      return memoised(`${rl}#${members.map((w) => w.name).join(',')}`, () => combineAll(members));
    },
  };
}

/** `fit` over every session, and for each profile with excluded sessions over the rest (C62a: per profile). */
function withExclusions(run: Run, weighted: readonly Weighted[], fit: (list: readonly Weighted[], read: ReadValue) => Fit, read: ReadValue): Fit {
  const full = fit(weighted, read);
  const patterns = new Map<string, { drop: Set<string>; profiles: ProfileId[] }>();
  for (const profile of Object.keys(full.values)) {
    const drop = weighted.filter((w) => run.i.excluded(profile, w.s.ref)).map((w) => w.name);
    if (drop.length === 0) continue;
    const key = drop.join(',');
    const p = patterns.get(key) ?? { drop: new Set(drop), profiles: [] };
    p.profiles.push(profile);
    patterns.set(key, p);
  }
  if (patterns.size === 0) return full;
  const replaced = new Map<ProfileId, ProfileValues[string] | undefined>();
  const used = new Set(full.used);
  const moved = new Set(full.moved);
  const own = new Map<ProfileId, readonly ChainSession[]>();
  for (const { drop, profiles } of patterns.values()) {
    const rest = weighted.filter((w) => !drop.has(w.name));
    const sub: Fit = rest.length === 0 ? { values: {}, used: new Set(), moved: new Set(), sessionsOf: () => [] } : fit(rest, read);
    for (const ref of sub.used) used.add(ref);
    for (const ref of sub.moved) moved.add(ref);
    for (const p of profiles) {
      own.set(p, rest.map((w) => w.s));
      replaced.set(p, sub.values[p]);
    }
  }
  // a profile whose every session is excluded has no value
  const values: ProfileValues = {};
  for (const [p, v] of Object.entries(full.values)) {
    const r = replaced.has(p) ? replaced.get(p) : v;
    if (r !== undefined) values[p] = r;
  }
  return { values, used, moved, sessionsOf: (p) => own.get(p) ?? full.sessionsOf(p) };
}

/** The estimate path (C86): `combine` of the weighted statistics, `estimate` with the declared parents as prior and this run's values as reads. */
function estimateFit(run: Run, e: Estimator<unknown>, list: readonly Weighted[], read: ReadValue, totals: GroupTotals): Fit {
  const used = new Set<ValueRef>();
  const moved = new Set<ValueRef>();
  const logged =
    (r: ReadValue, also?: Set<ValueRef>): ReadValue =>
    (profile, key, session) => {
      const v = r(profile, key, session);
      if (v !== undefined) {
        used.add(refOf(profile, key));
        also?.add(refOf(profile, key));
      }
      return v;
    };
  const values = e.estimate(totals.total(list), logged(run.i.declared), logged(read, moved), run.i.ctx);
  const sessions = list.map((w) => w.s);
  return { values, used, moved, sessionsOf: () => sessions };
}

/**
 * A session's age weight per rate ref, as its estimator's own `discount` set it (round 3 ruling, Q1 a): the weights
 * the `rates` of `estimateGroup` over that session's discounted statistic carry, exposure-weighted where it holds
 * several records; an identity-discount estimator's stay 1 (R16). The τ step's count likelihood weights the session's
 * term by it; its events and exposure stay raw.
 */
function countWeights(rates: Readonly<Record<ValueRef, readonly CountSession[]>> | undefined): Map<ValueRef, number> {
  const out = new Map<ValueRef, number>();
  for (const [ref, list] of Object.entries(rates ?? {}) as [ValueRef, readonly CountSession[]][]) {
    if (list.length === 0) continue;
    const exposure = list.reduce((a, x) => a + x.exposure, 0);
    const weight = exposure > 0 ? list.reduce((a, x) => a + x.weight * x.exposure, 0) / exposure : list.reduce((a, x) => a + x.weight, 0) / list.length;
    if (Number.isFinite(weight)) out.set(ref, weight);
  }
  return out;
}

/**
 * The per-setting path (R68, R69, R74, R77; review M1): 1. each setting's τs of a kind-1 entry (`profileTaus` over that
 * setting's sessions), 1b. the pooled key's τs over every linked session; then, for given reads, 2. each setting
 * group's data-only estimate (`estimateGroup` with those τs), 3. `raceLengthBetween` once per key over every profile
 * and `settingPool` (the parent once). The τs rest on the observations at the reads the run hands; a secant moves only
 * steps 2 and 3.
 */
function perSettingFitter(
  run: Run,
  e: Estimator<unknown>,
  stage: Stage,
  roots: readonly EntryDeclaration[],
  weighted: readonly Weighted[],
  read: ReadValue,
  totals: GroupTotals,
): (read: ReadValue, list: readonly Weighted[]) => Fit {
  if (e.estimateGroup === undefined) throw new Error(`estimator ${e.id} has a per-setting entry and no estimateGroup (R68)`);
  const estimateGroup = e.estimateGroup.bind(e);
  const rlOf = (w: Weighted): RaceLength => w.s.slice.settings.raceLength as RaceLength;
  const ctx = run.i.ctx;

  // 1, 1b: the τs, from every session's observation of its discounted statistic (kind 1 only, review N2)
  const tauValues: ProfileValues = {};
  const tausBy = new Map<RaceLength, Record<ValueRef, { round: number; session: number }>>();
  const kind1 = roots.filter((d) => d.kind === 1);
  if (kind1.length > 0) {
    const observed = weighted.map((w) => {
      const o = e.observe(w.stat, read, ctx);
      const counts = (Object.entries(o.values) as [ValueRef, Observation][]).flatMap(([ref, x]) => (x.kind === 'counts' ? [[ref, x] as const] : []));
      return { w, obs: normalObservations(o), counts, weights: counts.length > 0 ? countWeights(estimateGroup(w.stat, read, {}, ctx).rates) : new Map<ValueRef, number>() };
    });
    const learnTaus = (d: EntryDeclaration, at: EntryKey, members: typeof observed): Record<ProfileId, { round: number; session: number }> => {
      const pop = populationOf(d, stage);
      const mine = (ref: ValueRef): ProfileId | null => {
        const [profile, key] = splitRef(ref);
        return key !== d.key || (stage === 'human') !== isHumanProfile(profile) ? null : profile;
      };
      const groups = new Map<ProfileId, LevelGroup[]>();
      // a count level on the log-rate (R43): each session's counts, a session without exposure telling nothing
      const countGroups = new Map<ProfileId, (CountSession & { round: string })[]>();
      for (const { w, obs, counts, weights } of members) {
        for (const [ref, o] of obs) {
          const profile = mine(ref);
          if (profile !== null) groups.set(profile, [...(groups.get(profile) ?? []), { y: o.value, v: o.variance, round: w.s.round }]);
        }
        for (const [ref, o] of counts) {
          const profile = mine(ref);
          if (profile === null || !(o.exposure > 0)) continue;
          countGroups.set(profile, [...(countGroups.get(profile) ?? []), { events: o.events, exposure: o.exposure, weight: weights.get(ref) ?? 1, round: w.s.round }]);
        }
      }
      if (groups.size > 0 && countGroups.size > 0) throw new Error(`${at}: normal and count observations of one entry`);
      if (groups.size === 0 && countGroups.size === 0) return {};
      const declared = (k: EntryKey) => run.i.declared(pop, k);
      const ids = [...(countGroups.size > 0 ? countGroups : groups).keys()].sort();
      const logLikOf = (id: ProfileId) =>
        countGroups.size > 0 ? countLogLik(countGroups.get(id) as (CountSession & { round: string })[], run.i.hyper.nu) : nestedLogLik(groups.get(id) as LevelGroup[]);
      const taus = profileTaus(
        ids.map((id) => ({ id, logLik: logLikOf(id) })),
        { round: logPrior(declared(`${at}.tauRound`)), session: logPrior(declared(`${at}.tauSession`)) },
        logPrior(declared(`${at}.tauSession.tauBetween`)),
      );
      const asValue = (p: { median: number; lo: number; hi: number }): ProfileValue => {
        const n = tauNumbers(p);
        return plain(n.value, n.sd);
      };
      const out: Record<ProfileId, { round: number; session: number }> = {};
      for (const id of ids) {
        const t = taus.byProfile[id] ?? taus.population;
        (tauValues[id] ??= {})[`${at}.tauRound`] = asValue(t.round);
        tauValues[id][`${at}.tauSession`] = asValue(t.session);
        out[id] = { round: t.round.median, session: t.session.median };
      }
      const popValues = (tauValues[pop] ??= {});
      popValues[`${at}.tauRound`] = asValue(taus.population.round);
      popValues[`${at}.tauSession`] = asValue(taus.population.session);
      popValues[`${at}.tauRound.tauBetween`] = asValue(taus.spread);
      popValues[`${at}.tauSession.tauBetween`] = asValue(taus.spread);
      return out;
    };
    for (const d of kind1) {
      // 1. each setting's own τs (R74)
      for (const rl of RACE_LENGTHS) {
        const members = observed.filter((x) => rlOf(x.w) === rl);
        if (members.length === 0) continue;
        const byProfile = learnTaus(d, `${d.key}#${rl}`, members);
        const taus = tausBy.get(rl) ?? {};
        for (const [id, t] of Object.entries(byProfile)) taus[refOf(id, d.key)] = t;
        tausBy.set(rl, taus);
      }
      // 1b. the pooled key's τs over every linked session, whatever its setting (R77)
      learnTaus(d, d.key, observed);
    }
  }

  const owned = new Set(roots.map((d) => d.key));
  // D5's population τ_bs, by session list and key: learned by a list's first fit (the base read's), held in its secants
  const populationTaus = new Map<string, { value: number; sd: number }>();
  // the cut (R44; plan M7a step 3): a stage learns its own profiles only, of every kind (population profiles and driver
  // defaults included); the human stage's `estimateGroup` names the AI drivers too (their frames its reference context)
  const mineOf = (ref: ValueRef): boolean => {
    const [profile, key] = splitRef(ref);
    return owned.has(key) && (stage === 'human') === isHumanProfile(profile);
  };
  return (r, list) => {
    const used = new Set<ValueRef>();
    const moved = new Set<ValueRef>();
    const logged: ReadValue = (profile, key, session) => {
      const v = r(profile, key, session);
      if (v !== undefined) {
        used.add(refOf(profile, key));
        moved.add(refOf(profile, key));
      }
      return v;
    };
    // 2. each setting group's data-only estimate
    const bySetting = new Map<RaceLength, ReturnType<NonNullable<Estimator<unknown>['estimateGroup']>>>();
    for (const rl of RACE_LENGTHS) {
      const total = totals.bySetting(list, rl);
      if (total === undefined) continue;
      bySetting.set(rl, estimateGroup(total, logged, tausBy.get(rl) ?? {}, ctx));
    }
    // each profile's data-only estimate per setting, by pooled ref
    const scalar = new Map<ValueRef, { rl: RaceLength; value: number; se: number }[]>();
    const blocks = new Map<string, { refs: ValueRef[]; bySetting: { rl: RaceLength; value: number[]; cov: number[][] }[] }>();
    // a rate's groups (R43): each setting's per-session counts at its τs, and its data-only penalised log-rate ± se
    type RateGroup = { rl: RaceLength; sessions: readonly CountSession[]; tau: { round: number; session: number } };
    const rateGroups = new Map<ValueRef, RateGroup[]>();
    const rateDataOnly = new Map<ValueRef, { rl: RaceLength; value: number; se: number }[]>();
    for (const [rl, out] of bySetting) {
      for (const [ref, sessions] of Object.entries(out.rates ?? {}) as [ValueRef, readonly CountSession[]][]) {
        if (!mineOf(ref)) continue;
        // a setting without exposure tells nothing: it is a setting without data (R63, R76)
        const exposed = sessions.filter((s) => s.exposure > 0);
        if (exposed.length === 0) continue;
        const tau = tausBy.get(rl)?.[ref];
        if (tau === undefined) throw new Error(`${ref}#${rl}: a rate's setting group without its τs (a per-setting rate entry is kind 1)`);
        // M2b's settingPoolRate likelihood: each session's level at √(τ_round² + τ_session²)
        const dataOnly = countLaplace(
          exposed.map((s) => [s]),
          0,
          Math.hypot(tau.round, tau.session),
          run.i.hyper.nu,
        );
        rateGroups.set(ref, [...(rateGroups.get(ref) ?? []), { rl, sessions, tau }]);
        rateDataOnly.set(ref, [...(rateDataOnly.get(ref) ?? []), { rl, value: dataOnly.theta, se: dataOnly.sd }]);
      }
      for (const [ref, x] of Object.entries(out.values) as [ValueRef, { value: number; se: number }][]) {
        if (!mineOf(ref)) continue;
        scalar.set(ref, [...(scalar.get(ref) ?? []), { rl, value: x.value, se: x.se }]);
      }
      for (const b of out.blocks) {
        if (!b.refs.every(mineOf)) continue;
        const key = b.refs.join(',');
        const entry = blocks.get(key) ?? { refs: b.refs, bySetting: [] };
        entry.bySetting.push({ rl, value: b.value, cov: b.cov });
        blocks.set(key, entry);
      }
    }
    // 3. raceLengthBetween once per key over every profile (a rate's on the log-rate, R43), then the parent once
    const groupsByKey = new Map<EntryKey, { rl: RaceLength; value: number; se: number }[][]>();
    for (const [ref, gs] of [...scalar, ...rateDataOnly]) {
      const key = splitRef(ref)[1];
      groupsByKey.set(key, [...(groupsByKey.get(key) ?? []), gs]);
    }
    for (const b of blocks.values()) {
      b.refs.forEach((ref, k) => {
        const key = splitRef(ref)[1];
        const gs = b.bySetting.map((g) => ({ rl: g.rl, value: g.value[k] as number, se: Math.sqrt((g.cov[k] as number[])[k] as number) }));
        groupsByKey.set(key, [...(groupsByKey.get(key) ?? []), gs]);
      });
    }
    const values: ProfileValues = {};
    const between = new Map<EntryKey, number>();
    for (const [key, byProfile] of groupsByKey) {
      const d = run.byKey.get(key) as EntryDeclaration;
      const holder = populationOf(d, stage);
      const bKey = `${key}.raceLengthBetween`;
      // its prior the declared one (C86: never a learned value)
      used.add(refOf(holder, bKey));
      const post = raceLengthBetween(byProfile, logPrior(run.i.declared(holder, bKey)), run.i.hyper.nu);
      const n = tauNumbers(post);
      between.set(key, n.value);
      (values[holder] ??= {})[bKey] = plain(n.value, n.sd);
    }
    const listName = list.map((w) => w.name).join(',');
    learnPopulations(run, e, stage, scalar, blocks, between, values, used, (key, learn) => {
      const at = `${listName}|${key}`;
      const held = populationTaus.get(at) ?? learn();
      populationTaus.set(at, held);
      return held;
    });
    const priorOf = (profile: ProfileId, key: EntryKey): { mean: number; sd: number } => {
      const d = run.byKey.get(key) as EntryDeclaration;
      // the parent as this fit learned it (D5: the population and its between spread), else its declared default
      const read: ReadValue = (p, k) => {
        const v = values[p]?.[k] ?? run.i.declared(p, k);
        if (v !== undefined) used.add(refOf(p, k));
        return v;
      };
      const prior = parentPrior(e, d, profile, key, populationOf(d, stage), read, run.i.declared, (k) => declOf(run, k));
      if (typeof prior === 'string') throw new Error(`settingPool: ${refOf(profile, key)} ${prior}`);
      return prior;
    };
    const write = (profile: ProfileId, key: EntryKey, pooled: { value: number; sd: number }, settings: Partial<Record<RaceLength, { value: number; sd: number }>>): void => {
      const own = (values[profile] ??= {});
      own[key] = plain(pooled.value, pooled.sd);
      for (const rl of RACE_LENGTHS) {
        const s = settings[rl];
        if (s !== undefined) own[`${key}#${rl}`] = plain(s.value, s.sd);
      }
    };
    for (const [ref, gs] of scalar) {
      const [profile, key] = splitRef(ref);
      const r2 = settingPool(gs, priorOf(profile, key), between.get(key) as number, run.i.hyper.nu);
      write(profile, key, r2.pooled, r2.bySetting);
    }
    for (const b of blocks.values()) {
      const r2 = settingPoolBlock(
        b.bySetting,
        b.refs.map((ref) => priorOf(...splitRef(ref))),
        b.refs.map((ref) => between.get(splitRef(ref)[1]) as number),
        run.i.hyper.nu,
      );
      b.refs.forEach((ref, k) => {
        const [profile, key] = splitRef(ref);
        const settings: Partial<Record<RaceLength, { value: number; sd: number }>> = {};
        for (const [rl, s] of Object.entries(r2.bySetting) as [RaceLength, { value: number[]; cov: number[][] }][]) {
          settings[rl] = { value: s.value[k] as number, sd: Math.sqrt((s.cov[k] as number[])[k] as number) };
        }
        write(profile, key, { value: r2.pooled.value[k] as number, sd: Math.sqrt((r2.pooled.cov[k] as number[])[k] as number) }, settings);
      });
    }
    // a rate on the log-rate (R43; ruling on implement round 1's Q1 a): stored value exp(logMean), its spread logSd · value,
    // the declared parent's logSd = spread / value (`rateSessionValue`'s convention)
    const rateKeys = new Set<EntryKey>();
    for (const [ref, gs] of rateGroups) {
      const [profile, key] = splitRef(ref);
      rateKeys.add(key);
      const prior = priorOf(profile, key);
      if (!(prior.mean > 0)) throw new Error(`settingPoolRate: ${ref}'s parent ${prior.mean} is no positive rate`);
      const r2 = settingPoolRate(gs, { logMean: Math.log(prior.mean), logSd: prior.sd / prior.mean }, between.get(key) as number, run.i.hyper.nu);
      const onScale = (x: { logMean: number; logSd: number }) => {
        const value = Math.exp(x.logMean);
        return { value, sd: x.logSd * value };
      };
      const settings: Partial<Record<RaceLength, { value: number; sd: number }>> = {};
      for (const [rl, s] of Object.entries(r2.bySetting) as [RaceLength, { logMean: number; logSd: number }][]) settings[rl] = onScale(s);
      write(profile, key, onScale(r2.pooled), settings);
    }
    // a setting without sessions: the pooled value ± √(total² + raceLengthBetween²), flagged noData (R63, R76; P1FIX);
    // a rate's on the log-rate (its own spread value · raceLengthBetween, R43)
    for (const [profile, byKey] of Object.entries(values)) {
      for (const key of owned) {
        const pooled = byKey[key];
        const b = between.get(key);
        if (pooled === undefined || b === undefined) continue;
        const d = run.byKey.get(key) as EntryDeclaration;
        const bRef = refOf(populationOf(d, stage), `${key}.raceLengthBetween`);
        const value = pooled.value.known ? pooled.value.value : Number.NaN;
        for (const rl of RACE_LENGTHS) {
          if (byKey[`${key}#${rl}`] !== undefined) continue;
          byKey[`${key}#${rl}`] = {
            ...plain(value, rateKeys.has(key) ? value * b : b),
            sensitivities: { [refOf(profile, key)]: 1 },
            source: { ...learnedSource(), noData: true, used: { [refOf(profile, key)]: '', [bRef]: '' } },
          };
        }
      }
    }
    for (const [profile, byKey] of Object.entries(tauValues)) values[profile] = { ...byKey, ...values[profile] };
    const sessions = list.map((w) => w.s);
    return { values, used, moved, sessionsOf: () => sessions };
  };
}

/**
 * D5 (run5 revision D5; C62a "a population profile learns from the sessions of the profiles below it"): in the
 * per-setting path, for an entry with a between spread whose profiles' declared parent is their population's same key
 * (the population itself no value of this fit's), the population's between spread `<key>.tauBetween` (its grid
 * posterior over the profiles' data-only pooled values, μ integrated out, its prior the declared one; math §4.3) and its
 * value (those values weighted by 1 / (se² + τ_b²), shrunk toward its own parent, its declared default, the root), into
 * `values`; each profile below then pools toward them (`priorOf`). A block's elements by their marginals. `tauOf` gives
 * τ_b: learned once per fit, held in its secants (math §8.1 at fixed τs, as step 1's τs and the estimators' secants).
 */
function learnPopulations(
  run: Run,
  e: Estimator<unknown>,
  stage: Stage,
  scalar: ReadonlyMap<ValueRef, readonly { rl: RaceLength; value: number; se: number }[]>,
  blocks: ReadonlyMap<string, { refs: ValueRef[]; bySetting: { rl: RaceLength; value: number[]; cov: number[][] }[] }>,
  between: ReadonlyMap<EntryKey, number>,
  values: ProfileValues,
  used: Set<ValueRef>,
  tauOf: (key: EntryKey, learn: () => { value: number; sd: number }) => { value: number; sd: number },
): void {
  const byKey = new Map<EntryKey, { profile: ProfileId; gs: readonly { rl: RaceLength; value: number; se: number }[] }[]>();
  const add = (ref: ValueRef, gs: readonly { rl: RaceLength; value: number; se: number }[]): void => {
    const [profile, key] = splitRef(ref);
    byKey.set(key, [...(byKey.get(key) ?? []), { profile, gs }]);
  };
  for (const [ref, gs] of scalar) add(ref, gs);
  for (const b of blocks.values()) b.refs.forEach((ref, k) => add(ref, b.bySetting.map((g) => ({ rl: g.rl, value: g.value[k] as number, se: Math.sqrt((g.cov[k] as number[])[k] as number) }))));
  const nu = run.i.hyper.nu;
  for (const [key, list] of byKey) {
    const d = run.byKey.get(key);
    const b = between.get(key);
    if (d === undefined || !d.between || d.scope !== 'each' || b === undefined) continue;
    const holder = populationOf(d, stage);
    if (list.some((x) => x.profile === holder)) continue;
    const below = list.filter(({ profile }) => {
      let ref;
      try {
        ref = e.parents[key]?.[profileKindOf(profile)];
      } catch {
        return false;
      }
      return ref !== undefined && ref !== null && 'profile' in ref && ref.profile === holder && ref.key === key;
    });
    if (below.length === 0) continue;
    // each profile's data-only pooled value: its settings weighted by 1 / (se² + raceLengthBetween²) (no parent)
    const own = below
      .map((x) => {
        let sw = 0;
        let swy = 0;
        for (const g of x.gs) {
          const w = 1 / (g.se * g.se + b * b);
          sw += w;
          swy += w * g.value;
        }
        return { value: swy / sw, sd: 1 / Math.sqrt(sw) };
      })
      .filter((x) => Number.isFinite(x.value) && x.sd > 0 && Number.isFinite(x.sd));
    if (own.length === 0) continue;
    const tbKey = `${key}.tauBetween`;
    const root = run.i.declared(holder, key);
    const r = numOf(root);
    if (root === undefined || r === undefined) throw new Error(`chain: ${refOf(holder, key)} has no declared default`);
    used.add(refOf(holder, tbKey));
    used.add(refOf(holder, key));
    const tb = tauOf(key, () => tauNumbers(tauPosterior(own.map((x) => ({ y: x.value, v: x.sd * x.sd })), logPrior(run.i.declared(holder, tbKey)), 401, nu)));
    let sw = 0;
    let swy = 0;
    for (const x of own) {
      const w = 1 / (x.sd * x.sd + tb.value * tb.value);
      sw += w;
      swy += w * x.value;
    }
    const pop = shrink(swy / sw, 1 / Math.sqrt(sw), r, root.total);    const into = (values[holder] ??= {});
    into[key] = plain(pop.value, pop.spread);
    into[tbKey] = plain(tb.value, tb.sd);
  }
}

/** A block's or a value's normal observations by ref (a block's as its marginals, math §8.1). */
function normalObservations(o: ReturnType<Estimator<unknown>['observe']>): [ValueRef, Extract<Observation, { kind: 'normal' }>][] {
  const out: [ValueRef, Extract<Observation, { kind: 'normal' }>][] = [];
  for (const [ref, x] of Object.entries(o.values) as [ValueRef, Observation][]) if (x.kind === 'normal') out.push([ref, x]);
  for (const b of o.blocks) {
    b.refs.forEach((ref, k) => {
      out.push([ref, { kind: 'normal', value: b.values[k] as number, variance: (b.covariance[k] as number[])[k] as number, df: b.df, sensitivities: b.sensitivities[ref] ?? {} }]);
    });
  }
  return out;
}

/** An empty learned source (filled by `finish`). */
const learnedSource = (): Extract<ProfileValue['source'], { kind: 'learned' }> => ({
  kind: 'learned',
  sessions: [],
  used: {},
  hyper: { halfLifeAiDays: 0, halfLifeHumanDays: 0, nu: 0 },
  against: '',
  gameVersion: null,
  estimatorVersion: 0,
  learnedAt: '',
});

/** A learned value `value ± sd` (its own spread with reads fixed). */
const plain = (value: number, sd: number): ProfileValue => ({
  value: known(value, 0),
  total: sd,
  own: sd,
  df: 0,
  spreadKind: 'parameter',
  sensitivities: {},
  source: learnedSource(),
  stale: false,
});

/**
 * Secants (math §8.1): each value's sensitivity to each value it read that this run learned, the step the read's own
 * spread, central where the read's declared range allows it, else one-sided on the side inside it; a non-finite
 * secant is a bug (C3).
 */
function secants(run: Run, e: Estimator<unknown>, fit: Fit, refit: (read: ReadValue) => ProfileValues, read: ReadValue, stage: Stage): Map<ValueRef, Record<ValueRef, number>> {
  const out = new Map<ValueRef, Record<ValueRef, number>>();
  // only a value the fit read through its `read`: one a prior gave it never moves the fit, its secant 0
  for (const ref of [...fit.moved].sort()) {
    const [profile, key] = splitRef(ref);
    const v = stage === 'human' ? (get(run.learned.human, profile, key) ?? get(run.learned.ai, profile, key)) : get(run.learned.ai, profile, key);
    if (v === undefined || !v.value.known || !(v.own > 0)) continue;
    const x = v.value.value;
    // the moved learned value under the same session-value reads as the fit's (`levelRead`)
    const at = (by: number): ProfileValues => refit(levelRead(run, e, stage, (p, k) => (p === profile && k === key ? { ...v, value: known(x + by, 0) } : read(p, k))));
    // the step stays inside the read's declared range (math §8.1): central where both sides stay inside, else
    // one-sided with the same step on the side that does, else one-sided with the larger in-range distance
    const range = declOf(run, key)?.range;
    const [lo, hi] = range ?? [-Infinity, Infinity];
    const up = hi - x;
    const down = x - lo;
    const step = v.own;
    const [byPlus, byMinus] = up >= step && down >= step ? [step, -step] : up >= step ? [step, 0] : down >= step ? [0, -step] : up >= down ? [up, 0] : [0, -down];
    if (!(byPlus - byMinus > 0)) continue;
    const plus = at(byPlus);
    const minus = at(byMinus);
    for (const [p, byKey] of Object.entries(fit.values)) {
      for (const k of Object.keys(byKey)) {
        const a = plus[p]?.[k];
        const b = minus[p]?.[k];
        if (a === undefined || b === undefined || !a.value.known || !b.value.known) continue;
        const s = (a.value.value - b.value.value) / (byPlus - byMinus);
        if (!Number.isFinite(s)) throw new Error(`chain: non-finite secant of ${refOf(p, k)} to ${ref}`);
        if (s === 0) continue;
        const target = refOf(p, k);
        out.set(target, { ...out.get(target), [ref]: s });
      }
    }
  }
  return out;
}

/**
 * The profiles session `s`'s roles name in `stage` (the cut, R44; C62c): its track, its compounds, and each car slot's
 * car and driver where the slot has frames of that stage's role.
 */
function rolesIn(s: ChainSession, stage: Stage): Set<ProfileId> {
  const a = s.slice.association;
  const out = new Set<ProfileId>([a.track, ...Object.values(a.tyre)]);
  for (const r of s.slice.roleFrames) {
    if ((stage === 'ai' ? r.ai : r.human).length === 0) continue;
    const slot = r.car as number;
    const car = a.car[slot];
    const driver = stage === 'ai' ? a.aiDriver[slot] : a.humanDriver[slot];
    if (car !== null && car !== undefined) out.add(car);
    if (driver !== null && driver !== undefined) out.add(driver);
  }
  return out;
}

/** Every profile session `s`'s association names, whatever the role. */
function namedIn(s: ChainSession): Set<ProfileId> {
  const a = s.slice.association;
  const slots = [...a.car, ...a.aiDriver, ...a.humanDriver].filter((p): p is ProfileId => p !== null);
  return new Set<ProfileId>([a.track, ...Object.values(a.tyre), ...slots]);
}

/**
 * Whether session `s` holds `profile`'s own data in `stage` (C62a provenance): a role of that stage names it; a
 * population learns from every session of the profiles below it.
 */
const holdsData = (s: ChainSession, profile: ProfileId, stage: Stage): boolean => isPopulation(profile) || rolesIn(s, stage).has(profile);

/**
 * The values `profile`'s own estimate read among a fit's reads (C62a provenance): its own profile's, its declared
 * parent, every population's (shared by every profile), and those of profiles its own sessions name; never those of a
 * profile only another profile's sessions name.
 */
function ownUses(e: Estimator<unknown>, root: EntryKey, profile: ProfileId, key: EntryKey, fitUsed: ReadonlySet<ValueRef>, sessions: readonly ChainSession[]): Set<ValueRef> {
  const named = new Set<ProfileId>([profile]);
  for (const s of sessions) for (const p of namedIn(s)) named.add(p);
  let parent: ValueRef | null = null;
  try {
    const p = e.parents[root]?.[profileKindOf(profile)];
    if (p !== undefined && p !== null && 'profile' in p) parent = refOf(p.profile === 'self' ? profile : p.profile, key === root ? p.key : key);
  } catch {
    parent = null;
  }
  const out = new Set<ValueRef>();
  for (const r of fitUsed) {
    const q = splitRef(r)[0];
    if (r === parent || named.has(q) || isPopulation(q)) out.add(r);
  }
  return out;
}

/**
 * Keeps a fit's values: its own entries' only (`owned`, with their generated keys), never a deferred one (R31, R57;
 * review F3), each in its stage (persons and driver defaults in the human stage only: the cut); an estimate equal to its
 * parent (value and spread) saved as the parent, flagged noData (R63; ruling Q1 a).
 */
function keep(run: Run, e: Estimator<unknown>, stage: Stage, fit: Fit, sensitivities: Map<ValueRef, Record<ValueRef, number>>, owned: ReadonlySet<EntryKey>, identify: boolean): void {
  for (const [profile, byKey] of Object.entries(fit.values)) {
    if ((stage === 'human') !== isHumanProfile(profile)) continue;
    for (const [key, raw] of Object.entries(byKey)) {
      const root = rootOf(key);
      if (!owned.has(root) && !owned.has(key)) continue;
      const d = declOf(run, key);
      if (d === undefined || isDeferred(d, profile, key)) continue;
      const before = raw.source.kind === 'learned' ? raw.source : undefined;
      let noData = before?.noData === true;
      // a value saved as its parent moves with its parent only (its sensitivity to it), never by a secant of its own;
      // the estimator's own (partial) sensitivity wins for every ref it reports, a secant (a total derivative, through
      // the block's internal links too) fills only the refs it does not, so no path counts twice (math §8.1)
      let v: ProfileValue = noData ? raw : { ...raw, sensitivities: { ...sensitivities.get(refOf(profile, key)), ...raw.sensitivities } };
      if (identify && !noData) {
        const parent = parentOf(e, root, profile, key, run.i.declared);
        if (parent !== undefined && isNoData(raw, parent) && parent.value.known) {
          noData = true;
          v = { ...v, value: parent.value, total: parent.total, own: parent.total, sensitivities: {} };
        }
      }
      // its sessions: those of the fit holding its data that its entry teaches (D4: a block's union, each value its own)
      const rootDecl = declOf(run, root) ?? d;
      const sessions = noData ? [] : fit.sessionsOf(profile).filter((s) => holdsData(s, profile, stage) && teaches(rootDecl, s));
      const used = ownUses(e, root, profile, key, fit.used, sessions);
      for (const r of Object.keys(before?.used ?? {}) as ValueRef[]) used.add(r);
      // a value pulled toward its file value records that value's fingerprint (R85; C62a staleness)
      if (key === root && restsOnFile(e, root, profile, key, run.i.declared)) {
        run.fileUsed.add(refOf(profile, key));
        used.add(refOf(profile, key));
      }
      v = { ...v, source: { ...learnedSource(), ...(noData && { noData: true as const }) } };
      put(run.learned[stage], profile, key, v);
      run.provenance.set(refOf(profile, key), { sessions, used, estimator: e, stage });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Session values (math §3.2; R40, R44; review I5)

/** The slot a learned value's term is linearised for (R45). */
const slotFor = (d: EntryDeclaration, profile: ProfileId, track: ProfileId): TermSlot => {
  switch (d.type) {
    case 'driver':
      return { car: null, driver: profile, role: isHumanProfile(profile) ? 'human' : 'ai', track };
    case 'car':
      return { car: profile, driver: null, role: 'ai', track };
    case 'tyre':
      return { car: null, driver: null, role: 'ai', track, tyre: profile };
    case 'track':
      return { car: null, driver: null, role: 'ai', track: profile };
  }
};

const POPULATION_KINDS: ReadonlySet<string> = new Set(['trackPopulation', 'carPopulation', 'tyrePopulation', 'aiPopulation', 'driverDefaults']);
const isPopulation = (profile: ProfileId): boolean => {
  try {
    return POPULATION_KINDS.has(profileKindOf(profile));
  } catch {
    return false;
  }
};

/** Whether `e` declares no parent of `key` for `profile`'s kind (a root, C62a): its declared default stands without data. */
const isRootOf = (e: Estimator<unknown>, key: EntryKey, profile: ProfileId): boolean => {
  let kind;
  try {
    kind = profileKindOf(profile);
  } catch {
    return true;
  }
  const ref = e.parents[key]?.[kind];
  return ref === undefined || ref === null;
};

/**
 * Each target session's own value of the estimator's kind-1 values (`sessionValue`, the same function as in a run; R35,
 * R40), starting from the profile's learned value, else, for a profile of the stage its round observes with nothing
 * learned, its resolved value (the declared default ± its spread; SESSIONVALUE): observations from `observed`, every
 * session given, whatever its entries teach (R88, run5 revision §1: every session observes the levels a term reads on
 * its own laps; `teaches` gates only what moves a learned value), each `observe` reading its `levelReads`' values of
 * that session (race mode, `levelsAt: 'roundPush'`: the round level given the round's push sessions, review I5, 3 N2) and
 * every other read's learned value; each target's from its round's that `reads` names for it (learning: the whole
 * round; a held session: those before it and itself, CHECKEARLY). With `withPush` also each target's round level given
 * its round's push-session observations only (`roundLevelValue`, R88's `roundPush`), as a run's round calculator gives.
 */
function sessionValues(
  run: Run,
  e: Estimator<unknown>,
  stage: Stage,
  roots: readonly EntryDeclaration[],
  read: ReadValue,
  observed: readonly ChainSession[],
  targets: readonly ChainSession[],
  reads: RoundReads,
  withPush: boolean,
): { values: Map<string, ProfileValues>; push: Map<string, ProfileValues> } {
  const out = new Map<string, ProfileValues>();
  const pushOut = new Map<string, ProfileValues>();
  const kind1 = roots.filter((d) => d.kind === 1);
  if (kind1.length === 0) return { values: out, push: pushOut };
  const levelReads = e.levelReads ?? [];
  const valuesAt = valuesAtOf(run, e);
  const readIn = (name: string): ReadValue => (profile, key) => {
    for (const id of levelReads) {
      const v = sessionValueOf(valuesAt, stage, id, name, profile, key);
      if (v !== undefined) return v;
    }
    return read(profile, key);
  };
  // the observations, each mapped to the setting's key (R68), by ref
  const byRef = new Map<ValueRef, (RoundObservation & { from: ChainSession })[]>();
  for (const s of observed) {
    const raw = statOf(e, s, stage, run.i);
    if (raw === undefined) continue;
    const name = sessionName(s.ref);
    const rl = s.slice.settings.raceLength;
    const o = e.observe(raw, readIn(name), run.i.ctx);
    const all: [ValueRef, Observation][] = [...(Object.entries(o.values) as [ValueRef, Observation][]), ...normalObservations({ values: {}, blocks: o.blocks })];
    for (const [ref, obs] of all) {
      const [profile, key] = splitRef(ref);
      const d = kind1.find((x) => x.key === key);
      if (d === undefined) continue;
      const at = isPerRaceLength(d) && rl !== 'unknown' ? `${key}#${rl}` : key;
      const target = refOf(profile, at);
      byRef.set(target, [...(byRef.get(target) ?? []), { session: name, obs, from: s }]);
    }
  }
  const current = (p: ProfileId, k: EntryKey): ProfileValue | undefined => read(p, k);
  const learned = run.learned[stage];
  // every profile of the stage an entry's observations name, learned or not (the cut, R44: a stage's own profiles only)
  const observedProfiles = new Map<EntryKey, Set<ProfileId>>();
  for (const ref of byRef.keys()) {
    const [profile, at] = splitRef(ref);
    if ((stage === 'human') !== isHumanProfile(profile)) continue;
    const root = rootOf(at);
    observedProfiles.set(root, (observedProfiles.get(root) ?? new Set()).add(profile));
  }
  const terms = new Map<string, number>();
  const pushValues: Record<string, ProfileValues> = {};
  for (const t of targets) {
    const name = sessionName(t.ref);
    const values: ProfileValues = {};
    const rlT = t.slice.settings.raceLength;
    const kind = t.slice.kind === 'none' ? 'practice' : t.slice.kind;
    for (const d of kind1) {
      const profiles = new Set<ProfileId>([...[...learned].filter(([, byKey]) => byKey.has(d.key)).map(([p]) => p), ...(observedProfiles.get(d.key) ?? [])]);
      for (const profile of profiles) {
        if (isPopulation(profile)) continue;
        const rl = isPerRaceLength(d) ? rlT : 'unknown';
        const key = rl === 'unknown' ? d.key : `${d.key}#${rl}`;
        const byKey = learned.get(profile);
        // a profile with a learned value starts from it; one its round observes with nothing learned, from its resolved
        // value (the run's read: the declared default ± its spread; C62a "In a run")
        const learnedAny = byKey?.has(d.key) === true;
        const v = learnedAny ? byKey?.get(key) : read(profile, key);
        if (v === undefined || !v.value.known || isDeferred(d, profile, key)) continue;
        const record = (p: ProfileId): Record<EntryKey, ProfileValue> => {
          const r: Record<EntryKey, ProfileValue> = {};
          for (const suffix of ['tauRound', 'tauSession']) {
            const k = `${key}.${suffix}`;
            const x = current(p, k);
            if (x !== undefined) r[k] = x;
          }
          return r;
        };
        const above = profileAbove(profile);
        const taus = tausAt(record(profile), d.key, rl, above === null ? {} : record(above));
        const track = t.slice.association.track;
        const base = current(track, 'session-levels.base');
        const baseMs = d.key === 'session-levels.base' ? v.value.value : base !== undefined && base.value.known ? base.value.value : null;
        const scale = levelScale(d, baseMs);
        const slot = slotFor(d, profile, track);
        const difficulty = slot.role === 'ai' && t.slice.settings.aiDifficulty.known ? t.slice.settings.aiDifficulty.value : null;
        const termKey = `${profile}|${key}|${kind}|${difficulty}|${track}`;
        let termVar = terms.get(termKey);
        if (termVar === undefined) {
          const state: LapState = { progressLaps: 0, fuelKg: 0, setAgeLaps: 0, wearPct: 0, difficulty, race: kind === 'race' };
          const members = termMembers(run.i.entries, [e], d.key, slot, { kind, difficulty, raceLength: rl }, state, baseMs ?? 1);
          const coef = members.find((m) => m.ref === refOf(profile, key))?.coef ?? 0;
          termVar = coef === 0 ? v.total * v.total : termVariance(members, current) / (coef * coef);
          terms.set(termKey, termVar);
        }
        const levels = { tauRound: taus.round, tauSession: taus.session, nu: run.i.hyper.nu, scale };
        const mine = (byRef.get(refOf(profile, key)) ?? []).filter((o) => o.from.round === t.round && reads(t, o.from));
        const round = mine.map(({ session, obs }) => ({ session, obs }));
        const rate = d.unit === 'perLap';
        if (withPush) {
          const push = mine.filter((o) => isPush(o.from)).map(({ session, obs }) => ({ session, obs }));
          // a round without a push session has no push reference (D3: race mode learns from no race of it)
          if (push.length > 0) ((pushValues[name] ??= {})[profile] ??= {})[key] = roundLevelValue(v, termVar, levels, push, rate);
        }
        if (!learnedAny && round.length === 0) continue;
        const value = rate || round.some((o) => o.obs.kind === 'counts') ? rateSessionValue(v, termVar, levels, round, name) : sessionValue(v, termVar, levels, round, name);
        (values[profile] ??= {})[key] = value;
      }
    }
    out.set(name, values);
    if (withPush) pushOut.set(name, pushValues[name] ?? {});
  }
  return { values: out, push: pushOut };
}

// ---------------------------------------------------------------------------------------------------------------------
// Totals and provenance

/** Once the chain has run: totals by `chainCovariance` (math §8.1), provenance with fingerprints (math §9.2, §9.3). */
function finish(run: Run): ChainResult {
  const merged = new Map<ValueRef, ProfileValue>();
  for (const stage of STAGES) for (const [profile, byKey] of run.learned[stage]) for (const [key, v] of byKey) merged.set(refOf(profile, key), v);
  const totals = chainTotals(merged);
  const statsFingerprints: Record<string, string> = {};
  // by `<estimator>/<session>`: the AI stage's statistic (else the human one's); with both, the human one's also under `…/human`
  for (const [k, s] of run.statsRead) {
    statsFingerprints[k] = fingerprint(JSON.stringify(s.ai ?? s.human ?? null));
    if (s.ai !== undefined && s.human !== undefined) statsFingerprints[`${k}/human`] = fingerprint(JSON.stringify(s.human));
  }
  const statsOf = (id: EstimatorId, ref: SessionRef, stage: Stage): string => {
    const k = `${id}/${sessionName(ref)}`;
    return (stage === 'human' ? statsFingerprints[`${k}/human`] : undefined) ?? statsFingerprints[k] ?? '';
  };
  const finalOf = (ref: ValueRef): ProfileValue | undefined => {
    const v = merged.get(ref);
    if (v === undefined) return run.i.declared(...splitRef(ref));
    return { ...v, total: totals.get(ref) ?? v.total };
  };
  const values: ProfileValues = {};
  const noData: ValueRef[] = [];
  for (const [ref, v] of merged) {
    const [profile, key] = splitRef(ref);
    const p = run.provenance.get(ref);
    const source = v.source.kind === 'learned' ? v.source : learnedSource();
    const used: Record<ValueRef, string> = {};
    for (const r of [...(p?.used ?? []), ...(Object.keys(source.used) as ValueRef[])]) {
      if (r !== ref) used[r] = valueFingerprint(finalOf(r));
      // its own ref: the file value it was pulled toward (R85), its declared default
      else if (run.fileUsed.has(ref)) used[r] = valueFingerprint(run.i.declared(profile, key));
    }
    const e = p?.estimator;
    const against = e === undefined
      ? ''
      : [...new Set(Object.values(e.parents[rootOf(key)] ?? {}).flatMap((x) => (x !== null && 'zeroPoint' in x ? [x.zeroPoint] : [])))].sort().join(',');
    const out: ProfileValue = {
      ...v,
      total: totals.get(ref) ?? v.total,
      source: {
        kind: 'learned',
        sessions: (p?.sessions ?? []).map((s) => ({ ref: s.ref, stats: e === undefined ? '' : statsOf(e.id, s.ref, p?.stage ?? 'ai') })),
        used,
        hyper: run.i.hyper,
        against,
        gameVersion: run.newest.gameVersion,
        estimatorVersion: e?.version ?? 0,
        learnedAt: run.learnedAt,
        ...(source.noData === true && { noData: true as const }),
      },
    };
    if (source.noData === true) noData.push(ref);
    (values[profile] ??= {})[key] = out;
  }
  const bySession: Record<string, ProfileValues> = {};
  for (const stage of STAGES) {
    for (const perEstimator of run.bySession[stage].values()) {
      for (const [name, byProfile] of perEstimator) {
        const into = (bySession[name] ??= {});
        for (const [profile, byKey] of Object.entries(byProfile)) {
          if ((stage === 'human') !== isHumanProfile(profile)) continue;
          into[profile] = { ...into[profile], ...byKey };
        }
      }
    }
  }
  return { values, bySession, statsFingerprints, noData, newestSession: run.newest.ref, gameVersion: run.newest.gameVersion };
}

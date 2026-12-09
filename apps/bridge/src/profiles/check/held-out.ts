// The held-out check (race model Plan 1 Task M11; design §13, math §8.1; C62a, C86): for each held-out session (or
// round) the estimator's statistic of every other training session (the total less the held-out ones, `subtract`,
// exact on per-session statistics) is estimated and compared, per profile and entry the held-out session concerns,
// with that session's own value, its `observe(measure(session))` (contract change 5). A row is scored against the new
// session's predictive (D1: R35's new-session start, its Student-t convolved with the observation's variance; D2: a
// count's events Poisson given its exposure at the t-distributed rate; R87: a stop's level by the odds' predictive
// mixture), by its PIT; `coverage80` = the share of rows whose PIT lies in [0.1, 0.9], beside it the per-unit (cluster)
// coverage (D13). A session of an open round is never learned from (C62a) but may be predicted; one session listed by
// two feeds counts once (by session uid + weekend id). The rows are summed up as a whole, by role and by race-length
// setting (R50, R56). Pure: no I/O (C2); every random draw (a randomised PIT) from a generator seeded by the fold.
import {
  isPerRaceLength,
  known,
  profileAbove,
  profileKindOf,
  RACE_LENGTHS,
  unknown,
  type EntryDeclaration,
  type EntryKey,
  type Known,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import { levelScale, rateSessionValue, sessionValue, termMembers, termVariance, type LapState, type LevelScale, type Neutral, type TermSlot } from '@pitwall/analysis';
import {
  chainOrder,
  createRng,
  type CategoricalObservation,
  type DeepReadonly,
  type Estimator,
  type EstimatorCtx,
  type EstimatorId,
  type Observation,
  type ProfileValues,
  type ReadValue,
  type Rng,
  type SessionSlice,
} from '@pitwall/engine/readers';
import { heldLevelRead, isHumanProfile, runChain, sessionName, STAGES, statOf, type ChainInput, type ChainResult, type ChainSession, type Stage } from '../learn/chain.ts';
import type { Worker as FoldThread } from 'node:worker_threads';
import type { ResolvedValue } from '../resolve.ts';
import { countCdf, levelChances, levelPit, predictiveCdf, randomisedPit, seedOf, type OddsPredictive } from './predictive.ts';

/** The two-sided 80 % normal quantile (a normal predictive's |z| ≤ this ⇔ its PIT in [0.1, 0.9]). */
export const Z80 = 1.2815515655446004;

/** One stored session as the check reads it: its slice, its round's id, and whether that round is open (a race of it not stored complete). */
export type HeldOutSession = { ref: SessionRef; slice: DeepReadonly<SessionSlice>; round: string; open: boolean };

/**
 * One held-out value: `held` = the held-out unit (a session as `<sessionUid>/<weekendId>`, or a round's id);
 * `predicted` = the new session's start from every other training session (D1; R35); `measured` = the held-out
 * session's own value (`observe`); `z` = (measured − predicted) / √(predicted.total² + the observation's variance);
 * `role` = the profile's driver role. A count row (D2): `measured` its events N, `predicted` E · λ̂ (the fold's rate at
 * the held setting) ± E × the new session's rate spread. A stop row (R87; one per event of a categorical observation,
 * under the first ref of its `joint`): `measured` the stop's posterior mean level (1 … K), `predicted` the predictive
 * mixture's mean level ± its sd.
 */
export type HeldOutRow = {
  held: string;
  profile: ProfileId;
  key: EntryKey;
  role: HeldOutRole;
  predicted: ProfileValue;
  measured: Known<number>;
  z: Known<number>;
  /**
   * The measured value's PIT under the row's predictive (D1, D2, R87): a normal row's the new session's start
   * convolved with the observation's variance; a count row's randomised; a stop row's randomised over its levels.
   * Inside the 80 % interval: in [0.1, 0.9].
   */
  pit?: Known<number>;
  /** A count row's exposure E (D2). */
  exposure?: number;
};

/**
 * A held-out row's driver role (handoff §7a): an AI driver's profile, a person's, or none (every other profile); a
 * population's rows by the stage that learns them (D12): the AI driver population's 'ai', driver defaults' 'human',
 * a track's, car's or tyre's population by the stage of the frames observed.
 */
export type HeldOutRole = 'ai' | 'human' | 'none';

/** The held-out numbers of a part of the rows. */
export type HeldOutSummary = {
  meanAbs: Known<number>;
  coverage80: Known<number>;
  n: number;
  /**
   * The per-session (cluster) coverage beside the row coverage (D13; under leave-round a cluster is the round):
   * `clusters` the held-out units (`HeldOutRow.held`) with a scored row; `clusterCoverage80` the mean over them of each
   * unit's share of its rows inside; `clusterSe` the sample standard deviation of those shares / √clusters (unknown
   * below two clusters). The chain's check gives them; the single estimator's `heldOut` not.
   */
  clusters?: number;
  clusterCoverage80?: Known<number>;
  clusterSe?: Known<number>;
};

/**
 * The check's result: every held-out value; `n` the values with a known PIT; `meanAbs` their mean |measured −
 * predicted| (in the entry's unit); `coverage80` the share whose PIT lies in [0.1, 0.9]; `fitted` the estimate over
 * every training session (what learning would save), each estimator's own entry set (D12); `skipped` the held-out
 * values without a prediction (no fold value and no declared default). Without a known PIT (`n` = 0), `meanAbs` and
 * `coverage80` are `unknown('insufficientData')` (C3).
 */
export type HeldOutResult = Pick<HeldOutSummary, 'clusters' | 'clusterCoverage80' | 'clusterSe'> & {
  perHeldOut: HeldOutRow[];
  meanAbs: Known<number>;
  coverage80: Known<number>;
  n: number;
  fitted: ProfileValues;
  skipped: number;
  /** The rows split by role (handoff §7a). */
  byRole: Record<HeldOutRole, HeldOutSummary>;
  /** The rows split by their held-out session's race-length setting, pooled across tracks (R50, R56). */
  byRaceLength: Record<RaceLength | 'unknown', HeldOutSummary>;
  /** The pooled line of a count estimator's rows (D2): ΣN against ΣE·λ̂; absent without count rows. */
  pooledCounts?: { events: number; expected: number };
};

/** A held-out session's name in `HeldOutRow.held`: `<sessionUid>/<weekendId>`. */
export const heldName = (ref: SessionRef): string => sessionName(ref);

/** A row's predictive (D1): the predicted value, its ν (∞: a normal) and the level's scale the PIT is taken on; `learned` the value it starts from. */
type Start = { predicted: ProfileValue; nu: number; scale: LevelScale; learned?: ProfileValue };

/**
 * A normal row's z and PIT (D1): z = (observed − predicted) / √(predicted.total² + variance); the PIT of the observed
 * value under the predictive (a t of ν with the predicted spread, on the level's scale) convolved with the
 * observation's normal error; both unknown with an unknown prediction or no spread (C3).
 */
function scoreOf(start: Start, observed: number, variance: number): { z: Known<number>; pit: Known<number> } {
  const p = start.predicted;
  const none = { z: unknown('insufficientData'), pit: unknown('insufficientData') };
  if (!p.value.known || !Number.isFinite(observed)) return none;
  const spread = Math.sqrt(p.total ** 2 + variance);
  if (!(spread > 0)) return none;
  const z = known((observed - p.value.value) / spread, 0);
  if (start.scale.unit !== 'log') return { z, pit: known(predictiveCdf(observed, p.value.value, p.total, variance, start.nu), 0) };
  // a log level: the predictive and the observation on the log scale (the spreads linearised, as `sessionValue` gives them)
  if (!(observed > 0 && p.value.value > 0)) return none;
  return { z, pit: known(predictiveCdf(Math.log(observed), Math.log(p.value.value), p.total / p.value.value, variance / (observed * observed), start.nu), 0) };
}

const ENTRY_SCALE: LevelScale = { unit: 'entry' };

/** The held-out check of `estimator` over `sessions`, leaving out one session or one round at a time; `read` gives both its prior and the values it fixes. */
export function heldOut(
  estimator: Estimator<unknown>,
  sessions: readonly HeldOutSession[],
  leave: 'session' | 'round',
  read: ReadValue,
  ctx: EstimatorCtx,
): HeldOutResult {
  // One session, one count: the first listing of a session uid + weekend id is the one read.
  const seen = new Set<string>();
  const once = sessions.filter((s) => {
    const name = heldName(s.ref);
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const measured = once.map((s) => ({ session: s, stat: estimator.measure(s.slice, ctx) }));
  const combineAll = (xs: readonly { stat: unknown }[]): unknown => xs.reduce<unknown>((acc, x) => estimator.combine(acc, x.stat), estimator.empty);

  // The training sets: every session of a closed round (C62a: an open round is never learned from).
  const total = combineAll(measured.filter((m) => !m.session.open));
  const fitted = estimator.estimate(total, read, read, ctx);

  const units = new Map<string, typeof measured>();
  for (const m of measured) {
    const name = leave === 'session' ? heldName(m.session.ref) : m.session.round;
    units.set(name, [...(units.get(name) ?? []), m]);
  }

  const own = new Set<EntryKey>(estimator.entries);
  const perHeldOut: HeldOutRow[] = [];
  /** Each row's held-out session's race-length setting, by row (a round's rows come from several sessions). */
  const settingOfRow: (RaceLength | 'unknown')[] = [];
  let skipped = 0;
  for (const [held, members] of units) {
    const training = members.filter((m) => !m.session.open);
    // the other closed sessions combined from scratch: `subtract` removes only the last sessions combined (math §8, C86)
    const rest = training.length === 0 ? total : combineAll(measured.filter((m) => !m.session.open && !training.includes(m)));
    const predictedValues = training.length === 0 ? fitted : estimator.estimate(rest, read, read, ctx);
    for (const m of members) {
      for (const { profile, key, observation } of observedValues(estimator.observe(m.stat, read, ctx))) {
        if (!own.has(key)) continue;
        const predicted = predictedValues[profile]?.[key];
        // A profile with no data outside the held-out unit has no prediction; a count observation has its rate
        // estimator's own check (Q2 a): neither gives a row.
        if (predicted === undefined || observation.kind !== 'normal') {
          skipped += 1;
          continue;
        }
        // a lone estimator declares no levels: its predictive is the learned value ± its total, a normal (D1)
        const { z, pit } = scoreOf({ predicted, nu: Infinity, scale: ENTRY_SCALE }, observation.value, observation.variance);
        perHeldOut.push({ held, profile, key, role: roleOf(profile, 'ai'), predicted, measured: known(observation.value, 0), z, pit });
        settingOfRow.push(m.session.slice.settings.raceLength);
      }
    }
  }

  const all = summaryOf(perHeldOut);
  const byRole = Object.fromEntries(ROLES.map((role) => [role, summaryOf(perHeldOut.filter((r) => r.role === role))])) as Record<HeldOutRole, HeldOutSummary>;
  const byRaceLength = Object.fromEntries(
    [...RACE_LENGTHS, 'unknown' as const].map((setting) => [setting, summaryOf(perHeldOut.filter((_, i) => settingOfRow[i] === setting))]),
  ) as Record<RaceLength | 'unknown', HeldOutSummary>;
  return { perHeldOut, ...all, fitted, skipped, byRole, byRaceLength };
}

/**
 * The check of every estimator in chain order (race model Plan 2 Task M7a; design §13): one result per estimator, its
 * rows held out by `leave`; `folds` the held-out units (sessions or rounds).
 */
export type HeldOutChainResult = { byEstimator: Record<EstimatorId, HeldOutResult>; folds: number };

/**
 * The held-out check onto the chain (M7a): per fold `runChain` on the training sessions (every estimator in chain
 * order; statistics measured once, through `input.stats`, whatever the folds); each held-out session's `measured` its
 * `observe` of its statistic, per stage, with the fold's learned values as reads (else the declared defaults), each
 * `levelReads` entry at the session's own value (`foldRows`); a row
 * per value of the estimator's own entries the fold predicts (at the session's setting for a per-setting entry, R68).
 */
export function heldOutChain(input: ChainInput, leave: 'session' | 'round'): HeldOutChainResult {
  const plan = foldPlan(input.sessions, leave);
  const full = runChain({ ...input, sessions: plan.once });
  return assembleFolds(input, full, plan.units.map((unit) => foldRows(input, plan.once, unit)), plan.units.length);
}

/** One held-out unit: its name (`HeldOutRow.held`) and its sessions by `heldName`. */
export type FoldUnit = { held: string; members: string[] };

/**
 * The check's folds: every session once (the first listing of a session uid + weekend id), the held-out units in the
 * sessions' listing order (deterministic: `--max-folds n` runs the first n).
 */
export type FoldPlan = { once: ChainSession[]; units: FoldUnit[] };

export function foldPlan(sessions: readonly ChainSession[], leave: 'session' | 'round'): FoldPlan {
  const seen = new Set<string>();
  const once = sessions.filter((s) => {
    const name = heldName(s.ref);
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const units = new Map<string, string[]>();
  for (const s of once) {
    const name = leave === 'session' ? heldName(s.ref) : s.round;
    units.set(name, [...(units.get(name) ?? []), heldName(s.ref)]);
  }
  return { once, units: [...units].map(([held, members]) => ({ held, members })) };
}

/** One fold's rows per estimator: its rows, each row's session setting (R50, R56), its skipped values. */
export type FoldRows = Record<EstimatorId, { rows: HeldOutRow[]; settings: (RaceLength | 'unknown')[]; skipped: number }>;

/**
 * One fold: `runChain` on the training sessions (`once` less the unit's), combined from scratch; each
 * held-out session's `observe` per stage read as `runChain` reads a session it learns from: each `levelReads` entry at
 * that session's own value (`sessionValue` from the fold's learned value and its round's sessions, training or held,
 * that started before it, and its own, computed by the fold, `RunOptions.held`, ties by `once`'s order,
 * `RunOptions.listing`; R40, C62a "In a run", CHECKEARLY), every other read the fold's learned value (else the
 * declared default); a row per value of an estimator's own entries (at the session's setting for a per-setting entry,
 * R68), predicted from the fold's value, else, for a profile without data outside the unit, from the value a run reads
 * of it (its declared default; R85: scored like any other), at the new session's start (D1, `startOf`). A count
 * observation gives a count row (D2), a categorical one a row per event (R87), each scored by a randomised PIT drawn
 * from a generator seeded by the unit and the estimator (C2: the same at any thread count).
 */
export function foldRows(input: ChainInput, once: readonly ChainSession[], unit: FoldUnit): FoldRows {
  const order = chainOrder(input.estimators);
  const inUnit = new Set(unit.members);
  const members = once.filter((s) => inUnit.has(heldName(s.ref)));
  const training = once.filter((s) => !inUnit.has(heldName(s.ref)));
  // the held-out sessions' own session values computed by the fold as its training sessions' (R40; CHECKLEVEL)
  const fold = training.some((s) => !s.open) ? runChain({ ...input, sessions: training }, { held: members, listing: once }) : undefined;
  const base: ReadValue = (profile, key) => fold?.values[profile]?.[key] ?? input.declared(profile, key);
  const entryOf = new Map(input.entries.map((d) => [d.key, d]));
  const out: FoldRows = Object.fromEntries(order.map((e) => [e.id, { rows: [], settings: [], skipped: 0 }]));
  for (const e of order) {
    const acc = out[e.id] as FoldRows[string];
    const own = new Set<EntryKey>(e.entries);
    const rng = createRng(seedOf(`${unit.held}|${e.id}`));
    for (const m of members) {
      const rl = m.slice.settings.raceLength;
      const atOf = (key: EntryKey): EntryKey => {
        const d = entryOf.get(key);
        return d !== undefined && isPerRaceLength(d) && rl !== 'unknown' ? `${key}#${rl}` : key;
      };
      const starts = new Map<string, Start | undefined>();
      const startAt = (profile: ProfileId, key: EntryKey, rate: boolean): Start | undefined => {
        const at = atOf(key);
        const id = `${profile}|${at}`;
        if (!starts.has(id)) {
          const learned = base(profile, at);
          starts.set(id, learned === undefined ? undefined : startOf({ e, d: entryOf.get(key), profile, at, learned, read: base, session: m, entries: input.entries, nu: input.hyper.nu, rate }));
        }
        return starts.get(id);
      };
      for (const stage of STAGES) {
        const stat = statOf(e, m, stage, input);
        if (stat === undefined) continue;
        // each levelReads entry at the held-out session's own value, every other read the fold's (else declared)
        const read = fold === undefined ? base : heldLevelRead(fold, e, stage, base);
        for (const { profile, key, observation } of observedValues(e.observe(stat, read, input.ctx))) {
          if (!own.has(key) || (stage === 'human') !== isHumanProfile(profile)) continue;
          const role = roleOf(profile, stage);
          const push = (row: Omit<HeldOutRow, 'held' | 'profile' | 'key' | 'role'>): void => {
            acc.rows.push({ held: unit.held, profile, key, role, ...row });
            acc.settings.push(rl);
          };
          if (observation.kind === 'categorical') {
            // one row per event, under the first ref of its joint odds (the same observation is keyed under each)
            if (`${profile}|${key}` !== observation.joint[0]) continue;
            const odds = observation.joint.map((r) => {
              const [p, k] = splitRef(r);
              return startAt(p, k, false);
            });
            if (odds.some((s) => s === undefined)) {
              acc.skipped += observation.posteriors.length;
              continue;
            }
            for (const row of stopRows(observation, odds as Start[], rng)) push(row);
            continue;
          }
          const start = startAt(profile, key, observation.kind === 'counts');
          if (start === undefined) {
            acc.skipped += 1;
            continue;
          }
          push(observation.kind === 'counts' ? countRow(start, observation.events, observation.exposure, rng) : { predicted: start.predicted, measured: known(observation.value, 0), ...scoreOf(start, observation.value, observation.variance) });
        }
      }
    }
  }
  return out;
}

/** What `startOf` reads of a row's value. */
type StartInput = {
  e: Estimator<unknown>;
  d: EntryDeclaration | undefined;
  profile: ProfileId;
  /** The held key (with `#<rl>` for a per-setting entry). */
  at: EntryKey;
  learned: ProfileValue;
  /** The fold's value (else the declared default). */
  read: ReadValue;
  session: ChainSession;
  entries: readonly EntryDeclaration[];
  /** ν where the session τ records none (a declared τ): the run's hyper. */
  nu: number;
  /** A count entry's value: its levels on the log-rate (R43). */
  rate: boolean;
};

/**
 * D1: a value's predictive in a new session, R35's new-session start: for a kind-1 value of a profile that is no
 * population, `sessionValue(learned, termVar, its τs at the held setting, [], 'new')` (a count entry's
 * `rateSessionValue`), the τs the profile's (`<at>.tauRound`, `.tauSession`), else its population's, ν the session τ's
 * recorded ν; termVar the term's variance (R45: `termMembers` at the held session; the value's total² when it is the
 * term's only member). Every other value (no levels): the learned value ± its total, a normal (ν = ∞).
 */
function startOf(o: StartInput): Start {
  const plainStart: Start = { predicted: undated(o.learned), nu: Infinity, scale: ENTRY_SCALE, learned: o.learned };
  const { d, profile, at, learned, read } = o;
  if (d === undefined || d.kind !== 1 || isPopulation(profile) || !learned.value.known) return plainStart;
  const above = profileAbove(profile);
  const tau = (suffix: 'tauRound' | 'tauSession'): ProfileValue | undefined => read(profile, `${at}.${suffix}`) ?? (above === null ? undefined : read(above, `${at}.${suffix}`));
  const round = tau('tauRound');
  const session = tau('tauSession');
  if (round === undefined || session === undefined || !round.value.known || !session.value.known) return plainStart;
  const nu = session.source.kind === 'learned' ? session.source.hyper.nu : o.nu;  const slice = o.session.slice;
  const track = slice.association.track;
  const t = read(track, 'session-levels.base');
  const baseMs = d.key === 'session-levels.base' ? learned.value.value : t !== undefined && t.value.known ? t.value.value : null;
  const scale = o.rate ? ENTRY_SCALE : levelScale(d, baseMs);
  const slot = slotFor(d, profile, track);
  const kind = slice.kind === 'none' ? 'practice' : slice.kind;
  const difficulty = slot.role === 'ai' && slice.settings.aiDifficulty.known ? slice.settings.aiDifficulty.value : null;
  const state: LapState = { progressLaps: 0, fuelKg: 0, setAgeLaps: 0, wearPct: 0, difficulty, race: kind === 'race' };
  const members = termMembers(o.entries, [o.e], d.key, slot, { kind, difficulty, raceLength: slice.settings.raceLength }, state, baseMs ?? 1);
  const self = `${profile}|${at}`;
  const coef = members.find((m) => m.ref === self)?.coef ?? 0;
  const alone = members.every((m) => m.ref === self || m.coef === 0);
  const termVar = coef === 0 || alone ? learned.total ** 2 : termVariance(members, read) / (coef * coef);
  const predicted = o.rate
    ? rateSessionValue(learned, termVar, { tauRound: round.value.value, tauSession: session.value.value, nu }, [], 'new')
    : sessionValue(learned, termVar, { tauRound: round.value.value, tauSession: session.value.value, nu, scale }, [], 'new');
  return { predicted: undated(predicted), nu, scale, learned };
}

/**
 * D2: a count row: its events N given its exposure E; predicted E · λ̂ (the fold's rate) ± E × the new session's rate
 * spread; z = (N − E · λ̂) / √(E · λ̂ + (E · spread)²); a randomised PIT of N under the predictive: log λ a t (ν) at the
 * new session's start (its log-rate centre and spread), N Poisson(E · λ).
 */
function countRow(start: Start, events: number, exposure: number, rng: Rng): Omit<HeldOutRow, 'held' | 'profile' | 'key' | 'role'> {
  const s = start.predicted;
  const measured = known(events, 0);
  const none = { z: unknown('insufficientData'), pit: unknown('insufficientData') };
  const lambda = start.learned?.value.known === true ? start.learned.value.value : NaN;
  if (!s.value.known || !(s.value.value > 0) || !(lambda > 0) || !(exposure > 0)) return { predicted: s, measured, exposure, ...none };
  // the predicted count at the fold's rate λ̂; the PIT under the new session's start (its log-rate centre and spread)
  const mu = exposure * lambda;
  const predicted: ProfileValue = { ...s, value: known(mu, 0), total: exposure * s.total, own: exposure * s.total };
  const logMean = Math.log(s.value.value);
  const logSd = s.total / s.value.value;
  const pit = randomisedPit(countCdf(events - 1, exposure, logMean, logSd, start.nu), countCdf(events, exposure, logMean, logSd, start.nu), rng);
  const spread = Math.sqrt(mu + (exposure * s.total) ** 2);
  return { predicted, measured, exposure, z: spread > 0 ? known((events - mu) / spread, 0) : unknown('insufficientData'), pit: known(pit, 0) };
}

/**
 * R87: a categorical observation's rows, one per event: the level chances under the odds' new-session predictive (each
 * odds a t of ν at its start, plus the event's offsets; `levelChances`); `measured` the event's posterior mean level
 * (1 … K), `predicted` the chances' mean level ± their sd; a randomised PIT over the levels (the level drawn from the
 * posterior, supervisor ruling round 1 Q1 a).
 */
function stopRows(obs: CategoricalObservation, odds: readonly Start[], rng: Rng): Omit<HeldOutRow, 'held' | 'profile' | 'key' | 'role'>[] {
  const first = odds[0] as Start;
  const predictive: (OddsPredictive | null)[] = odds.map((s) => (s.predicted.value.known ? { mean: s.predicted.value.value, sd: s.predicted.total, nu: s.nu } : null));
  const none = { z: unknown('insufficientData'), pit: unknown('insufficientData') };
  const chancesOf = new Map<string, number[]>();
  return obs.posteriors.map((posterior, e) => {
    const total = posterior.reduce((a, b) => a + Math.max(0, b), 0);
    const measured = total > 0 ? known(posterior.reduce((a, q, i) => a + (i + 1) * Math.max(0, q), 0) / total, 0) : unknown('insufficientData');
    if (predictive.some((p) => p === null) || !measured.known) return { predicted: first.predicted, measured, ...none };
    const offsets = obs.offsets[e] ?? [];
    const id = offsets.join(',');
    let chances = chancesOf.get(id);
    if (chances === undefined) {
      chances = levelChances(predictive as OddsPredictive[], offsets);
      chancesOf.set(id, chances);
    }
    const mean = chances.reduce((a, p, i) => a + (i + 1) * p, 0);
    const sd = Math.sqrt(Math.max(0, chances.reduce((a, p, i) => a + (i + 1) ** 2 * p, 0) - mean * mean));
    const predicted: ProfileValue = { ...first.predicted, value: known(mean, 0), total: sd, own: sd, spreadKind: 'predictive' };
    const pit = known(levelPit(posterior, chances, rng), 0);
    return { predicted, measured, z: sd > 0 ? known((measured.value - mean) / sd, 0) : unknown('insufficientData'), pit };
  });
}

/** The term slot of a value (as the chain's session values take it): a driver's role by its profile, else an AI slot. */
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

const kindOf = (profile: ProfileId): string | null => {
  try {
    return profileKindOf(profile);
  } catch {
    return null;
  }
};

const isPopulation = (profile: ProfileId): boolean => POPULATION_KINDS.has(kindOf(profile) ?? '');

const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => {
  const at = ref.indexOf('|');
  return [ref.slice(0, at), ref.slice(at + 1)];
};

/** A learned value without its learning date: the check's report carries no time outside its `meta` (supervisor ruling, round 3 Q1 a). */
function undated(v: ProfileValue): ProfileValue {
  if (v.source.kind !== 'learned') return v;
  const { learnedAt: _date, ...source } = v.source;
  return { ...v, source: source as typeof v.source };
}

/** The check's result from the full run and its folds' rows (in fold order), `folds` the units they hold. */
export function assembleFolds(input: Pick<ChainInput, 'estimators' | 'entries'>, full: ChainResult, folds: readonly FoldRows[], count: number): HeldOutChainResult {
  const byEstimator: Record<EstimatorId, HeldOutResult> = {};
  const declared = entryOwner(new Map(input.entries.map((d) => [d.key, d])));
  const ownerOf = (key: EntryKey): EstimatorId | undefined => declared(key) ?? input.estimators.find((x) => x.entries.includes(rootKey(key)))?.id;
  for (const e of chainOrder(input.estimators)) {
    const rows = folds.flatMap((f) => f[e.id]?.rows ?? []);
    const settings = folds.flatMap((f) => f[e.id]?.settings ?? []);
    const skipped = folds.reduce((n, f) => n + (f[e.id]?.skipped ?? 0), 0);
    const fitted: ProfileValues = {};
    for (const [profile, byKey] of Object.entries(full.values)) {
      for (const [key, v] of Object.entries(byKey)) if (ownerOf(key) === e.id) (fitted[profile] ??= {})[key] = v;
    }
    const counts = rows.filter((r) => r.exposure !== undefined && r.measured.known && r.predicted.value.known);
    const pooledCounts =
      counts.length === 0
        ? undefined
        : { events: counts.reduce((a, r) => a + (r.measured as { value: number }).value, 0), expected: counts.reduce((a, r) => a + (r.predicted.value as { value: number }).value, 0) };
    byEstimator[e.id] = { perHeldOut: rows, ...summaryOf(rows), ...clustersOf(rows), fitted, skipped, ...splits(rows, settings), ...(pooledCounts !== undefined && { pooledCounts }) };
  }
  return { byEstimator, folds: count };
}

/**
 * D12: the estimator a fitted key belongs to: its own declaration's (a key the catalogue declares by name, as
 * `session-levels.base.tauSession`, is its estimator's), else its per-setting copy's entry's, else its root's.
 */
function entryOwner(byKey: ReadonlyMap<EntryKey, EntryDeclaration>): (key: EntryKey) => EstimatorId | undefined {
  return (key) => byKey.get(key)?.estimator ?? byKey.get(key.replace(/#[^.]*/, ''))?.estimator ?? byKey.get(rootKey(key))?.estimator;
}

/**
 * What a fold worker thread imports (`profiles check --threads`; CHECKSPEED): estimators are functions, never
 * structured-cloned, so a worker imports `moduleHref` and calls its `chainWork(args)` export, which gives the chain's
 * input without its sessions (handed over as data) and its statistics cache.
 */
export type FoldWork = { moduleHref: string; args: unknown };

/** `heldOutChainOnThreads`' input: the work a thread builds, the stored sessions, the held-out unit and the thread count (≥ 1). */
export type HeldOutThreadsOptions = { work: FoldWork; sessions: readonly ChainSession[]; leave: 'session' | 'round'; threads: number };

/**
 * `heldOutChain` with its folds on `threads` worker threads (CHECKSPEED; user 2026-11-28 Q3): the same result, row for
 * row and in the same order, at any thread count and completion order. The chain's input from `work`, here as in each thread.
 */
export async function heldOutChainOnThreads(o: HeldOutThreadsOptions): Promise<HeldOutChainResult> {
  const chain = await chainOfWork(o.work);
  return (await heldOutFolds({ chain, work: o.work, sessions: o.sessions, leave: o.leave, threads: o.threads })).result;
}

/** The chain's input a `FoldWork` module builds (`chainWork(args)`, sync or async). */
export async function chainOfWork(work: FoldWork): Promise<Omit<ChainInput, 'sessions' | 'stats'>> {
  const module = (await import(work.moduleHref)) as { chainWork: (args: unknown) => Omit<ChainInput, 'sessions' | 'stats'> | Promise<Omit<ChainInput, 'sessions' | 'stats'>> };
  return await module.chainWork(work.args);
}

/** A finished fold as `heldOutFolds` reports it: its index in fold order, its unit, its seconds, the process's RSS after it, its thread (1-based). */
export type FoldDone = { index: number; of: number; held: string; seconds: number; rssMb: number; thread: number };

export type HeldOutFoldsOptions = {
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  /** What each fold thread builds its chain from; needed with more than one thread. */
  work?: FoldWork;
  sessions: readonly ChainSession[];
  leave: 'session' | 'round';
  threads: number;
  /** Only the first n folds in fold order. */
  maxFolds?: number;
  onFull?: (seconds: number) => void;
  onFold?: (done: FoldDone) => void;
};

/**
 * The held-out check over the chain (`heldOutChain`) with the shell's options: the full run once, then the first
 * `maxFolds` folds (all without it), on `threads` worker threads (1: in this thread); statistics measured once, here,
 * and handed to every thread. `foldsTotal` the units of the whole check.
 */
export async function heldOutFolds(o: HeldOutFoldsOptions): Promise<{ result: HeldOutChainResult; foldsRun: number; foldsTotal: number }> {
  const stats = new Map<string, unknown>();
  const input: ChainInput = { ...o.chain, sessions: o.sessions, stats: { get: (k) => stats.get(k), set: (k, v) => void stats.set(k, v) } };
  const plan = foldPlan(o.sessions, o.leave);
  const units = plan.units.slice(0, Math.min(o.maxFolds ?? plan.units.length, plan.units.length));
  if (o.threads > 1 && o.work === undefined) throw new Error('heldOutFolds: more than one thread needs the work each thread builds its chain from');
  // the threads start (each loads its chain) while this one runs the full chain
  const pool = o.threads > 1 && units.length > 0 ? await startFoldThreads(o.work as FoldWork, Math.min(o.threads, units.length)) : undefined;
  try {
    const started = performance.now();
    const full = runChain({ ...input, sessions: plan.once });
    o.onFull?.((performance.now() - started) / 1000);
    let folds: FoldRows[];
    if (pool === undefined) {
      folds = units.map((unit, index) => {
        const t = performance.now();
        const rows = foldRows(input, plan.once, unit);
        o.onFold?.({ index, of: plan.units.length, held: unit.held, seconds: (performance.now() - t) / 1000, rssMb: rssMb(), thread: 1 });
        return rows;
      });
    } else {
      // every statistic a fold reads, measured here once (a thread never measures: it gets no projection)
      const order = chainOrder(input.estimators);
      for (const s of plan.once) for (const e of order) for (const stage of STAGES) statOf(e, s, stage, input);
      const onFold = o.onFold;
      folds = await pool.run<FoldRows>({ once: plan.once, stats: [...stats] }, units, { kind: 'rows' }, onFold === undefined ? undefined : (done) => onFold({ ...done, of: plan.units.length }));
    }
    return { result: assembleFolds(input, full, folds, units.length), foldsRun: units.length, foldsTotal: plan.units.length };
  } finally {
    await pool?.close();
  }
}

/** What a fold thread is started with (`fold-worker.ts`): the work it builds its chain from, at once. */
export type FoldWorkerData = { foldWorker: true; work: FoldWork };
/**
 * What a fold thread gets once the full run is done: the sessions without their projections (every statistic is in
 * `stats`, so none is measured there) and the statistics.
 */
export type FoldThreadInit = { once: ChainSession[]; stats: [string, unknown][] };
/**
 * What a fold thread computes of each fold: the check's rows (`foldRows`), or the closure's reads (`closureFoldReads`,
 * CLOSURETHREADS: the values the held round's rows read, as of each window start `asOf` names per session, D6; the rows
 * built in the main thread, which holds the projections).
 */
export type FoldJob = { kind: 'rows' } | { kind: 'closure'; levels: readonly string[]; asOf: Readonly<Record<string, readonly number[]>> };
/** The messages to a fold thread: its init (first, once), then each fold to run by its index in fold order. */
export type ToFoldWorker = ({ kind: 'init' } & FoldThreadInit) | { kind: 'fold'; index: number; unit: FoldUnit; job: FoldJob };
/** A fold's result (the job's: `FoldRows` or the closure's reads), or the error that stopped it. */
export type FromFoldWorker = { index: number; result: unknown; seconds: number; rssMb: number } | { index: number; error: string };

/** Started fold threads: `run` gives them the folds (once), each computed as `job` says; `close` ends them. */
export type FoldThreads = {
  run: <R>(init: FoldThreadInit, units: readonly FoldUnit[], job: FoldJob, onFold?: (done: Omit<FoldDone, 'of'>) => void) => Promise<R[]>;
  close: () => Promise<void>;
};


/**
 * Idle fold threads by the work they built their chain from (`workKey`): a thread loads the chain's modules once (most of
 * its start), so a later check of the same work in this process reuses it. An idle thread is unreferenced (the process
 * exits without waiting for it) and holds no run's data beyond its last init, replaced by the next.
 */
const idleThreads = new Map<string, FoldThread[]>();
const workKey = (work: FoldWork): string => `${work.moduleHref}\u0000${JSON.stringify(work.args)}`;

/**
 * `count` fold threads, idle ones of the same work first, the rest started now (each imports its chain meanwhile);
 * `run` hands each the init, then each fold to the next free thread in fold order; the result in fold order whatever
 * order they finish in. A thread's failure, also one before `run`, rejects it; `close` ends every thread after a
 * failure, else leaves them idle.
 */
export async function startFoldThreads(work: FoldWork, count: number): Promise<FoldThreads> {
  const { Worker } = await import('node:worker_threads');
  const key = workKey(work);
  const data: FoldWorkerData = { foldWorker: true, work };
  const idle = idleThreads.get(key) ?? [];
  const workers: FoldThread[] = idle.splice(0, count);
  while (workers.length < count) {
    const w = new Worker(new URL('./fold-worker.ts', import.meta.url), { workerData: data });
    // an idle thread's error ends it (its exit below); a leased thread's also fails its run (`onError`)
    w.on('error', () => {});
    // a thread that ends is never idle again
    w.on('exit', () => {
      const list = idleThreads.get(key);
      if (list?.includes(w) === true) list.splice(list.indexOf(w), 1);
    });
    workers.push(w);
  }
  let failed: Error | undefined;
  let fail: (error: Error) => void = (error) => void (failed ??= error);
  const onError = (error: Error): void => fail(error);
  const onExit = (code: number): void => fail(new Error(`a fold thread exited with code ${code}`));
  for (const w of workers) {
    w.ref();
    w.on('error', onError);
    w.on('exit', onExit);
  }
  const run = <R>(init: FoldThreadInit, units: readonly FoldUnit[], job: FoldJob, onFold?: (done: Omit<FoldDone, 'of'>) => void): Promise<R[]> =>
    new Promise<R[]>((resolve, reject) => {
      if (failed !== undefined) return reject(failed);
      fail = (error) => {
        failed ??= error;
        reject(error);
      };
      const out: R[] = new Array(units.length);
      let left = units.length;
      let next = 0;
      if (left === 0) return resolve(out);
      // an empty projection: a held session's copy as of a window start (D6) is cut from it, its statistics handed over
      const once = init.once.map((s) => ({ ...s, slice: { ...s.slice, projection: {} } })) as unknown as ChainSession[];
      const give = (w: FoldThread): void => {
        if (next >= units.length) return;
        const index = next++;
        w.postMessage({ kind: 'fold', index, unit: units[index] as FoldUnit, job } satisfies ToFoldWorker);
      };
      workers.forEach((w, k) => {
        w.on('message', (m: FromFoldWorker) => {
          if ('error' in m) return fail(new Error(`fold ${m.index + 1} (${units[m.index]?.held}): ${m.error}`));
          out[m.index] = m.result as R;
          onFold?.({ index: m.index, held: (units[m.index] as FoldUnit).held, seconds: m.seconds, rssMb: m.rssMb, thread: k + 1 });
          left -= 1;
          if (left === 0) resolve(out);
          else give(w);
        });
        w.postMessage({ kind: 'init', once, stats: init.stats } satisfies ToFoldWorker);
        give(w);
      });
    });
  return {
    run,
    close: async () => {
      fail = () => {};
      for (const w of workers) {
        w.removeAllListeners('message');
        w.off('error', onError);
        w.off('exit', onExit);
      }
      if (failed !== undefined) {
        await Promise.all(workers.map((w) => w.terminate()));
        return;
      }
      for (const w of workers) w.unref();
      idleThreads.set(key, [...(idleThreads.get(key) ?? []), ...workers]);
    },
  };
}

/** The process's resident memory now, in MB (every thread's). */
export const rssMb = (): number => Math.round(process.memoryUsage().rss / 2 ** 20);

/** A held key's entry: without a generated spread's suffix and without `#<rl>`. */
const rootKey = (key: EntryKey): EntryKey => {
  let k = key;
  while (/\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/.test(k)) k = k.replace(/\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/, '');
  const hash = k.indexOf('#');
  return hash < 0 ? k : k.slice(0, hash);
};

/** The rows split by role and by their session's race-length setting (R50, R56), each with its cluster coverage (D13). */
function splits(rows: readonly HeldOutRow[], settingOfRow: readonly (RaceLength | 'unknown')[]): Pick<HeldOutResult, 'byRole' | 'byRaceLength'> {
  const of = (part: readonly HeldOutRow[]): HeldOutSummary => ({ ...summaryOf(part), ...clustersOf(part) });
  const byRole = Object.fromEntries(ROLES.map((role) => [role, of(rows.filter((r) => r.role === role))])) as Record<HeldOutRole, HeldOutSummary>;
  const byRaceLength = Object.fromEntries([...RACE_LENGTHS, 'unknown' as const].map((setting) => [setting, of(rows.filter((_, i) => settingOfRow[i] === setting))])) as Record<
    RaceLength | 'unknown',
    HeldOutSummary
  >;
  return { byRole, byRaceLength };
}

const ROLES: readonly HeldOutRole[] = ['ai', 'human', 'none'];

/**
 * A profile's driver role: an AI driver's (`driver:ai:<id>`), a person's (`driver:person:<slug>`); a population's by the
 * stage that learns it (D12): the AI driver population's 'ai', driver defaults' 'human', every other population's the
 * stage of the frames observed; else none.
 */
const roleOf = (profile: ProfileId, stage: Stage): HeldOutRole => {
  if (profile.startsWith('driver:ai:')) return 'ai';
  if (profile.startsWith('driver:person:')) return 'human';
  const kind = kindOf(profile);
  if (kind === 'aiPopulation') return 'ai';
  if (kind === 'driverDefaults') return 'human';
  return isPopulation(profile) ? stage : 'none';
};

/** Every value an observation holds, by profile and entry: each single value, and each value of a block with its own variance (its covariance's diagonal). */
function observedValues(o: ReturnType<Estimator<unknown>['observe']>): { profile: ProfileId; key: EntryKey; observation: Observation }[] {
  const split = (ref: ValueRef): { profile: ProfileId; key: EntryKey } => {
    const at = ref.indexOf('|');
    return { profile: ref.slice(0, at), key: ref.slice(at + 1) };
  };
  const out = Object.entries(o.values).map(([ref, observation]) => ({ ...split(ref as ValueRef), observation }));
  for (const block of o.blocks) {
    block.refs.forEach((ref, i) => {
      out.push({ ...split(ref), observation: { kind: 'normal', value: block.values[i] as number, variance: block.covariance[i]?.[i] as number, df: block.df, sensitivities: block.sensitivities[ref] ?? {} } });
    });
  }
  return out;
}

/** The rows a summary counts: a known PIT, a known measured and predicted value. */
const scoredOf = (rows: readonly HeldOutRow[]): HeldOutRow[] => rows.filter((r) => r.pit?.known === true && r.measured.known && r.predicted.value.known);

/** Whether a scored row lies inside its 80 % predictive interval (D1): its PIT in [0.1, 0.9]. */
const inside80 = (r: HeldOutRow): boolean => {
  const pit = (r.pit as { value: number }).value;
  return pit >= 0.1 && pit <= 0.9;
};

/** The held-out numbers of `rows`: n with a known PIT, their mean |measured − predicted|, the share whose PIT lies in [0.1, 0.9]; unknown with none (C3). */
function summaryOf(rows: readonly HeldOutRow[]): HeldOutSummary {
  const scored = scoredOf(rows);
  const n = scored.length;
  if (n === 0) return { meanAbs: unknown('insufficientData'), coverage80: unknown('insufficientData'), n };
  const abs = scored.map((r) => Math.abs((r.measured as { value: number }).value - (r.predicted.value as { value: number }).value));
  return { meanAbs: known(abs.reduce((a, b) => a + b, 0) / n, 0), coverage80: known(scored.filter(inside80).length / n, 0), n };
}

/**
 * D13: the per-unit (cluster) coverage of `rows`: per held-out unit with a scored row its share inside; their mean and
 * its standard error (their sample sd / √units; unknown below two units); unknown with no unit (C3).
 */
function clustersOf(rows: readonly HeldOutRow[]): Required<Pick<HeldOutSummary, 'clusters' | 'clusterCoverage80' | 'clusterSe'>> {
  const byUnit = new Map<string, { inside: number; n: number }>();
  for (const r of scoredOf(rows)) {
    const c = byUnit.get(r.held) ?? { inside: 0, n: 0 };
    c.n += 1;
    if (inside80(r)) c.inside += 1;
    byUnit.set(r.held, c);
  }
  const shares = [...byUnit.values()].map((c) => c.inside / c.n);
  const k = shares.length;
  if (k === 0) return { clusters: 0, clusterCoverage80: unknown('insufficientData'), clusterSe: unknown('insufficientData') };
  const mean = shares.reduce((a, b) => a + b, 0) / k;
  const se = k < 2 ? unknown('insufficientData') : known(Math.sqrt(shares.reduce((a, s) => a + (s - mean) ** 2, 0) / (k - 1)) / Math.sqrt(k), 0);
  return { clusters: k, clusterCoverage80: known(mean, 0), clusterSe: se };
}

/** A resolved value without what it came from. */
const plain = ({ resolvedFrom: _from, ...value }: ResolvedValue): ProfileValue => value;

/**
 * The values the check starts from, as the profile store resolved them; with `fromNeutral` (the rediscovery check,
 * the amended default rule 4) every value whose entry `neutralOf` gives a neutral start is replaced by it, learned and
 * overridden ones too, so neither a good default nor an earlier learning hides a broken estimator; a game-stated entry
 * (a rating) keeps the value the game states. The caller's `neutralOf` names the checked estimator's own entries only:
 * the values it reads from upstream estimators stay as resolved.
 * A file-stated entry (R85, run5 revision §3): a profile whose committed file states its value (`fileValueOf`, a filed
 * track's declared default) keeps that file value, an input like a rating; every other profile (the population, a track
 * without a file value) starts at the entry's range middle (`rangeOf`) ± a quarter of the range (`fileStatedStart`);
 * its `<key>.fileCorrection` at its own neutral (`neutralOf`).
 */
export function startValues(
  resolved: Readonly<Record<ProfileId, Readonly<Record<EntryKey, ResolvedValue>>>>,
  o: {
    fromNeutral: boolean;
    neutralOf: (key: EntryKey) => Neutral | undefined;
    /** The value a committed file states for this profile's entry; `undefined` where none states one. */
    fileValueOf?: (profile: ProfileId, key: EntryKey) => ProfileValue | undefined;
    /** An entry's range (its declaration's). */
    rangeOf?: (key: EntryKey) => readonly [number, number] | undefined;
  },
): ReadValue {
  return (profile, key) => {
    const value = resolved[profile]?.[key];
    if (value === undefined) return undefined;
    const neutral = o.fromNeutral ? o.neutralOf(key) : undefined;
    if (neutral === undefined || 'gameStated' in neutral) return plain(value);
    if ('fileStated' in neutral) {
      const file = o.fileValueOf?.(profile, key);
      if (file !== undefined) return file;
      const range = o.rangeOf?.(key);
      if (range === undefined) throw new Error(`startValues: the file-stated entry ${key} has no range to start ${profile} from`);
      return fileStatedStart(range, neutral.note);
    }
    return neutralValue(neutral.value, neutral.spread, neutral.note);
  };
}

/** A neutral start as a declared value: `value` ± `spread`, rested on no session. */
export const neutralValue = (value: number, spread: number, note: string): ProfileValue => ({
  value: known(value, 0),
  total: spread,
  own: spread,
  df: 0,
  spreadKind: 'parameter',
  sensitivities: {},
  source: { kind: 'declared', from: `neutral: ${note}` },
  stale: false,
});

/**
 * R85's neutral start of a file-stated entry in a profile no file states it for (the population, a track without a
 * file value): the middle of the entry's range ± a quarter of the range (`neutral.ts`: absolute quantities the middle of
 * their range, spreads at least the range / 4).
 */
export const fileStatedStart = ([lo, hi]: readonly [number, number], note: string): ProfileValue =>
  neutralValue((lo + hi) / 2, (hi - lo) / 4, `${note}; no file states it here: the range middle`);

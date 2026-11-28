// The held-out check (race model Plan 1 Task M11; design §13, math §8.1; C62a, C86): for each held-out session (or
// round) the estimator's statistic of every other training session (the total less the held-out ones, `subtract`,
// exact on per-session statistics) is estimated and compared, per profile and entry the held-out session concerns,
// with that session's own value, its `observe(measure(session))` (contract change 5); `coverage80` = the share of
// held-out values inside the 80 % predictive interval (τ checked by leaving one out). A session of an open round is
// never learned from (C62a) but may be predicted; one session listed by two feeds counts once (by session uid +
// weekend id). The rows are summed up as a whole, by role and by race-length setting (R50, R56). Pure: no I/O (C2).
import { isPerRaceLength, known, RACE_LENGTHS, unknown, type EntryKey, type Known, type ProfileId, type ProfileValue, type RaceLength, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { Neutral } from '@pitwall/analysis';
import { chainOrder, type DeepReadonly, type Estimator, type EstimatorCtx, type EstimatorId, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { isHumanProfile, runChain, sessionName, STAGES, statOf, type ChainInput, type ChainSession } from '../learn/chain.ts';
import type { ResolvedValue } from '../resolve.ts';

/** The two-sided 80 % normal quantile: a held-out value is inside its 80 % interval when |z| ≤ this. */
export const Z80 = 1.2815515655446004;

/** One stored session as the check reads it: its slice, its round's id, and whether that round is open (a race of it not stored complete). */
export type HeldOutSession = { ref: SessionRef; slice: DeepReadonly<SessionSlice>; round: string; open: boolean };

/**
 * One held-out value: `held` = the held-out unit (a session as `<sessionUid>/<weekendId>`, or a round's id);
 * `predicted` = the estimate from every other training session; `measured` = the held-out session's own value
 * (`observe`); `z` = (measured − predicted) / √(predicted.total² + the observation's variance); `role` = the profile's driver role.
 */
export type HeldOutRow = { held: string; profile: ProfileId; key: EntryKey; role: HeldOutRole; predicted: ProfileValue; measured: Known<number>; z: Known<number> };

/** A held-out row's driver role (handoff §7a): an AI driver's profile, a person's, or none (every other profile). */
export type HeldOutRole = 'ai' | 'human' | 'none';

/** The held-out numbers of a part of the rows. */
export type HeldOutSummary = { meanAbs: Known<number>; coverage80: Known<number>; n: number };

/**
 * The check's result: every held-out value; `n` the values with a known z; `meanAbs` their mean |measured − predicted|
 * (in the entry's unit); `coverage80` the share with |z| ≤ `Z80`; `fitted` the estimate over every training session
 * (what learning would save); `skipped` the held-out values of profiles whose only data is in the held-out unit (no
 * prediction from the rest, so no row and not counted in `n`). Without a known z (`n` = 0), `meanAbs` and `coverage80`
 * are `unknown('insufficientData')` (C3).
 */
export type HeldOutResult = {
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
};

/** A held-out session's name in `HeldOutRow.held`: `<sessionUid>/<weekendId>`. */
export const heldName = (ref: SessionRef): string => sessionName(ref);

/** The observed value less the predicted one over √(predicted.total² + the observation's variance); unknown with an unknown prediction or no spread. */
function zOf(observed: number, variance: number, predicted: ProfileValue): Known<number> {
  if (!predicted.value.known || !Number.isFinite(observed)) return unknown('insufficientData');
  const spread = Math.sqrt(predicted.total ** 2 + variance);
  if (!(spread > 0)) return unknown('insufficientData');
  return known((observed - predicted.value.value) / spread, 0);
}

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
    const rest = training.length === 0 ? total : estimator.subtract(total, combineAll(training));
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
        perHeldOut.push({ held, profile, key, role: roleOf(profile), predicted, measured: known(observation.value, 0), z: zOf(observation.value, observation.variance, predicted) });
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
 * `observe` of its statistic, per stage, with the fold's learned values as reads (else the declared defaults); a row
 * per value of the estimator's own entries the fold predicts (at the session's setting for a per-setting entry, R68).
 */
export function heldOutChain(input: ChainInput, leave: 'session' | 'round'): HeldOutChainResult {
  const seen = new Set<string>();
  const once = input.sessions.filter((s) => {
    const name = heldName(s.ref);
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const order = chainOrder(input.estimators);
  const full = runChain({ ...input, sessions: once });
  const perEstimator = new Map(order.map((e) => [e.id, { rows: [] as HeldOutRow[], settings: [] as (RaceLength | 'unknown')[], skipped: 0 }]));
  const units = new Map<string, ChainSession[]>();
  for (const s of once) {
    const name = leave === 'session' ? heldName(s.ref) : s.round;
    units.set(name, [...(units.get(name) ?? []), s]);
  }
  const entryOf = new Map(input.entries.map((d) => [d.key, d]));
  for (const [held, members] of units) {
    const training = once.filter((s) => !members.includes(s));
    const fold = training.some((s) => !s.open) ? runChain({ ...input, sessions: training }) : undefined;
    const read: ReadValue = (profile, key) => fold?.values[profile]?.[key] ?? input.declared(profile, key);
    for (const m of members) {
      const rl = m.slice.settings.raceLength;
      for (const e of order) {
        const acc = perEstimator.get(e.id) as { rows: HeldOutRow[]; settings: (RaceLength | 'unknown')[]; skipped: number };
        const own = new Set<EntryKey>(e.entries);
        for (const stage of STAGES) {
          const stat = statOf(e, m, stage, input);
          if (stat === undefined) continue;
          for (const { profile, key, observation } of observedValues(e.observe(stat, read, input.ctx))) {
            if (!own.has(key) || (stage === 'human') !== isHumanProfile(profile)) continue;
            const d = entryOf.get(key);
            const at = d !== undefined && isPerRaceLength(d) && rl !== 'unknown' ? `${key}#${rl}` : key;
            const predicted = fold?.values[profile]?.[at];
            // a profile with no data outside the held-out unit has no prediction; a count observation has its rate check
            if (predicted === undefined || observation.kind !== 'normal') {
              acc.skipped += 1;
              continue;
            }
            acc.rows.push({ held, profile, key, role: roleOf(profile), predicted, measured: known(observation.value, 0), z: zOf(observation.value, observation.variance, predicted) });
            acc.settings.push(rl);
          }
        }
      }
    }
  }
  const byEstimator: Record<EstimatorId, HeldOutResult> = {};
  for (const e of order) {
    const { rows, settings, skipped } = perEstimator.get(e.id) as { rows: HeldOutRow[]; settings: (RaceLength | 'unknown')[]; skipped: number };
    const own = new Set<EntryKey>(e.entries);
    const fitted: ProfileValues = {};
    for (const [profile, byKey] of Object.entries(full.values)) {
      for (const [key, v] of Object.entries(byKey)) if (own.has(rootKey(key))) (fitted[profile] ??= {})[key] = v;
    }
    byEstimator[e.id] = { perHeldOut: rows, ...summaryOf(rows), fitted, skipped, ...splits(rows, settings) };
  }
  return { byEstimator, folds: units.size };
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
 * row and in the same order, at any thread count and completion order. Type-only stub of the test phase.
 */
export declare function heldOutChainOnThreads(o: HeldOutThreadsOptions): Promise<HeldOutChainResult>;

/** A held key's entry: without a generated spread's suffix and without `#<rl>`. */
const rootKey = (key: EntryKey): EntryKey => {
  let k = key;
  while (/\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/.test(k)) k = k.replace(/\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/, '');
  const hash = k.indexOf('#');
  return hash < 0 ? k : k.slice(0, hash);
};

/** The rows split by role and by their session's race-length setting (R50, R56). */
function splits(rows: readonly HeldOutRow[], settingOfRow: readonly (RaceLength | 'unknown')[]): Pick<HeldOutResult, 'byRole' | 'byRaceLength'> {
  const byRole = Object.fromEntries(ROLES.map((role) => [role, summaryOf(rows.filter((r) => r.role === role))])) as Record<HeldOutRole, HeldOutSummary>;
  const byRaceLength = Object.fromEntries(
    [...RACE_LENGTHS, 'unknown' as const].map((setting) => [setting, summaryOf(rows.filter((_, i) => settingOfRow[i] === setting))]),
  ) as Record<RaceLength | 'unknown', HeldOutSummary>;
  return { byRole, byRaceLength };
}

const ROLES: readonly HeldOutRole[] = ['ai', 'human', 'none'];

/** A profile's driver role: an AI driver's (`driver:ai:<id>`), a person's (`driver:person:<slug>`), else none. */
const roleOf = (profile: ProfileId): HeldOutRole => (profile.startsWith('driver:ai:') ? 'ai' : profile.startsWith('driver:person:') ? 'human' : 'none');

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

/** The held-out numbers of `rows`: n with a known z, their mean |measured − predicted|, the share with |z| ≤ Z80; unknown with none (C3). */
function summaryOf(rows: readonly HeldOutRow[]): HeldOutSummary {
  const scored = rows.filter((r) => r.z.known && r.measured.known && r.predicted.value.known);
  const n = scored.length;
  if (n === 0) return { meanAbs: unknown('insufficientData'), coverage80: unknown('insufficientData'), n };
  const abs = scored.map((r) => Math.abs((r.measured as { value: number }).value - (r.predicted.value as { value: number }).value));
  const inside = scored.filter((r) => Math.abs((r.z as { value: number }).value) <= Z80).length;
  return { meanAbs: known(abs.reduce((a, b) => a + b, 0) / n, 0), coverage80: known(inside / n, 0), n };
}

/** A resolved value without what it came from. */
const plain = ({ resolvedFrom: _from, ...value }: ResolvedValue): ProfileValue => value;

/**
 * The values the check starts from, as the profile store resolved them; with `fromNeutral` (the rediscovery check,
 * the amended default rule 4) every value whose entry `neutralOf` gives a neutral start is replaced by it, learned and
 * overridden ones too, so neither a good default nor an earlier learning hides a broken estimator; a game-stated entry
 * (a rating) keeps the value the game states. The caller's `neutralOf` names the checked estimator's own entries only:
 * the values it reads from upstream estimators stay as resolved.
 */
export function startValues(
  resolved: Readonly<Record<ProfileId, Readonly<Record<EntryKey, ResolvedValue>>>>,
  o: { fromNeutral: boolean; neutralOf: (key: EntryKey) => Neutral | undefined },
): ReadValue {
  return (profile, key) => {
    const value = resolved[profile]?.[key];
    if (value === undefined) return undefined;
    const neutral = o.fromNeutral ? o.neutralOf(key) : undefined;
    if (neutral === undefined || 'gameStated' in neutral) return plain(value);
    return {
      value: known(neutral.value, 0),
      total: neutral.spread,
      own: neutral.spread,
      df: 0,
      spreadKind: 'parameter',
      sensitivities: {},
      source: { kind: 'declared', from: `neutral: ${neutral.note}` },
      stale: false,
    };
  };
}

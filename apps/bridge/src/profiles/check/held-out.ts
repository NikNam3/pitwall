// The held-out check (race model Plan 1 Task M11; design §13, math §8.1; C62a, C86): for each held-out session (or
// round) the estimator's statistic of every other training session (the total less the held-out ones, `subtract`,
// exact on per-session statistics) is estimated and compared, per profile and entry the held-out session concerns,
// with that session's own `estimate(measure(session))`; `coverage80` = the share of held-out values inside the 80 %
// predictive interval (τ checked by leaving one out). A session of an open round is never learned from (C62a) but may
// be predicted; one session listed by two feeds counts once (by session uid + weekend id). Pure: no I/O (C2).
import { known, unknown, type EntryKey, type Known, type ProfileId, type ProfileValue, type RaceLength, type SessionRef } from '@pitwall/domain';
import type { Neutral } from '@pitwall/analysis';
import type { DeepReadonly, Estimator, EstimatorCtx, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import type { ResolvedValue } from '../resolve.ts';

/** The two-sided 80 % normal quantile: a held-out value is inside its 80 % interval when |z| ≤ this. */
export const Z80 = 1.2815515655446004;

/** One stored session as the check reads it: its slice, its round's id, and whether that round is open (a race of it not stored complete). */
export type HeldOutSession = { ref: SessionRef; slice: DeepReadonly<SessionSlice>; round: string; open: boolean };

/**
 * One held-out value: `held` = the held-out unit (a session as `<sessionUid>/<weekendId>`, or a round's id);
 * `predicted` = the estimate from every other training session; `measured` = the held-out session's own estimate;
 * `z` = (measured − predicted) / √(predicted.total² + the measured value's total²).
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
export const heldName = (ref: SessionRef): string => `${ref.sessionUid}/${ref.weekendId}`;

/** `x` less `y` over their spreads, unknown when either value is unknown or both spreads are 0. */
function zOf(measured: ProfileValue, predicted: ProfileValue): Known<number> {
  if (!measured.value.known || !predicted.value.known) return unknown('insufficientData');
  const spread = Math.sqrt(predicted.total ** 2 + measured.total ** 2);
  if (!(spread > 0)) return unknown('insufficientData');
  return known((measured.value.value - predicted.value.value) / spread, 0);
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
  let skipped = 0;
  for (const [held, members] of units) {
    const training = members.filter((m) => !m.session.open);
    const rest = training.length === 0 ? total : estimator.subtract(total, combineAll(training));
    const predictedValues = training.length === 0 ? fitted : estimator.estimate(rest, read, read, ctx);
    for (const m of members) {
      const ownEstimate = estimator.estimate(m.stat, read, read, ctx);
      for (const [profile, values] of Object.entries(ownEstimate)) {
        for (const [key, value] of Object.entries(values)) {
          if (!own.has(key)) continue;
          const predicted = predictedValues[profile]?.[key];
          if (predicted === undefined) {
            skipped += 1;
            continue;
          }
          // M12 implement phase: the role, and measured = observe(measure(session)) (contract change 5)
          perHeldOut.push({ held, profile, key, role: undefined as never, predicted, measured: value.value, z: zOf(value, predicted) });
        }
      }
    }
  }

  const scored = perHeldOut.filter((r) => r.z.known && r.measured.known && r.predicted.value.known);
  const n = scored.length;
  const abs = scored.map((r) => Math.abs((r.measured as { value: number }).value - (r.predicted.value as { value: number }).value));
  const inside = scored.filter((r) => Math.abs((r.z as { value: number }).value) <= Z80).length;
  return {
    perHeldOut,
    meanAbs: n === 0 ? unknown('insufficientData') : known(abs.reduce((a, b) => a + b, 0) / n, 0),
    coverage80: n === 0 ? unknown('insufficientData') : known(inside / n, 0),
    n,
    fitted,
    skipped,
    // M12 implement phase
    byRole: undefined as never,
    byRaceLength: undefined as never,
  };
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

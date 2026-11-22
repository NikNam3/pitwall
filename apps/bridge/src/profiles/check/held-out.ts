// The held-out check (race model Plan 1 Task M11; design §13, math §8.1; C62a, C86): for each held-out session (or
// round) the estimator's statistic of every other training session (the total less the held-out ones, `subtract`,
// exact on per-session statistics) is estimated and compared, per profile and entry the held-out session concerns,
// with that session's own `estimate(measure(session))`; `coverage80` = the share of held-out values inside the 80 %
// predictive interval (τ checked by leaving one out). A session of an open round is never learned from (C62a) but may
// be predicted; one session listed by two feeds counts once (by session uid + weekend id). Pure: no I/O (C2). Stub of
// the test phase.
import type { EntryKey, Known, ProfileId, ProfileValue, SessionRef } from '@pitwall/domain';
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
export type HeldOutRow = { held: string; profile: ProfileId; key: EntryKey; predicted: ProfileValue; measured: Known<number>; z: Known<number> };

/**
 * The check's result: every held-out value; `n` the values with a known z; `meanAbs` their mean |measured − predicted|
 * (in the entry's unit); `coverage80` the share with |z| ≤ `Z80`; `fitted` the estimate over every training session
 * (what learning would save).
 */
export type HeldOutResult = { perHeldOut: HeldOutRow[]; meanAbs: number; coverage80: number; n: number; fitted: ProfileValues };

/** A held-out session's name in `HeldOutRow.held`: `<sessionUid>/<weekendId>`. */
export const heldName = (ref: SessionRef): string => `${ref.sessionUid}/${ref.weekendId}`;

/** The held-out check of `estimator` over `sessions`, leaving out one session or one round at a time; `read` gives both its prior and the values it fixes. */
export function heldOut(
  estimator: Estimator<unknown>,
  sessions: readonly HeldOutSession[],
  leave: 'session' | 'round',
  read: ReadValue,
  ctx: EstimatorCtx,
): HeldOutResult {
  void estimator;
  void sessions;
  void leave;
  void read;
  void ctx;
  throw new Error('not implemented');
}

/**
 * The values the check starts from, as the profile store resolved them; with `fromNeutral` (the rediscovery check,
 * the amended default rule 4) every value resolved from its declared default is replaced by its entry's neutral start
 * (`neutralOf`); a game-stated entry (a rating) keeps the value the game states.
 */
export function startValues(
  resolved: Readonly<Record<ProfileId, Readonly<Record<EntryKey, ResolvedValue>>>>,
  o: { fromNeutral: boolean; neutralOf: (key: EntryKey) => Neutral | undefined },
): ReadValue {
  void resolved;
  void o;
  throw new Error('not implemented');
}

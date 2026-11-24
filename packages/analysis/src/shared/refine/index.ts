// Refinement through the levels (race model Plan 2 Task M8; math §3, §3.2, §10, §12; design §8, §10; R24a, R30, R35,
// R40, R43–R47, R49, R57, R61, R68, R72, R78; contract C31, C39, C41, C43, C62, C62a, C62c). TEST-PHASE STUB: the
// signatures M8 produces, so its tests typecheck; every function throws until the implement phase.
import type { CarKey, EntryDeclaration, EntryKey, Known, LevelDraw, ProfileId, ProfileValue, RaceLength, SessionKind, ValueRef } from '@pitwall/domain';
import type {
  CalculatorId,
  ChangeTrigger,
  DeepReadonly,
  EngineView,
  Estimator,
  EstimatorId,
  FrameRange,
  Observation,
  ProfileValues,
  QuickCalculator,
  ReadValue,
  SessionSlice,
  StoredSession,
} from '@pitwall/engine/readers';
import type { RefinedValues } from '../entries/refined.ts';
import type { LapState } from '../lap-formula/index.ts';

const notYet = (name: string): never => {
  throw new Error(`refine.${name}: not implemented (M8 test phase)`);
};

/**
 * The level's scale (P0's `levelUnit`; math §0, §2.2; review F2): the learned value, `termVar` and every observation go
 * onto it, are updated there and come back in the entry's unit. 'pctLap': x / T, variance / T² (`session-levels.base` in
 * ms, its τs in % of lap); 'log': ln x, variance / x² (wear, fuel, rates); 'entry': as is.
 */
export type LevelScale = { unit: 'entry' } | { unit: 'pctLap'; baseMs: number } | { unit: 'log' };

/** One observation of a level in a session (its session name, as `LevelDraw.observations[].session` holds it). */
export type RoundObservation = { session: string; obs: Observation };

/** The round part's output (`round:<id>`). */
export type RoundOutput = {
  /** The round level given the basis. */
  round: ProfileValues;
  /** θ_b per basis session: leave-b-out, then y_b. */
  bySession: Record<string, ProfileValues>;
  observations: Record<ValueRef, RoundObservation[]>;
};

/** The refined part's output (`refined:<id>`). */
export type LiveOutput = {
  /** θ_live: own conditional on the reads, total = chainCovariance's diagonal. */
  live: ProfileValues;
  /** The next session's value (math §3): `sessionValue(…, 'new')` with this session as one more round observation, built with session kind race. */
  next: ProfileValues;
  /** What C7 draws in a live race. */
  levels: LevelDraw[];
  /** The same with target 'new': what the planning pass hands C7. */
  nextLevels: LevelDraw[];
};

/** R45: the whole term's members with their coefficients (see the plan's M8 interface). */
export function termMembers(
  entries: readonly EntryDeclaration[],
  estimators: readonly Estimator<unknown>[],
  term: EntryKey,
  slot: { car: ProfileId; driver: ProfileId; role: 'ai' | 'human' },
  session: { kind: SessionKind; difficulty: number | null; raceLength: RaceLength | 'unknown' },
  state: LapState,
): { ref: ValueRef; coef: number }[] {
  void [entries, estimators, term, slot, session, state];
  return notYet('termMembers');
}

/** The variance of Σ coef · value over the members, by chainCovariance over the values `values` gives. */
export function termVariance(members: readonly { ref: ValueRef; coef: number }[], values: ReadValue): number {
  void [members, values];
  return notYet('termVariance');
}

/** The one meaning of "a value in a session" (math §3.2, R35). */
export function sessionValue(
  learned: ProfileValue,
  termVar: number,
  levels: { tauRound: number; tauSession: number; nu: number; scale: LevelScale },
  round: readonly RoundObservation[],
  target: string | 'new',
): ProfileValue {
  void [learned, termVar, levels, round, target];
  return notYet('sessionValue');
}

/** The level's scale of an entry; `baseMs` the track's T for a `pctLap` level. */
export function levelScale(e: EntryDeclaration, baseMs: number | null): LevelScale {
  void [e, baseMs];
  return notYet('levelScale');
}

/** `sessionValue` for a count entry (R43), through M2b's rateLevel (on the log-rate). */
export function rateSessionValue(
  learned: ProfileValue,
  termVar: number,
  levels: { tauRound: number; tauSession: number; nu: number },
  round: readonly RoundObservation[],
  target: string | 'new',
): ProfileValue {
  void [learned, termVar, levels, round, target];
  return notYet('rateSessionValue');
}

/** R47: the frames of basis session `b` that count for a driver role whose profile is now `profile`. */
export function basisRoleFrames(b: DeepReadonly<StoredSession>, seat: CarKey, role: 'ai' | 'human', profile: ProfileId): FrameRange[] {
  void [b, seat, role, profile];
  return notYet('basisRoleFrames');
}

/** 'round:<id>'. */
export const roundId = (e: EstimatorId): CalculatorId => {
  void e;
  return notYet('roundId');
};

/** 'refined:<id>'. */
export const refinedId = (e: EstimatorId): CalculatorId => {
  void e;
  return notYet('refinedId');
};

export function roundCalculator(e: Estimator<unknown>): QuickCalculator<Known<DeepReadonly<RoundOutput>>> {
  void e;
  return notYet('roundCalculator');
}

export function refinedCalculator(
  e: Estimator<unknown>,
  spec: { live: readonly ChangeTrigger[]; liveFrom?: { unit: CalculatorId; statistic: (output: unknown) => unknown } },
): QuickCalculator<Known<DeepReadonly<LiveOutput>>> {
  void [e, spec];
  return notYet('refinedCalculator');
}

/** F8's `<unit>-refined`: the union of its estimators' `live`; read only by consumers. */
export function unitRefinedCalculator<Out extends RefinedValues>(id: CalculatorId, estimators: readonly Estimator<unknown>[]): QuickCalculator<Known<DeepReadonly<Out>>> {
  void [id, estimators];
  return notYet('unitRefinedCalculator');
}

/** This session as a slice. */
export function liveSlice(view: EngineView): DeepReadonly<SessionSlice> {
  void view;
  return notYet('liveSlice');
}

/** The basis's sessions as slices, oldest first. */
export function basisSlices(view: EngineView): DeepReadonly<SessionSlice>[] {
  void view;
  return notYet('basisSlices');
}

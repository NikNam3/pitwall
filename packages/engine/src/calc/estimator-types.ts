// The estimator's shape (C62a, C86; math §8.1): one way per entry (or block of entries) from data to value and spreads,
// the same for learning, the basis and the live session. C31: `measure` and `combine` use no read value. Types only;
// the registry and the run snapshot reader are M1's (`estimators.ts`).
import type { Association, CarId, EntryKey, FrameNumber, Known, ParentRef, ProfileId, ProfileKind, ProfileValue, SessionKind, SessionRef, TrackData } from '@pitwall/domain';
import type { Projection } from '../log/types.ts';
import type { DeepReadonly } from '../util/deep-readonly.ts';
import type { EngineView } from './types.ts';

export type EstimatorId = string;
/** One stored or live session as an estimator reads it: its projection and what the final association gives each role. */
export type SessionSlice = {
  ref: SessionRef; feedCar: CarId; kind: SessionKind | 'none'; startedAt: string; projection: Projection;   // feedCar: whose stored projection was read
  settings: { aiDifficulty: Known<number>; equalCars: Known<boolean>; totalLaps: Known<number> };
  track: Known<DeepReadonly<TrackData>>; association: Association;
  /** frames per car slot that belong to its AI and to its human role (car-driver spans, C17, C26) */
  roleFrames: { car: CarId; ai: FrameRange[]; human: FrameRange[] }[];
};
export type FrameRange = { from: FrameNumber; to?: FrameNumber };
export type ReadValue = (profile: ProfileId, key: EntryKey) => ProfileValue | undefined;
/** Values by profile and entry: what `estimate` returns and `fromValue` takes. */
export type ProfileValues = Record<ProfileId, Record<EntryKey, ProfileValue>>;
/**
 * One estimator (math §8.1). Its entries may belong to profiles of different types and to population profiles: each
 * entry carries its own type and scope (F1's `EntryDeclaration`), so the estimator has no type of its own. A block
 * (several entries, `blockBecause` stated) solves all its values at once, across profiles: the cars (Σ C_c = 0), γ with
 * evolution, the levels T (each track), τ_W (track population) and δ_diff (AI driver population) (design §8).
 */
export type Estimator<S> = {
  id: EstimatorId; unit: string; entries: readonly EntryKey[]; blockBecause?: string; isolatedBy: string;
  reads: readonly EstimatorId[]; kind: 'quick' | 'incremental'; version: number;
  /** What each of its values shrinks toward, per kind of profile (C62a, contract change 4); `estimate` applies exactly this, which C86's "no data → parent" property checks. A kind left out: a root on its declared default. */
  parents: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>>;
  /** One session's statistic, over every profile the session's roles name for this estimator; uses no read value (C31). */
  measure(slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx): S;
  empty: S; combine(a: S, b: S): S; subtract(a: S, b: S): S; discount(s: S, factor: number): S;
  /** Every profile the statistic concerns, solved together (a block's covariance in each value's `block`); `prior` gives the current values it starts from, `read` the values it fixes. */
  estimate(s: S, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues;
  fromValue(v: Readonly<ProfileValues>): S;
};
export type EstimatorCtx = { config: EngineView['config'] };

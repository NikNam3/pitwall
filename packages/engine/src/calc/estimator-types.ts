// The estimator's shape (C62a, C86; math §8.1): one way per entry (or block of entries) from data to value and spreads,
// the same for learning, the basis and the live session. C31: `measure` and `combine` use no read value. Types only;
// the registry and the run snapshot reader are M1's (`estimators.ts`).
import type { Association, CarId, EntryKey, FrameNumber, Known, LearnHyper, ParentRef, ProfileId, ProfileKind, ProfileValue, RaceLength, SessionKind, SessionRef, TrackData, ValueRef } from '@pitwall/domain';
import type { Projection } from '../log/types.ts';
import type { DeepReadonly } from '../util/deep-readonly.ts';
import type { EngineView } from './types.ts';

export type EstimatorId = string;
/** One stored or live session as an estimator reads it: its projection and what the final association gives each role. */
export type SessionSlice = {
  ref: SessionRef; feedCar: CarId; kind: SessionKind | 'none'; startedAt: string; projection: Projection;   // feedCar: whose stored projection was read
  /**
   * `raceLength`: in learning and checks a race's own, a stored practice or qualifying its linked race's (R69, R75); in
   * a run the live state's for this session and this round's basis sessions (R72); else 'unknown' (review K2, L1, L2, M4, M5).
   */
  settings: { aiDifficulty: Known<number>; equalCars: Known<boolean>; totalLaps: Known<number>; raceLength: RaceLength | 'unknown' };
  track: Known<DeepReadonly<TrackData>>; association: Association;
  /** The recording header's game version, for provenance and staleness (R22); null in the live and basis slices (no header there; review H8). */
  gameVersion: string | null;
  /** frames per car slot that belong to its AI and to its human role (car-driver spans, C17, C26) */
  roleFrames: { car: CarId; ai: FrameRange[]; human: FrameRange[] }[];
  /**
   * The id of the session's round (C62 "Rounds", glossary "round"): a stored slice's from M3's `rounds()`, a live or
   * basis slice's the round its session's basis defines; never its weekend id. Every estimator grouping sessions by
   * round reads it.
   */
  round: string;
};
export type FrameRange = { from: FrameNumber; to?: FrameNumber };
/**
 * A read of a value an estimator declared: the learned value, or with `session` (learning's `estimate` only) that
 * session's own value of a `levelReads` estimator's entry (R38, R40: warm-up against the session's E; E10 Q2 c), the
 * learned value for every other key.
 */
export type ReadValue = (profile: ProfileId, key: EntryKey, session?: DeepReadonly<SessionRef>) => ProfileValue | undefined;
/** Values by profile and entry: what `estimate` returns and `fromValue` takes. */
export type ProfileValues = Record<ProfileId, Record<EntryKey, ProfileValue>>;
/**
 * One session's own value of one entry (contract change 5, math §8.1): a normal observation with its variance and
 * degrees of freedom, counts against exposure (R43), or a mixture's categorical draws (R87); its sensitivities to the
 * values `read` gave.
 */
export type Observation =
  | { kind: 'normal'; value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> }
  | { kind: 'counts'; events: number; exposure: number; sensitivities: Record<ValueRef, number> }
  | CategoricalObservation;
/**
 * A mixture's categorical draws in one session (R87, math §8.2; run5 revision §2.4): the session's events (a track's or
 * a driver role's routine stops), each drawn from one of `levels` levels by log-odds against the last level, the
 * reference. Its session values are the log-odds of every level but the reference, one entry each (`joint`, in level
 * order: `pit-stop.levelOdds.1`, `.2` of a track, or `pit-stop.driverLevelOdds.1`, `.2` of a driver role); the
 * observation is keyed under each ref of `joint` (the same object), and refinement updates those values jointly, by
 * numeric integration over their (Student-t) levels against the events' multinomial likelihood, never coordinate-wise.
 * - `posteriors[e][i]`: event e's posterior of level i given its measured value and the level values read
 *   (`pit-stop.levelMs.<i>`, `.levelJitterMs`) under a flat prior over the levels; each row sums to 1, so it is the
 *   event's likelihood of each level up to a factor;
 * - `offsets[e][j]`: the log-odds of non-reference level j (the order of `joint`) that the values outside `joint` add
 *   at event e (the driver role's odds when a track's odds are refined; the track's odds and the race's shift when a
 *   role's are);
 * - `sensitivities[ref][e][i]`: the change of `posteriors[e][i]` per unit of the read value `ref` (by secants, math
 *   §8.1), for the level values the posteriors read.
 */
export type CategoricalObservation = {
  kind: 'categorical';
  levels: number;
  joint: ValueRef[];
  posteriors: number[][];
  offsets: number[][];
  sensitivities: Record<ValueRef, number[][]>;
};
/** A block's session values observed together (math §8.1), with their covariance and their sensitivities per value. */
export type BlockObservation = { kind: 'normalBlock'; refs: ValueRef[]; values: number[]; covariance: number[][]; df: number; sensitivities: Record<ValueRef, Record<ValueRef, number>> };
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
  /**
   * One session's own value of each entry it concerns, θ_s = v + u_w + u_s (contract change 5, math §8.1), for the
   * profiles the session's roles name. `read` gives learned values, except for `levelReads`, whose session values it gives.
   */
  observe(s: S, read: ReadValue, ctx: EstimatorCtx): { values: Record<ValueRef, Observation>; blocks: BlockObservation[] };
  /**
   * The estimators among `reads` whose session values (levels) this one's observation uses, in math §3.2's one-way
   * order (R40): `tyre-warmup`'s (`session-levels.levels`) and `driver-pace.difficulty-slope` / `.race-mode`'s
   * (`driver-pace.offset`, whose round levels they trend; review C9), and race mode's `session-levels.levels`, whose
   * round level its push prediction holds (review F1, I5). In learning, `observe`'s read gives their session values, and
   * `estimate`'s read gives a read naming a session that session's value of them (E10 Q2 c). Acyclic; checked by
   * `chainOrder` (P1).
   */
  levelReads?: readonly EstimatorId[];
  /**
   * Where `observe` reads its `levelReads`' session values (R88; run5 revision §1). Absent: on the session's own laps,
   * as every estimator does (a race included). `'roundPush'`: at its round's push sessions, the session values formed
   * from the round's push-session observations only (the race's own observation never enters its push reference);
   * `driver-pace.race-mode` alone declares it, race mode being the gap between race pace and push pace.
   */
  levelsAt?: 'roundPush';
  /**
   * R68, R74, review M1: one setting group's data-only estimate: flat prior (no parent, no tShrink), its levels' τs
   * given (kind-1 entries only, review N2); what settingPool pools. Required for an estimator with an `isPerRaceLength`
   * entry. Rate entries return their per-session counts.
   */
  estimateGroup?(
    s: S,
    read: ReadValue,
    taus: Record<ValueRef, { round: number; session: number }>,
    ctx: EstimatorCtx,
  ): {
    values: Record<ValueRef, { value: number; se: number }>;
    blocks: { refs: ValueRef[]; value: number[]; cov: number[][] }[];
    rates: Record<ValueRef, { events: number; exposure: number; weight: number }[]>;
  };
  /**
   * Learned values its observation subtracts beyond `reads`, also of estimators later in the chain (R44): read from the
   * snapshot in a run, from the stage before in learning. Not an ordering edge.
   */
  subtracts?: readonly EntryKey[];
};
/** `hyper`: ν for estimate and observe (R25a); age weights enter only through `discount` (R26), never through ctx. */
export type EstimatorCtx = { config: EngineView['config']; hyper: LearnHyper };

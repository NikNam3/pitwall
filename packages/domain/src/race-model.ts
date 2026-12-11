// The race model's plain types (race model, simulator switch; math §2.1–§2.8, §12; run5 revision §2.1–§2.4; R82, R83,
// R87, R89–R93): one lap's learned values, the standing start's and the neutralised lap's values, and the model the
// simulators read, built by `raceModelOf` from point values or one race's chained draw. Plain and structured-cloneable
// (a job's input, C50, C51): no `Known`, no function; every array indexed by car slot.
import type { Corners } from './corners.ts';
import type { TyreType } from './analyses/crossover.ts';
import type { NoiseCompound } from './analyses/driver-noise.ts';
import type { PassCurve } from './analyses/race-interaction.ts';
import type { StopTimeMixture } from './analyses/stop-cost.ts';
import type { ProfileId, ValueRef } from './profile-refs.ts';
import type { GameSettings, RaceLength } from './session.ts';
import type { TrackHazard } from './track-file.ts';

/** The game's stated loss at the knots 3, 6, 9, 12, 15, 20, 30 % wear (ms; R80); the curve is 0 at 0 %. */
export type LossCurveMs = readonly [number, number, number, number, number, number, number];

/** A lap's learned values; %-offsets as fractions of T (`baseMs`). */
export type LapValues = {
  baseMs: number;
  fieldLevel: number;
  evolution: number;
  car: number;
  driver: number;
  difficulty: number;
  raceMode: number;
  freshOffset: number;
  /** The game's stated tyre loss of the compound at each knot (ms; `tyre-pace.lossCurve.<knot>`, R80, math §3.2). */
  lossCurveMs: LossCurveMs;
  /** The learned scale on the game's stated loss (`tyre-pace.lossScale`, R80), at the session's race-length setting. */
  lossScale: number;
  warmupMs: readonly [number, number];
  fuelEffectMsPerKg: number;
};

/**
 * The standing start's values (R82, math §2.1): race lap 1's extra time at grid slot 1 (`race-start.lap1Ms`), lap 1's
 * extra time per slot behind slot 1 (`race-start.gridSlopeMs`), race lap 2's (`race-start.lap2Ms`) and the driver
 * role's own start against the field's lap 1 at its slot (`race-start.driverMs`, lap 1 only). `lapFormulaMs` and
 * `fullResidualMs` take them as their third argument on a race-start lap; absent: every start value 0.
 */
export type RaceStartValues = { lap1Ms: number; gridSlopeMs: number; lap2Ms: number; driverMs: number };

/**
 * A lap's race-start state (R82): lap 1 or 2 of a standing start, and the car's grid slot (from 1, pole 1; the `grid`
 * fact), or `null` for a pit-lane starter (no slope, no `driverMs`).
 */
export type RaceStartState = { lap: 1 | 2; slot: number | null };

/** The values a neutralised lap reads: the race's base lap `T_s` (`T` at the race's session value, R88) and R83's four entries. */
export type NeutralisedValues = { baseMs: number; scPaceFactor: number; scDeltaFactor: number; scQueueGapMs: number; vscPaceFactor: number };

/**
 * A car's queue state at the lap's start: its gap to the car ahead (ms; `null`: no car ahead, the queue's leader) and
 * whether it is in the queue already.
 */
export type QueueState = { gapAheadMs: number | null; inQueue: boolean };

/** The wet term's values (R92): per tyre type the loss per ms of wetness, per wet type its dry offset (ms). */
export type WetParams = { slopePerMs: Record<TyreType, number>; offsetMs: Record<'inter' | 'wet', number> };

/** Per value ref the point value the builder reads, `#rl` resolved (plain: the worker rebuilds sources from it). */
export type PointValues = Record<ValueRef, number>;

/** One car's model (R89–R92; math §2.1–§2.7): plain numbers at the race's setting. */
export type CarModel = {
  role: 'ai' | 'human';
  /** Per compound its lap values; null: unknown, never offered (review A8). */
  lap: Record<NoiseCompound, LapValues | null>;
  start: RaceStartValues;
  slot: number | null;
  wear: Record<NoiseCompound, { ratePct: number; scFactor: number; vscFactor: number } | null>;
  /** Per compound the corner shares a set of it wears with (R90): observed on it, else the fitted set's, else 1. */
  cornerShare: Record<NoiseCompound, Corners<number>>;
  burn: { kgPerLap: number; scFactor: number; vscFactor: number };
  imperfection: { scale: number; shape: number; meanMs: number; bigRatePerLap: number; bigSizeMs: number; retireRatePerLap: number };
  racecraft: number;
  /** Per condition a stop's values (R87): the lane loss, the in-lap's share, the stationary mixture, the release gap. */
  stop: Record<'green' | 'vsc' | 'sc', { laneMs: number; inLapShare: number; stationary: StopTimeMixture; releaseGapMs: number }>;
};

/** The race's hazard: per lap the chance an SC or a VSC starts, the durations' chances (index 0 = 1 lap), the lobby factor. */
export type RaceHazardTable = { byLap: { lap: number; sc: number; vsc: number }[]; durationLaps: { sc: number[]; vsc: number[] }; lobbyFactor: number };

/** The model the simulators read (math §12): per car slot its model (`null`: no car runs in it), the race-level values. */
export type RaceModel = { cars: (CarModel | null)[]; neutralised: NeutralisedValues; passDifficulty: number; hazard: RaceHazardTable; difficulty: number | null; wet: WetParams };

/** The profile each role names (C62c) per car slot; an unassigned human names `driver:defaults`. */
export type ModelRoles = {
  track: ProfileId;
  cars: ({ car: ProfileId; ai: ProfileId | null; human: ProfileId; role: 'ai' | 'human' } | null)[];
  tyres: Record<NoiseCompound, ProfileId | null>;
  raceLength: RaceLength | 'unknown';
};

/** What the builder reads besides the values (plain, fixed for the race). */
export type ModelContext = {
  usableLifeLaps: Record<NoiseCompound, number | null>;
  hazardFile: TrackHazard | null;
  lapsTotal: number;
  passCurve: Omit<PassCurve, 'level'>;
  cornerShare: Record<NoiseCompound, Corners<number>>[];
  slots: (number | null)[];
  difficulty: number | null;
  stretchEndFraction: number;
  wet: WetParams;
  /** The wear limit a stint runs to (%; `tyre-model`'s `limitPct`, C47): `lapsToLimitFrom`'s one input of it (review B8). */
  limitPct: number;
  /** The lobby's safety-car setting (`AsOfFixed.safetyCar`), absent or `null` when not received: the hazard table's lobby factor reads it (Task B ruling Q5 a). */
  safetyCar?: GameSettings['safetyCar'] | null;
  /**
   * The lobby's safety-car factor on the hazard's rates (0 off, the config's reduced and increased factors, 1 standard),
   * from `race-hazard`'s one owner over the view (its config, C47; the received setting, C3): `null` when the setting was
   * not received, and then the hazard table is unknown (simulator switch B rulings Q1 b, Q2 a; replaces `safetyCar` at Task H's merge).
   */
  lobbyFactor?: number | null;
};

/** A stop's values as the simulators read them: plain (the closure unwraps `StopCost`'s `Known`s). */
export type StopValues = CarModel['stop']['green'];

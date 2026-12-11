// `strategy-dp`'s plain inputs and outputs (SP4.3b spec §6; SP4.3c spec §5.4, Task 9's shape, C50): one car's stops and
// compounds to the flag, expected over the SC/VSC chances, per weather world. Structured-cloneable; typed arrays are
// indexed by lap (index 0 = `fromLap`). Not in `domain`, whose types are JSON-safe; the plans are JSON-safe, the table
// is not.
import type { CarId, LapModelParams, ModelContext, NoiseCompound, RaceModel, StartingPoint } from '@pitwall/domain';

/**
 * The car's state at `fromLap` (spec §6 Input): the set it is on, that set's laps and mean wear (the race model's wear
 * is the mean of four corners, math §2.2), its fuel. Every value of the car (its laps, wear, burn, stops, stint limit)
 * is the point race model's (`DpInput.model`, simulator switch Task E).
 */
export type DpCarParams = {
  compound: NoiseCompound;
  /** Laps on the fitted set. */
  tyreAge: number;
  /** The fitted set's mean wear, %. */
  wearPct: number;
  fuelKg: number;
  /** @deprecated Test-phase stub (simulator switch Task E): the implement phase removes it; the model's burn. */
  fuelBurnKgPerLap?: number;
  /** @deprecated Test-phase stub: the implement phase removes it; the model's lap values. */
  paceMs?: number;
  /** @deprecated Test-phase stub: the implement phase removes it; the model's loss curve. */
  degMsPerLap?: Record<NoiseCompound, number>;
  /** @deprecated Test-phase stub: the implement phase removes it; the model's wear. */
  wearRatePct?: Record<NoiseCompound, number> | null;
  /** @deprecated Test-phase stub: the implement phase removes it; `lapsToLimitFrom`. */
  lapsToLimit?: Record<NoiseCompound, number | null>;
  /** @deprecated Test-phase stub: the implement phase removes it; `lapsToLimitFrom` at the wear now. */
  fittedLapsToLimit?: number | null;
  /** @deprecated Test-phase stub: the implement phase removes it; the model's role. */
  human?: boolean;
};

/** One weather world (`weather-paths`' `weatherWorlds`, O3b): its `u`, weight and per lap its wetness and traffic. */
export type DpWorld = {
  u: number;
  /** The worlds' weights sum to 1. */
  weight: number;
  /** The world's track wetness per lap, ms. */
  wetnessByLap: Float64Array;
  /** The traffic cost of a rejoin per lap, ms, from the world's plain forecast. */
  trafficMsByLap: Float64Array;
};

export type DpInput = {
  car: CarId;
  /**
   * The start compound (SP4.3d spec §7.2): `carParams.compound` for a car on its tyres; `null` on the grid where the
   * start is free: the car starts on a new set of the compound the DP picks among those with a set left, that set
   * counted in the sets used and the compound rule reading it as the car's compound; `carParams.compound`, `tyreAge`,
   * `wearPct` and `fittedLapsToLimit` are then not read.
   */
  startCompound: NoiseCompound | null;
  fromLap: number;
  totalLaps: number;
  /**
   * A grid start (the starting point's `start` set; supervisor ruling Q2 a): race laps 1 and 2 carry the standing
   * start's term at the car's slot (R82, `lapFormulaMs` with `raceStart`, as the simulator adds it) in place of warm-up;
   * `false`: no lap carries it. Test-phase stub (simulator switch Task E): optional until `dp-input.ts` fills it.
   */
  grid?: boolean;
  /**
   * The point race model (math §12: the DP reads point values; simulator switch Task E, A12 a, B8, N7): the car's
   * `model.cars[car]` gives its laps (`lapFormulaMs`, ε at 0), wear, burn, stops (`stopLapsMs` with the mean stationary
   * time of its role's mixture) and stint limits (`lapsToLimitFrom`); `model.neutralised` the SC and VSC laps.
   */
  model: RaceModel;
  /** The model's build context: the wear limit (`lapsToLimitFrom`) and the pit-exit stretch's end (`stopLapsMs`). */
  context: ModelContext;
  /** @deprecated Test-phase stub (simulator switch Task E): the implement phase removes it; `model` holds the laps. */
  lap?: LapModelParams;
  carParams: DpCarParams;
  /** New sets left per compound. */
  sets: Record<NoiseCompound, number>;
  /** The compound rule: a second dry compound is still owed. */
  owesSecondCompound: boolean;
  /** @deprecated Test-phase stub: the implement phase removes it; `model.cars[car].stop` holds the stops. */
  pitLossMs?: StartingPoint['track']['pitLossMs'];
  /** Per lap the start chance of an SC (`byLap`) and a VSC; the duration pmfs (index 0 = 1 lap). */
  hazard: { byLap: Float64Array; vscByLap: Float64Array; scDur: Float64Array; vscDur: Float64Array };
  /** The neutralisation out now with the pmf of its laps left (index 0 = it ends this lap), else `null`. */
  active: { condition: 'sc' | 'vsc'; remaining: Float64Array } | null;
  /** The weather worlds, the heaviest first (one of weight 1 where no rain can come); each solved alone. */
  worlds: DpWorld[];
};

/**
 * One plan: its stops, its expected remaining race time and the world it was solved in; on a free start
 * (`DpInput.startCompound` `null`) the compound it starts on, else no `startCompound`.
 */
export type DpPlan = { startCompound?: NoiseCompound; stops: { lap: number; compound: NoiseCompound }[]; expectedMs: number; world: number };

/** Per lap the expected remaining race time boxing under a neutralisation and staying out: for `sc-call` (4.3b2). */
export type DpTable = { boxUnderMs: Float64Array; stayMs: Float64Array };

/**
 * Per world the best plan per stop count and compound sequence; the box-this-lap and continue plays, the table (the
 * heaviest world's, the first on equal weights).
 */
export type DpResult = { plans: DpPlan[]; boxThisLap: DpPlan | null; continue: DpPlan; table: DpTable };

/** A call's first stop (4.3b2): at `stopLap` onto `compound` (`'best'`: the DP picks), or no stop through `noStopThrough`. */
export type DpFirst = { stopLap: number; compound: NoiseCompound | 'best' } | { noStopThrough: number };

/** A neutralisation forced at the start lap, with the pmf of its laps left (index 0 = it ends this lap). */
export type DpUnder = { condition: 'sc' | 'vsc'; remaining: Float64Array };

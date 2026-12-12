// Starting points for `race-forecast`'s tests (Task 18), built by hand: `forecast-field` (Task 16) is the only builder
// in the product (C50), and these tests need fields it would never produce (a car held at exactly the minimum gap, a
// field 40 s apart, a car that retires every lap).
//
// What these starting points mean, as the simulator reads them (the test agent's decisions, Task 18 report):
// - Every array is indexed by car slot. `order[k]` is the car slot `k`-th from the front (`order[0]` leads); retired
//   cars come last.
// - `gapMs[car]` is the time the car is behind the leader on the road (the leader 0). `lapFraction[car]` is where the
//   car is on its own lap: a car whose fraction is above the leader's has not yet crossed the line the leader crossed
//   last, so it is on lap `lap - 1`. These starting points place the leader at `lapFraction` 0 on lap `lap` (on the
//   line) and every other car `gapMs` behind it at its own pace, as `forecast-field` does (spec 6.1).
// - `lap` is the leader's lap (1-based); the race runs to the end of lap `lapsTotal`.
// - The lap model's `degMsPerLap` is ms per % wear (ruling R18); a car's wear grows by `wearRatePct` a lap on every set.
// - `track.pitLossMs` is the whole loss of an AI car's stop (stationary time included); a human's stop is shorter.
// - The cars of `sets` are our team: they share one pit box (the double stack).
//
// And what a forecast returns, as these tests read it:
// - `position[car]` 1-based; 0 for a car retired before the flag (it keeps no position).
// - `raceTimeMs[car]`: from the starting point until the car crosses the line at the flag (or at the end of `toLap`).
// - `gapMs[car]`: the time it crosses that line after the leader.
// - `trace`: one entry per lap from `start.lap` on, each car as it completes that lap: its position, its gap to the
//   leader at that line and its lap time.
//
// The race model (simulator switch Task C; math §2.1–§2.8, §12; R82, R83, R87, R90–R92): the simulator reads only the
// plain `RaceModel` (`start.model`, or `opts.model`) and its `ModelContext` (`start.context`). `startingPoint` builds
// both by hand from the same car specs, so each starting point means what it meant before the switch:
// - a car's lap values on every slick compound: `baseMs` its `paceMs`, every %-offset 0 but `freshOffset` (the lap
//   model's compound offset over `paceMs`), the loss curve `degMsPerLap × knot` (linear: `lossCurveAtMs(w) = deg · w`)
//   at `lossScale` 1, warm-up the lap model's cold-tyre terms, γ its `fuelMsPerKg`; an inter or wet lap is the medium's
//   values (R92) and the wet term `model.wet`: the lap model's wetness slopes and its inter and wet offsets against the
//   medium's;
// - wear `wearRatePct` per compound with the lap model's neutralised wear factors; burn `fuelBurnKgPerLap` with its
//   neutralised fuel factors; corner shares 1;
// - the imperfection (R91) a quiet car's (scale 0, mean 0) unless `imperfection` gives one; `bigEventRate` and
//   `retireRate` are its big-event and retirement rates per lap, a big event `BIG_EVENT_MS`;
// - a stop under a condition: the condition's `pitLossMs` less a fixed stationary time `STATIONARY_MS` (one level, no
//   jitter) as its lane loss, `inLapShare` the same, the release gap `RELEASE_GAP_MS`; so a lone stop still costs
//   `pitLossMs`, a double stack's second car waits `max(0, DOUBLE_STACK_WAIT_MS − entry gap)`, and a human's stop is an
//   AI car's (the human saving went with R87: the stationary mixture by driver role holds it);
// - the neutralised lap (R83): `T` = `PACE_MS`, the lap model's SC and VSC pace factors, the delta pace `scDeltaFactor`
//   1 (a car behind closes at the base lap), the queue gap `SC_QUEUE_GAP_MS` (the default minimum gap);
// - the pass level `−passDifficulty + racecraft`: `passDifficulty` minus the session curve's level, racecraft 0; the
//   curve's other terms are `context.passCurve`;
// - no start term, no grid slot, no difficulty, no hazard (a starting point inside the race); the build context's
//   stretch end 0, so a stop's out-lap remainder is the new set's warm-up and its whole fresh offset.
// A spec's `imperfection`, `slot`, `raceStart`, `lap`, `stationary`, `releaseGapMs`, `racecraft`, `role` and a start's
// `neutralised`, `wet`, `context`, `grid` override these.
import {
  known,
  unknown,
  NOISE_COMPOUNDS,
  type CarId,
  type CarModel,
  type Corners,
  type DrsZone,
  type ForecastResult,
  type ForecastTrace,
  type LapModelParams,
  type LapValues,
  type ModelContext,
  type NeutralisedValues,
  type NoiseCompound,
  type PassCurve,
  type Policy,
  type RaceInteraction,
  type RaceModel,
  type RaceStartValues,
  type Scenario,
  type StartingPoint,
  type StopTimeMixture,
  type WetParams,
} from '@pitwall/domain';
import { startLapOf } from '../../src/race-forecast/index.ts';
import { sessionCurve } from '../../src/race-interaction/pass-chance.ts';
import { LOSS_CURVE_KNOTS_PCT } from '../../src/shared/lap-formula/index.ts';

export const PACE_MS = 90_000;

/** One car of a hand-built field. Every noise term defaults to 0, so a drawn scenario of such a field is quiet. */
export type CarSpec = {
  gapMs?: number;
  paceMs?: number;
  paceSdMs?: number;
  degMsPerLap?: number;
  degSdMs?: number;
  sigmaMs?: number;
  rho?: number;
  mistakeRate?: number;
  mistakeMedianMs?: number;
  mistakeSigmaLog?: number;
  bigEventRate?: number;
  retireRate?: number;
  wearRatePct?: number;
  /**
   * Per compound its own wear rate, degradation and a fresh set's laps to the limit (SP4.3c Task 12: `StartingPoint.tyre`
   * per car and compound); the car's above otherwise, no limit known (-1) by default.
   */
  tyre?: Partial<Record<NoiseCompound, { wearRatePct?: number; degMsPerLap?: number; lapsToLimit?: number }>>;
  /** Laps the fitted set has left to the limit (`StartingPoint.fittedLapsToLimit`, SP4.3c Task 19); -1 (none known) by default. */
  fittedLapsToLimit?: number;
  compound?: NoiseCompound;
  tyreAge?: number;
  wearPct?: number;
  fuelKg?: number;
  /**
   * kg per lap (`StartingPoint.fuelBurnKgPerLap`, SP4.3c Task 15, O15); by default the car's fuel over its laps left from
   * where it starts (`lapsLeftOf`), the burn the simulator used to compute itself, so a field without one runs as before.
   */
  fuelBurnKgPerLap?: number;
  human?: boolean;
  retired?: boolean;
  /** Its imperfection (R91: a green lap adds ε − meanMs, ε gamma at scale and shape); a quiet car's by default. */
  imperfection?: Partial<CarModel['imperfection']>;
  /** Its grid slot (R82, from 1; `null` a pit-lane starter); `null` by default. */
  slot?: number | null;
  /** Its standing-start values (R82); every one 0 by default. */
  raceStart?: Partial<RaceStartValues>;
  /** Overrides of its lap values on every compound (applied last). */
  lap?: Partial<LapValues>;
  /** Its stops' stationary mixture under every condition (R87); one level at `STATIONARY_MS` by default. */
  stationary?: StopTimeMixture;
  /** Its release gap (a double stack's wait, R41); `RELEASE_GAP_MS` by default. */
  releaseGapMs?: number;
  racecraft?: number;
};

/** A noisy car's imperfection's scatter (R91): a gamma at scale 400 ms, shape 0.5 (its mean 200 ms); its rates are the spec's. */
export const NOISY_IMPERFECTION: Partial<CarModel['imperfection']> = { scale: 400, shape: 0.5, meanMs: 200 };

/** A field's noise as the AI field's defaults (spec 8): the imperfection (R91), mistakes' rates; the old noise fields stay until Task Y and are not read. */
export const NOISY: CarSpec = {
  paceSdMs: 150,
  degSdMs: 0.5,
  sigmaMs: 200,
  rho: 0.3,
  mistakeRate: 0.024,
  mistakeMedianMs: 700,
  mistakeSigmaLog: 0.6,
  bigEventRate: 0.005,
  retireRate: 0.001,
  imperfection: NOISY_IMPERFECTION,
};

/** A stop's fixed stationary time in these starting points (one level, no jitter): `pitLossMs` less it is the lane loss. */
export const STATIONARY_MS = 2_500;
/** The release gap of every car (R41): with `STATIONARY_MS` a double stack's second car waits `max(0, 6.5 s − entry gap)`. */
export const RELEASE_GAP_MS = 4_000;
export const DOUBLE_STACK_WAIT_MS = STATIONARY_MS + RELEASE_GAP_MS;
/** A big event's size (`imperfection.bigSizeMs`) unless a spec gives one. */
export const BIG_EVENT_MS = 7_500;
/** The neutralised lap's queue gap (R83) unless a start gives one: the default minimum gap. */
export const SC_QUEUE_GAP_MS = 500;

/** A mixture of one level at `ms` (every level `ms`, no jitter). */
export const fixedStationary = (ms: number): StopTimeMixture => ({ levelMs: [ms, ms, ms], probabilities: [1, 0, 0], jitterMs: 0 });

/** Every corner at 1: a set before it has worn (R90). */
export const EVEN: Corners<number> = { fl: 1, fr: 1, rl: 1, rr: 1 };

/** Every term zero or neutral but the neutralised paces (SC 1.4, VSC 1.3 times the green lap). */
export const LAP_MODEL: LapModelParams = {
  compoundOffsetMs: { soft: 0, medium: 0, hard: 0, inter: 0, wet: 0 },
  fuelMsPerKg: 0,
  convexFromPct: 40,
  convexMsPerPct2: 0,
  convexFlagged: true,
  coldTyreMs: [0, 0],
  coldTyreWetFactor: 1,
  neutralised: {
    sc: { paceFactor: 1.4, wearFactor: 0.3, fuelFactor: 0.5 },
    vsc: { paceFactor: 1.3, wearFactor: 0.4, fuelFactor: 0.6 },
  },
  wetnessMsPerMs: { slick: 0, inter: 0, wet: 0 },
};

export const CURVE: PassCurve = { level: -3, slopePerMs: 0.004, cap: 0.8, wetFactor: 1, drsFactor: 1.2 };

/** One DRS zone mid-lap, so a car never starts a forecast inside it. */
export const DRS_ZONES: DrsZone[] = [{ detection: 0.4, start: 0.45, end: 0.55 }];
export const BRAKING_ZONES = [0.1, 0.3, 0.6, 0.8];

export function interaction(o: { curve?: Partial<PassCurve>; minGapMs?: number; drsStraightGainMs?: number; drsPassFactor?: number } = {}): RaceInteraction {
  return {
    bands: [{ fromDifficulty: 0, toDifficulty: 110, curve: { ...CURVE, ...o.curve }, source: { kind: 'default', note: 'test', sessionShare: 0, parts: '' }, episodes: 0, passes: 0 }],
    band: known(0, 0),
    drsPassFactor: o.drsPassFactor ?? 1.2,
    drsStraightGainMs: o.drsStraightGainMs ?? 250,
    minGapMs: o.minGapMs ?? 500,
    heldLossMsPerLap: known(0, 0),
    rejoinPushBackMs: known(0, 0),
    dirtyAirMsPerLap: 0,
  };
}

export type StartSpec = {
  cars: CarSpec[];
  lap?: number;
  lapsTotal?: number;
  /** Our cars' slots (they share a pit box); each gets five fresh sets of every dry compound. */
  ours?: number[];
  interaction?: RaceInteraction;
  lapModel?: LapModelParams;
  pitLossMs?: { green: number; vsc: number; sc: number; inLapShare: number };
  drsZones?: DrsZone[];
  brakingZones?: number[];
  /** The neutralised lap's values (R83) over the defaults above. */
  neutralised?: Partial<NeutralisedValues>;
  /** The wet term's values (R92); by default from the lap model (see the header). */
  wet?: WetParams;
  /** The race's AI difficulty (`RaceModel.difficulty`); `null` by default. */
  difficulty?: number | null;
  /** Over the built context. */
  context?: Partial<ModelContext>;
  /** A grid start (SP4.3d spec §7.2; R92): `start.start` set, no free compound, no odds. */
  grid?: boolean;
};

const frac = (x: number): number => ((x % 1) + 1) % 1;

/** Car slot `c`'s laps left from where it starts: the flag's lap less its start lap (`startLapOf`) plus one, less its lap fraction. */
export const lapsLeftOf = (start: StartingPoint, c: number): number => start.lapsTotal - startLapOf(start, c) + 1 - (start.lapFraction[c] ?? 0);

/**
 * `start` with every car's burn as its fuel over its laps left (`lapsLeftOf`) where `burns` gives none: the burn a field
 * without a measured one ran by before SP4.3c Task 15 (the simulator computed it). Call it after changing lap fractions.
 */
export function withLapsLeftBurn(start: StartingPoint, burns: readonly (number | undefined)[] = []): StartingPoint {
  const fuelBurnKgPerLap = Float64Array.from({ length: start.cars }, (_, c) => {
    const lapsLeft = lapsLeftOf(start, c);
    return burns[c] ?? (lapsLeft > 0 ? (start.fuelKg[c] ?? 0) / lapsLeft : 0);
  });
  // the race model's burn follows (the simulator reads only the model's, A12 a)
  const model: RaceModel | undefined =
    start.model === undefined
      ? undefined
      : { ...start.model, cars: start.model.cars.map((m, c) => (m === null ? null : { ...m, burn: { ...m.burn, kgPerLap: fuelBurnKgPerLap[c] ?? 0 } })) };
  return { ...start, fuelBurnKgPerLap, ...(model !== undefined && { model }) };
}

/** `start` with car `car`'s model changed by `f` (a test's planted value). */
export function withCar(start: StartingPoint, car: number, f: (m: CarModel) => CarModel): StartingPoint {
  const model = start.model;
  if (model === undefined) throw new Error('withCar: the starting point has no model');
  return { ...start, model: { ...model, cars: model.cars.map((m, c) => (c === car && m !== null ? f(m) : m)) } };
}

/** `start` with its race-level model values changed by `f`. */
export function withRace(start: StartingPoint, f: (m: RaceModel) => RaceModel): StartingPoint {
  if (start.model === undefined) throw new Error('withRace: the starting point has no model');
  return { ...start, model: f(start.model) };
}

/** The pass curve's level a session curve of `interaction` implies, and its other terms (`context.passCurve`); none: no pass. */
function passOf(it: RaceInteraction): { passDifficulty: number; passCurve: Omit<PassCurve, 'level'> } {
  const curve = sessionCurve(it);
  if (curve === undefined) return { passDifficulty: 0, passCurve: { slopePerMs: 0, cap: 0, wetFactor: 1, drsFactor: 0 } };
  const { level, ...rest } = curve;
  return { passDifficulty: -level, passCurve: rest };
}

type BuiltCar = CarSpec & { gapMs: number; paceMs: number };

/** Car spec `c` (slot `k` of `start`) as the race model holds it (see the header). */
function carModelOf(c: BuiltCar, k: number, start: StartingPoint, lapModel: LapModelParams, pitLossMs: StartingPoint['track']['pitLossMs']): CarModel {
  const slick = (compound: NoiseCompound): LapValues => {
    const deg = c.tyre?.[compound]?.degMsPerLap ?? c.degMsPerLap ?? 0;
    return {
      baseMs: c.paceMs,
      fieldLevel: 0,
      evolution: 0,
      car: 0,
      driver: 0,
      difficulty: 0,
      raceMode: 0,
      freshOffset: lapModel.compoundOffsetMs[compound] / c.paceMs,
      lossCurveMs: LOSS_CURVE_KNOTS_PCT.map((x) => deg * x) as unknown as LapValues['lossCurveMs'],
      lossScale: 1,
      warmupMs: [lapModel.coldTyreMs[0], lapModel.coldTyreMs[1]],
      fuelEffectMsPerKg: lapModel.fuelMsPerKg,
      ...c.lap,
    };
  };
  const medium = slick('medium');
  const lap = Object.fromEntries(NOISE_COMPOUNDS.map((k2) => [k2, k2 === 'inter' || k2 === 'wet' ? { ...medium } : slick(k2)])) as Record<NoiseCompound, LapValues>;
  const n = lapModel.neutralised;
  const wear = Object.fromEntries(
    NOISE_COMPOUNDS.map((k2) => [k2, { ratePct: c.tyre?.[k2]?.wearRatePct ?? c.wearRatePct ?? 2, scFactor: n.sc.wearFactor, vscFactor: n.vsc.wearFactor }]),
  ) as CarModel['wear'];
  const stopIn = (condition: 'green' | 'vsc' | 'sc'): CarModel['stop']['green'] => {
    const loss = pitLossMs[condition];
    const stationaryMs = Math.min(STATIONARY_MS, loss);
    return { laneMs: loss - stationaryMs, inLapShare: pitLossMs.inLapShare, stationary: c.stationary ?? fixedStationary(stationaryMs), releaseGapMs: c.releaseGapMs ?? RELEASE_GAP_MS };
  };
  return {
    role: c.human === true ? 'human' : 'ai',
    lap,
    start: { lap1Ms: 0, gridSlopeMs: 0, lap2Ms: 0, driverMs: 0, ...c.raceStart },
    slot: c.slot ?? null,
    wear,
    cornerShare: Object.fromEntries(NOISE_COMPOUNDS.map((k2) => [k2, { ...EVEN }])) as CarModel['cornerShare'],
    burn: { kgPerLap: start.fuelBurnKgPerLap[k] ?? 0, scFactor: n.sc.fuelFactor, vscFactor: n.vsc.fuelFactor },
    imperfection: { scale: 0, shape: 1, meanMs: 0, bigRatePerLap: c.bigEventRate ?? 0, bigSizeMs: BIG_EVENT_MS, retireRatePerLap: c.retireRate ?? 0, ...c.imperfection },
    racecraft: c.racecraft ?? 0,
    stop: { green: stopIn('green'), vsc: stopIn('vsc'), sc: stopIn('sc') },
  };
}

/** No neutralisation's chance on any lap (a starting point's hazard; the Monte Carlo's tests pass theirs in their input). */
const NO_HAZARD: RaceModel['hazard'] = { byLap: [], durationLaps: { sc: [1], vsc: [1] }, lobbyFactor: 1 };

/** `start` with the race model and its build context of `cars` and `spec` (see the header). */
function withModel(start: StartingPoint, cars: readonly BuiltCar[], spec: StartSpec): StartingPoint {
  const lapModel = start.lapModel;
  const { passDifficulty, passCurve } = passOf(start.interaction);
  const wet: WetParams = spec.wet ?? {
    slopePerMs: { ...lapModel.wetnessMsPerMs },
    offsetMs: { inter: lapModel.compoundOffsetMs.inter - lapModel.compoundOffsetMs.medium, wet: lapModel.compoundOffsetMs.wet - lapModel.compoundOffsetMs.medium },
  };
  const carModels = cars.map((c, k) => carModelOf(c, k, start, lapModel, start.track.pitLossMs));
  const neutralised: NeutralisedValues = {
    baseMs: PACE_MS,
    scPaceFactor: lapModel.neutralised.sc.paceFactor,
    scDeltaFactor: 1,
    scQueueGapMs: SC_QUEUE_GAP_MS,
    vscPaceFactor: lapModel.neutralised.vsc.paceFactor,
    ...spec.neutralised,
  };
  const difficulty = spec.difficulty ?? null;
  const model: RaceModel = { cars: carModels, neutralised, passDifficulty, hazard: NO_HAZARD, difficulty, wet };
  const context: ModelContext = {
    usableLifeLaps: Object.fromEntries(NOISE_COMPOUNDS.map((k) => [k, null])) as ModelContext['usableLifeLaps'],
    hazardFile: null,
    lapsTotal: start.lapsTotal,
    passCurve,
    cornerShare: carModels.map((m) => m.cornerShare),
    slots: carModels.map((m) => m.slot),
    difficulty,
    stretchEndFraction: 0,
    wet,
    limitPct: 70,
    lobbyFactor: 1,
    ...spec.context,
  };
  return { ...start, model, context };
}

/** The field of `spec.cars` in the order given (`cars[0]` leads), each `gapMs` behind the leader (default 2 s a place). */
export function startingPoint(spec: StartSpec): StartingPoint {
  const cars = spec.cars.map((c, i) => ({ gapMs: 2_000 * i, paceMs: PACE_MS, ...c }));
  const n = cars.length;
  const f = <T extends Float64Array | Int16Array | Uint8Array>(make: (len: number) => T, of: (c: (typeof cars)[number]) => number): T => {
    const a = make(n);
    cars.forEach((c, i) => (a[i] = of(c)));
    return a;
  };
  // the car's term in every compound's slot (`tyreIndex`), a compound's own where `tyre` gives it
  const perCompound = <T extends Float64Array | Int16Array>(make: (len: number) => T, of: (c: (typeof cars)[number], compound: NoiseCompound) => number): T => {
    const a = make(n * NOISE_COMPOUNDS.length);
    cars.forEach((c, i) => NOISE_COMPOUNDS.forEach((compound, j) => (a[i * NOISE_COMPOUNDS.length + j] = of(c, compound))));
    return a;
  };
  const running = cars.map((c, i) => ({ c, i })).filter(({ c }) => c.retired !== true);
  const retired = cars.map((c, i) => ({ c, i })).filter(({ c }) => c.retired === true);
  const order = Int8Array.from([...running.sort((a, b) => a.c.gapMs - b.c.gapMs), ...retired].map(({ i }) => i));
  const sets: Record<CarId, { compound: NoiseCompound; wearPct: number }[]> = {};
  for (const slot of spec.ours ?? []) {
    sets[slot as CarId] = (['soft', 'medium', 'hard'] as const).flatMap((compound) => Array.from({ length: 5 }, () => ({ compound, wearPct: 0 })));
  }
  const lapsTotal = spec.lapsTotal ?? 30;
  const start: StartingPoint = {
    lap: spec.lap ?? 1,
    lapsTotal,
    cars: n,
    order,
    gapMs: f((l) => new Float64Array(l), (c) => c.gapMs),
    lapFraction: f((l) => new Float64Array(l), (c) => frac(-c.gapMs / c.paceMs)),
    retired: f((l) => new Uint8Array(l), (c) => (c.retired === true ? 1 : 0)),
    human: f((l) => new Uint8Array(l), (c) => (c.human === true ? 1 : 0)),
    compound: f((l) => new Uint8Array(l), (c) => NOISE_COMPOUNDS.indexOf(c.compound ?? 'medium')),
    tyreAge: f((l) => new Int16Array(l), (c) => c.tyreAge ?? 0),
    wearPct: f((l) => new Float64Array(l), (c) => c.wearPct ?? 0),
    fuelKg: f((l) => new Float64Array(l), (c) => c.fuelKg ?? 0),
    // set by `withLapsLeftBurn` below, once the lap fractions are known
    fuelBurnKgPerLap: f((l) => new Float64Array(l), () => 0),
    paceMs: f((l) => new Float64Array(l), (c) => c.paceMs),
    paceSdMs: f((l) => new Float64Array(l), (c) => c.paceSdMs ?? 0),
    sigmaMs: f((l) => new Float64Array(l), (c) => c.sigmaMs ?? 0),
    rho: f((l) => new Float64Array(l), (c) => c.rho ?? 0),
    mistakeRate: f((l) => new Float64Array(l), (c) => c.mistakeRate ?? 0),
    mistakeMedianMs: f((l) => new Float64Array(l), (c) => c.mistakeMedianMs ?? 700),
    mistakeSigmaLog: f((l) => new Float64Array(l), (c) => c.mistakeSigmaLog ?? 0.6),
    bigEventRate: f((l) => new Float64Array(l), (c) => c.bigEventRate ?? 0),
    retireRate: f((l) => new Float64Array(l), (c) => c.retireRate ?? 0),
    tyre: {
      wearRatePct: perCompound((l) => new Float64Array(l), (c, compound) => c.tyre?.[compound]?.wearRatePct ?? c.wearRatePct ?? 2),
      degMsPerLap: perCompound((l) => new Float64Array(l), (c, compound) => c.tyre?.[compound]?.degMsPerLap ?? c.degMsPerLap ?? 0),
      degSdMs: perCompound((l) => new Float64Array(l), (c) => c.degSdMs ?? 0),
      lapsToLimit: perCompound((l) => new Int16Array(l), (c, compound) => c.tyre?.[compound]?.lapsToLimit ?? -1),
    },
    fittedLapsToLimit: f((l) => new Int16Array(l), (c) => c.fittedLapsToLimit ?? -1),
    stopLow: f((l) => new Int16Array(l), () => lapsTotal),
    stopMid: f((l) => new Int16Array(l), () => lapsTotal),
    stopHigh: f((l) => new Int16Array(l), () => lapsTotal),
    owesStop: f((l) => new Uint8Array(l), () => 0),
    nextOdds: Array.from({ length: n }, () => null),
    typeSwitch: Array.from({ length: n }, () => null),
    sets,
    wetness: { wetnessMs: 0, sdMs: 0, wet: false },
    weather: unknown('notReceived'),
    track: {
      brakingZones: Float64Array.from(spec.brakingZones ?? BRAKING_ZONES),
      drsZones: spec.drsZones ?? DRS_ZONES,
      pitLossMs: spec.pitLossMs ?? { green: 22_000, vsc: 13_000, sc: 11_000, inLapShare: 0 },
    },
    drs: { rangeMs: 1_000, fromLap: 3 },
    interaction: spec.interaction ?? interaction(),
    lapModel: spec.lapModel ?? LAP_MODEL,
    start: spec.grid === true ? { freeCompound: new Uint8Array(n), odds: Array.from({ length: n }, () => null) } : null,
  };
  return withModel(withLapsLeftBurn(start, cars.map((c) => c.fuelBurnKgPerLap)), cars, spec);
}

export const PLAIN: Scenario = { id: 0, plain: true, neutralisations: [] };
export const drawn = (id: number, neutralisations: Scenario['neutralisations'] = []): Scenario => ({ id, plain: false, neutralisations });
export const plainWith = (neutralisations: Scenario['neutralisations']): Scenario => ({ id: 0, plain: true, neutralisations });

export const noStops = (n: number): Policy[] => Array.from({ length: n }, () => ({ stops: [] }));

/** The trace's entry of lap `lap`; throws when the forecast has none (the trace is part of what these tests check). */
export function traceAt(r: ForecastResult, lap: number): ForecastTrace[number] {
  const entry = r.trace?.find((t) => t.lap === lap);
  if (entry === undefined) throw new Error(`no trace entry for lap ${lap}`);
  return entry;
}

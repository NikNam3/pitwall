// Shared pieces of the `strategy-dp` tests (SP4.3b spec §6, plan 4.3b1 Task 18; SP4.3c Task 19; simulator switch Task
// E): a `DpInput` builder over the point race model, the hazard by ruling R22, a deterministic race time for a fixed list
// of stops, and a closed-loop brute force over every action and every neutralisation outcome, written independently of
// the DP from the model's one owner per value (C43): `lapFormulaMs`, `neutralisedLapMs`, `stopLapsMs` with
// `meanStationaryMs`, `lapsToLimitFrom`.
//
// The model these tests read `DpInput` and `DpResult` by (the test agents' decisions, Task 18, SP4.3c Task 19 and
// simulator switch Task E reports):
// - `fromLap` is the next lap the car drives in full: it is on the line at its start, `carParams` as there. The race
//   runs to the end of lap `totalLaps`. Every per-lap array has `totalLaps − fromLap + 1` entries, index 0 = `fromLap`.
// - The weather worlds (SP4.3c §5.4a, O3b): `input.worlds` holds one or more worlds (`weatherWorlds`' `u` and weight,
//   the weights summing to 1), each with its own wetness per lap (`wetnessByLap`) and its own traffic cost of a rejoin
//   per lap (`trafficMsByLap`, from that world's plain road). `solveDp` solves each world alone, as if it were certain:
//   world w's plans are exactly the plans of the same input with `worlds` = `[worlds[w]]` (weight 1), tagged
//   `world: w`. Nothing mixes worlds. `boxThisLap`, `continue` and `table` are the first world's (`worlds[0]`): the
//   builder puts the world it plans the immediate call on first.
// - A stop `{ lap: L, compound }` boxes at the end of lap L (in lap L, out lap L + 1), as `race-forecast` reads a
//   policy's stop; `fromLap ≤ L < totalLaps`, laps ascending and distinct; at most 3 stops (`maxStops`); each fits a
//   new set of its compound (`sets`), at wear 0 and lap on set 1.
// - Every value of the car is the point race model's (`input.model.cars[input.car]`, math §12: the DP uses point
//   values, ε at 0): a green lap is `lapFormulaMs` on the car's values of the compound on the car at the lap's state
//   (session progress `lap − 1`, R48; the fuel, the set's laps and its mean wear at the lap's start; the AI difficulty
//   on an AI role's lap; the world's wetness of the lap and the compound's tyre type, R92), with the car's start values
//   and `model.wet`; no imperfection, big event or retirement. On a grid start (`input.grid`, supervisor ruling Q2 a)
//   race laps 1 and 2 carry the standing start's term at the car's slot (`raceStart: { lap, slot: model.cars[car].slot
//   }`, R82) in place of warm-up, as the simulator adds it; a lap-2 out-lap after a stop at the end of lap 1 then drops
//   only the fresh offset (it holds no warm-up). Off the grid no lap carries it. After the lap the set's mean wear grows by the
//   compound's `wear.ratePct` and fuel falls by `burn.kgPerLap` (never below 0); on an SC or VSC lap × its `scFactor`
//   or `vscFactor` (A12 a; review N7).
// - An SC lap is the queued neutralised lap (`neutralisedLapMs(model.neutralised, 'sc', { gapAheadMs: null, inQueue:
//   true })`), a VSC lap `neutralisedLapMs(…, 'vsc', …)` (`T · vscPaceFactor`): no car, tyre, fuel or wetness term.
// - A stop at the end of lap L under lap L's condition c (green, VSC, SC) is `stopLapsMs` (the one owner, reviews A1,
//   B4) on the car's `stop[c]` with the mean stationary time of its role's mixture (`meanStationaryMs`), no wait, the
//   context's pit-exit stretch end: the in-lap is lap L's row plus the lane loss's in-lap share; the out-lap is lap
//   L + 1's row with the new set's warm-up and fresh offset left out (its base), plus the rest of the lane loss, the
//   stationary time and, on a green out-lap only, the new set's remainder outside the stretch (`outLapRemainderMs`);
//   plus the world's `trafficMsByLap` of lap L.
// - The stint limit (R90, review B8; `lapsToLimitFrom` on the model and its context, the worst corner): the fitted set
//   may run at most `max(1, ⌊lapsToLimitFrom(…, compound, carParams.wearPct)⌋)` laps from `fromLap` (the car is on it
//   for lap `fromLap` whatever its wear), a new set of compound c at most `⌊lapsToLimitFrom(…, c, 0)⌋` laps (its
//   corner shares the car's on c, R90 A19 b); a wear rate of 0 or a limit of `Infinity`: no limit. A play that would
//   start a lap on a set past its laps is infeasible (the flag ends the race: a set may reach the flag on its last
//   allowed lap). So a car at or past the limit boxes at the end of `fromLap` in every play.
// - A compound whose values the car's model does not hold (`lap[c]` `null`, review A8) is never fitted.
// - Neutralisations: a green lap n may start an SC with chance `byLap` of lap n, else a VSC with `vscByLap`'s (the two
//   exclusive), lasting d laps with chance `scDur[d − 1]` (`vscDur`); laps n … n + d − 1 are neutralised. None starts on
//   the lap after a neutralisation's last lap. With `active`, lap `fromLap` is neutralised by it and its last lap is
//   `fromLap + k` with chance `remaining[k]`. A start and its length are known from the lap it starts on: the decision
//   at the end of a lap knows that lap's condition and the laps left of a neutralisation out.
// - The compound rule (`owesSecondCompound`): a plan must fit a dry compound other than the car's current one.
// - Per world, `DpResult.plans` holds one plan per compound sequence (the compounds of its stops in order) that can meet
//   the rule, the sets and the limit with at most 3 stops, so the best of each stop count 0–3 whenever one is feasible;
//   its `expectedMs` is the expected remaining race time of the best closed-loop play that makes exactly that sequence's
//   stops; its `stops` are that play's stops where no neutralisation comes (the green path). Within a world `plans` are
//   sorted by `expectedMs`, the best first. `boxThisLap` and `continue` are the best closed-loop play with a stop at the
//   end of `fromLap` and without one; `boxThisLap` is `null` where no play boxing now can meet the rule, the sets and the
//   limit; `continue`, where no play without a stop now meets the rule and the limit, is the best such play that ignores
//   both (always a value, C3).
// - The start compound (SP4.3d2 Task 8, spec §7.2): `startCompound` is the car's start compound, `carParams.compound`
//   for a car on its tyres (every input but the grid start's; such plans carry no `startCompound` key, as before);
//   `null` before the start (the grid, `fromLap` 1, nothing out): free. Then the car starts on a new set of the start
//   compound the DP picks among those with a set left (`sets[c] ≥ 1`), so that set counts as used, and the compound rule
//   reads it as the car's current compound; `carParams.compound`, `tyreAge` and `wearPct` are not read (the set is new:
//   age 0, wear 0, a new set's laps to the limit; its first lap is no out-lap). Such an input is a grid start: `dpInput`
//   sets `grid` where `startCompound` is `null` unless the spec says otherwise. Every plan, `boxThisLap` and `continue`
//   then carries the `startCompound` it starts on. A free start on compound c is exactly the fixed input `fixedStart(input,
//   c)`: what the brute force solves per start compound.
//
// How `dpInput` builds the model from a spec (so each ported spec means what it meant before the switch): every
// %-offset 0 but `freshOffset` (`compoundOffsetMs / paceMs`); the loss curve at its knots `degMsPerLap × w` plus the
// convex term `convexMsPerPct2 × max(0, w − convexFromPct)²`, at `lossScale` 1; warm-up `coldTyreMs`; γ `fuelMsPerKg`;
// an inter or wet lap the medium's values (R92) with the wet term's offset `compoundOffsetMs[type] − compoundOffsetMs.medium`
// and slope `wetSlopePerMs[type]` (a slick's slope is its zero point's 1); the neutralised lap's `T` the car's pace, the
// SC and VSC pace factors, the delta pace 1 and a queue gap of 500 ms; the start values 0 and the slot `null` unless the
// car spec gives them; a stop under c: lane `pitLossMs[c] −
// STATIONARY_MS`, the in-lap share, a fixed stationary time `STATIONARY_MS` (so a stop's lane and stationary cost
// `pitLossMs[c]`) unless the car spec gives its role's mixture; no wear limit (`limitPct` `Infinity`) and a stretch end
// of 0 unless the spec gives them; the car alone in the model (slot 0) unless `fieldCars` fills the field with copies.
import {
  carId,
  NOISE_COMPOUNDS,
  tyreTypeOf,
  type CarModel,
  type Corners,
  type LapValues,
  type ModelContext,
  type NoiseCompound,
  type QueueState,
  type RaceModel,
  type RaceStartValues,
  type StopTimeMixture,
  type TrackHazard,
  type WetParams,
} from '@pitwall/domain';
import { outLapRemainderMs } from '../../src/lap-model/from-profiles.ts';
import { lapFormulaMs, LOSS_CURVE_KNOTS_PCT, type LapState } from '../../src/shared/lap-formula/index.ts';
import { neutralisedLapMs } from '../../src/shared/neutralised-lap/index.ts';
import { lapsToLimitFrom } from '../../src/shared/race-model/index.ts';
import { meanStationaryMs, stopLapsMs } from '../../src/stop-cost/index.ts';
import type { DpInput, DpPlan, DpWorld } from '../../src/strategy-dp/index.ts';
import { chanceOn } from '../race-hazard/support.ts';

export const PACE_MS = 90_000;
export const MAX_STOPS = 3;
export const DRY: readonly NoiseCompound[] = ['soft', 'medium', 'hard'];

/** A stop's fixed stationary time unless the car spec gives a mixture: `pitLossMs[c]` less it is the lane loss. */
export const STATIONARY_MS = 2_500;
/** The release gap of every car (no double stack in a DP). */
export const RELEASE_GAP_MS = 4_000;

/** The lap's terms a spec sets (see the header); every term zero or neutral but the neutralised paces by default. */
export type LapSpec = {
  /** Per slick compound its fresh offset over the base lap (ms); an inter's and a wet's its dry offset (the wet term's against the medium's). */
  compoundOffsetMs: Record<NoiseCompound, number>;
  fuelMsPerKg: number;
  /** The loss curve's convex part: ms per %² of wear past `convexFromPct`, at the curve's knots. */
  convexFromPct: number;
  convexMsPerPct2: number;
  /** Warm-up on a set's first and second lap. */
  coldTyreMs: [number, number];
  /** The neutralised laps' pace factors and their wear and burn factors (the model's `scFactor`, `vscFactor`). */
  neutralised: { sc: { paceFactor: number; wearFactor: number; fuelFactor: number }; vsc: { paceFactor: number; wearFactor: number; fuelFactor: number } };
  /** The wet term's slopes of an inter and a wet (R92). */
  wetSlopePerMs: { inter: number; wet: number };
};

/** Every term zero or neutral but the neutralised paces; neutralised laps wear the tyre and burn fuel as green ones. */
export const LAP: LapSpec = {
  compoundOffsetMs: { soft: 0, medium: 0, hard: 0, inter: 0, wet: 0 },
  fuelMsPerKg: 0,
  convexFromPct: 40,
  convexMsPerPct2: 0,
  coldTyreMs: [0, 0],
  neutralised: {
    sc: { paceFactor: 1.4, wearFactor: 1, fuelFactor: 1 },
    vsc: { paceFactor: 1.3, wearFactor: 1, fuelFactor: 1 },
  },
  wetSlopePerMs: { inter: 0, wet: 0 },
};

export const NO_SETS: Record<NoiseCompound, number> = { soft: 0, medium: 0, hard: 0, inter: 0, wet: 0 };
export const WEAR_RATES: Record<NoiseCompound, number> = { soft: 3, medium: 2, hard: 1.5, inter: 2, wet: 2 };

/** Every corner at 1: a set before it has worn (R90). */
export const EVEN: Corners<number> = { fl: 1, fr: 1, rl: 1, rr: 1 };

/** A mixture of one level at `ms` (every level `ms`, no jitter). */
export const fixedStationary = (ms: number): StopTimeMixture => ({ levelMs: [ms, ms, ms], probabilities: [1, 0, 0], jitterMs: 0 });

/** One world of a spec: per lap (index 0 = `fromLap`, missing laps 0) its wetness and traffic; `u` 0.5, weight 1 ÷ worlds by default. */
export type WorldSpec = { u?: number; weight?: number; wetnessByLap?: readonly number[] | undefined; trafficMsByLap?: readonly number[] | undefined };

/** The car of a spec: its state at `fromLap` and its model's values (see the header). */
export type CarSpec = {
  compound?: NoiseCompound;
  tyreAge?: number;
  wearPct?: number;
  fuelKg?: number;
  paceMs?: number;
  /** The loss curve's slope, ms per % of mean wear: a number for every compound or per compound (the rest 0). */
  degMsPerLap?: number | Partial<Record<NoiseCompound, number>>;
  /** The mean wear rate per lap per compound (% a lap); `WEAR_RATES` for the rest. */
  wearRatePct?: Partial<Record<NoiseCompound, number>>;
  /** Per compound the corner shares a set of it wears with (R90); every corner 1 for the rest. */
  cornerShare?: Partial<Record<NoiseCompound, Corners<number>>>;
  /** kg per lap (the model's burn); by default the fuel over the laps left. */
  fuelBurnKgPerLap?: number;
  /** The car's driver role; `ai` by default. */
  role?: 'ai' | 'human';
  /** Its role's stop-level mixture (R87) under every condition; one level at `STATIONARY_MS` by default. */
  stationary?: StopTimeMixture;
  /** Overrides of its lap values on every compound (applied last). */
  lap?: Partial<LapValues>;
  /** Its imperfection (R91; the DP reads none of it); a quiet car's by default. */
  imperfection?: Partial<CarModel['imperfection']>;
  /** Compounds the model holds no values of (`lap` and `wear` `null`, review A8). */
  unknown?: readonly NoiseCompound[];
  /** Its standing start's values (R82); every value 0 by default. */
  start?: Partial<RaceStartValues>;
  /** Its grid slot (from 1; `null`, a pit-lane starter); `null` by default. */
  slot?: number | null;
};

export type DpSpec = {
  /** The start compound: absent, the car's compound (on its tyres); `null`, free (the grid). */
  startCompound?: NoiseCompound | null;
  /** A grid start (laps 1 and 2 carry the start term); by default where `startCompound` is `null`. */
  grid?: boolean;
  fromLap?: number;
  totalLaps?: number;
  lap?: LapSpec;
  car?: CarSpec;
  sets?: Partial<Record<NoiseCompound, number>>;
  owesSecondCompound?: boolean;
  /** Per condition a stop's lane and stationary time together, and the in-lap's share of the lane loss. */
  pitLossMs?: { green: number; vsc: number; sc: number; inLapShare: number };
  /** The wear limit (%); `Infinity` (no limit) by default. */
  limitPct?: number;
  /** The pit-exit stretch's end as a fraction of the lap; 0 by default. */
  stretchEndFraction?: number;
  /** The race's AI difficulty; `null` by default. */
  difficulty?: number | null;
  /** The model's car slots (the car in slot 0, the rest copies of it): a snapshot-sized model; 1 by default. */
  fieldCars?: number;
  /** Per lap (index 0 = `fromLap`); missing laps 0. */
  scByLap?: readonly number[];
  vscByLap?: readonly number[];
  scDur?: readonly number[];
  vscDur?: readonly number[];
  active?: DpInput['active'];
  /** One world's wetness and traffic (ignored where `worlds` is given). */
  wetnessByLap?: readonly number[];
  trafficMsByLap?: readonly number[];
  /** Several worlds, in order. */
  worlds?: readonly WorldSpec[];
};

const perLap = (n: number, of: readonly number[] = []): Float64Array => Float64Array.from({ length: n }, (_, i) => of[i] ?? 0);

/** Every compound's term: `x` for every compound where it is a number, else its entries over `fill`. */
export function perCompound<T>(x: T | Partial<Record<NoiseCompound, T>> | undefined, fill: T): Record<NoiseCompound, T> {
  if (x !== undefined && (typeof x !== 'object' || x === null)) return Object.fromEntries(NOISE_COMPOUNDS.map((c) => [c, x])) as Record<NoiseCompound, T>;
  const given = (x ?? {}) as Partial<Record<NoiseCompound, T>>;
  return Object.fromEntries(NOISE_COMPOUNDS.map((c) => [c, given[c] ?? fill])) as Record<NoiseCompound, T>;
}

/** The car's model of a spec (see the header). */
function carModelOf(spec: DpSpec, lapSpec: LapSpec, n: number): CarModel {
  const c = spec.car ?? {};
  const paceMs = c.paceMs ?? PACE_MS;
  const deg = perCompound(c.degMsPerLap, 0);
  const rates = { ...WEAR_RATES, ...c.wearRatePct };
  const unknown = new Set(c.unknown ?? []);
  const convex = (w: number): number => lapSpec.convexMsPerPct2 * Math.max(0, w - lapSpec.convexFromPct) ** 2;
  const slick = (compound: NoiseCompound): LapValues => ({
    baseMs: paceMs,
    fieldLevel: 0,
    evolution: 0,
    car: 0,
    driver: 0,
    difficulty: 0,
    raceMode: 0,
    freshOffset: lapSpec.compoundOffsetMs[compound] / paceMs,
    lossCurveMs: LOSS_CURVE_KNOTS_PCT.map((w) => deg[compound] * w + convex(w)) as unknown as LapValues['lossCurveMs'],
    lossScale: 1,
    warmupMs: [lapSpec.coldTyreMs[0], lapSpec.coldTyreMs[1]],
    fuelEffectMsPerKg: lapSpec.fuelMsPerKg,
    ...c.lap,
  });
  const medium = slick('medium');
  const n2 = lapSpec.neutralised;
  const lap = Object.fromEntries(NOISE_COMPOUNDS.map((k) => [k, unknown.has(k) ? null : k === 'inter' || k === 'wet' ? { ...medium } : slick(k)])) as CarModel['lap'];
  const wear = Object.fromEntries(NOISE_COMPOUNDS.map((k) => [k, unknown.has(k) ? null : { ratePct: rates[k], scFactor: n2.sc.wearFactor, vscFactor: n2.vsc.wearFactor }])) as CarModel['wear'];
  const loss = spec.pitLossMs ?? { green: 22_000, vsc: 15_000, sc: 11_000, inLapShare: 0.3 };
  const stopIn = (condition: 'green' | 'vsc' | 'sc'): CarModel['stop']['green'] => ({
    laneMs: loss[condition] - STATIONARY_MS,
    inLapShare: loss.inLapShare,
    stationary: c.stationary ?? fixedStationary(STATIONARY_MS),
    releaseGapMs: RELEASE_GAP_MS,
  });
  return {
    role: c.role ?? 'ai',
    lap,
    start: { lap1Ms: 0, gridSlopeMs: 0, lap2Ms: 0, driverMs: 0, ...c.start },
    slot: c.slot ?? null,
    wear,
    cornerShare: Object.fromEntries(NOISE_COMPOUNDS.map((k) => [k, { ...(c.cornerShare?.[k] ?? EVEN) }])) as CarModel['cornerShare'],
    burn: { kgPerLap: c.fuelBurnKgPerLap ?? (c.fuelKg ?? 0) / n, scFactor: n2.sc.fuelFactor, vscFactor: n2.vsc.fuelFactor },
    imperfection: { scale: 0, shape: 1, meanMs: 0, bigRatePerLap: 0, bigSizeMs: 0, retireRatePerLap: 0, ...c.imperfection },
    racecraft: 0,
    stop: { green: stopIn('green'), vsc: stopIn('vsc'), sc: stopIn('sc') },
  };
}

/** The point race model and its build context of a spec (see the header). */
export function modelOf(spec: DpSpec = {}): { model: RaceModel; context: ModelContext } {
  const fromLap = spec.fromLap ?? 1;
  const totalLaps = spec.totalLaps ?? 30;
  const lapSpec = spec.lap ?? LAP;
  const car = carModelOf(spec, lapSpec, totalLaps - fromLap + 1);
  const cars = Array.from({ length: spec.fieldCars ?? 1 }, () => structuredClone(car));
  const off = lapSpec.compoundOffsetMs;
  const wet: WetParams = {
    slopePerMs: { slick: 1, inter: lapSpec.wetSlopePerMs.inter, wet: lapSpec.wetSlopePerMs.wet },
    offsetMs: { inter: off.inter - off.medium, wet: off.wet - off.medium },
  };
  const difficulty = spec.difficulty ?? null;
  const model: RaceModel = {
    cars,
    neutralised: { baseMs: spec.car?.paceMs ?? PACE_MS, scPaceFactor: lapSpec.neutralised.sc.paceFactor, scDeltaFactor: 1, scQueueGapMs: 500, vscPaceFactor: lapSpec.neutralised.vsc.paceFactor },
    passDifficulty: 0,
    hazard: { byLap: [], durationLaps: { sc: [1], vsc: [1] }, lobbyFactor: 1 },
    difficulty,
    wet,
  };
  const context: ModelContext = {
    usableLifeLaps: Object.fromEntries(NOISE_COMPOUNDS.map((k) => [k, null])) as ModelContext['usableLifeLaps'],
    hazardFile: null,
    lapsTotal: totalLaps,
    passCurve: { slopePerMs: 0, cap: 0, wetFactor: 1, drsFactor: 0 },
    cornerShare: cars.map((m) => m.cornerShare),
    slots: cars.map(() => null),
    difficulty,
    stretchEndFraction: spec.stretchEndFraction ?? 0,
    wet,
    limitPct: spec.limitPct ?? Number.POSITIVE_INFINITY,
    lobbyFactor: 1,
  };
  return { model, context };
}

/** A `DpInput`: a medium-shod AI car on new tyres, no hazard, no traffic, no wetness, no limit, one world, unless `spec` says otherwise. */
export function dpInput(spec: DpSpec = {}): DpInput {
  const fromLap = spec.fromLap ?? 1;
  const totalLaps = spec.totalLaps ?? 30;
  const n = totalLaps - fromLap + 1;
  const worldSpecs: readonly WorldSpec[] = spec.worlds ?? [{ u: 0.5, weight: 1, wetnessByLap: spec.wetnessByLap, trafficMsByLap: spec.trafficMsByLap }];
  const worlds: DpWorld[] = worldSpecs.map((w) => ({
    u: w.u ?? 0.5,
    weight: w.weight ?? 1 / worldSpecs.length,
    wetnessByLap: perLap(n, w.wetnessByLap),
    trafficMsByLap: perLap(n, w.trafficMsByLap),
  }));
  const car = spec.car ?? {};
  const compound = car.compound ?? 'medium';
  const { model, context } = modelOf(spec);
  return {
    car: carId(0),
    startCompound: spec.startCompound === undefined ? compound : spec.startCompound,
    grid: spec.grid ?? spec.startCompound === null,
    fromLap,
    totalLaps,
    model,
    context,
    carParams: { compound, tyreAge: car.tyreAge ?? 0, wearPct: car.wearPct ?? 0, fuelKg: car.fuelKg ?? 0 },
    sets: { ...NO_SETS, ...spec.sets },
    owesSecondCompound: spec.owesSecondCompound ?? false,
    hazard: { byLap: perLap(n, spec.scByLap), vscByLap: perLap(n, spec.vscByLap), scDur: Float64Array.from(spec.scDur ?? [1]), vscDur: Float64Array.from(spec.vscDur ?? [1]) },
    active: spec.active ?? null,
    worlds,
  };
}

/** `input` with world `w` alone (weight 1): what `solveDp` solves for that world. */
export const worldOf = (input: DpInput, w: number): DpInput => ({ ...input, worlds: [{ ...input.worlds[w]!, weight: 1 }] });

/** The plans of world `w`, in the result's order. */
export const plansOf = (plans: readonly DpPlan[], w: number): DpPlan[] => plans.filter((p) => p.world === w);

/** Per lap `fromLap … totalLaps` the start chance of `kind` from a track's hazard table, by ruling R22 ((n − 0.5) / totalLaps). */
export function chancesFrom(hazard: TrackHazard, fromLap: number, totalLaps: number, kind: 'sc' | 'vsc'): number[] {
  return Array.from({ length: totalLaps - fromLap + 1 }, (_, i) => chanceOn(hazard, fromLap + i, totalLaps, kind));
}

type Neutral = 'none' | 'sc' | 'vsc';

/**
 * The car between laps: its compound, laps run on the set, laps run on it since `fromLap` or its fitting, whether it
 * is the set it is on at `fromLap`, whether its next lap is a stop's out-lap, wear and fuel.
 */
type Car = { compound: NoiseCompound; onSet: number; stint: number; fitted: boolean; outLap: boolean; wearPct: number; fuelKg: number };

/** The car's model; none is a test's bug. */
export function carOf(input: DpInput): CarModel {
  const m = input.model.cars[input.car];
  if (m === null || m === undefined) throw new Error(`support: no model of car ${input.car}`);
  return m;
}

/** A car's lap values on `compound`; none is a test's bug (the DP never offers such a compound). */
export function lapValuesOf(input: DpInput, compound: NoiseCompound): LapValues {
  const v = carOf(input).lap[compound];
  if (v === null) throw new Error(`support: no lap values of ${compound}`);
  return v;
}

/** The first world's (the only one of a `worldOf` input) per-lap value of lap `lap`. */
const worldAt = (input: DpInput, key: 'wetnessByLap' | 'trafficMsByLap', lap: number): number => input.worlds[0]?.[key][lap - input.fromLap] ?? 0;

/** A queued car's state: the SC lap the DP reads is the queue's (review N7). */
export const QUEUED: QueueState = { gapAheadMs: null, inQueue: true };

/** Whether lap `lap` is race lap 1 or 2 of a grid start: it carries the standing start's term (R82). */
export const isStartLap = (input: DpInput, lap: number): boolean => input.grid === true && (lap === 1 || lap === 2);

/**
 * Car `input.car`'s green lap `lap` by the lap formula on its point values (ε at 0): the state at the lap's start
 * (see the header), on a grid start's laps 1 and 2 the standing start at the car's slot. The compound, the set's laps,
 * its mean wear and the fuel are `state`'s.
 */
export function greenLapMs(input: DpInput, state: { compound: NoiseCompound; onSet: number; wearPct: number; fuelKg: number }, lap: number): number {
  const m = carOf(input);
  const s: LapState = {
    ...(isStartLap(input, lap) && { raceStart: { lap: lap === 1 ? 1 : 2, slot: m.slot } }),
    progressLaps: lap - 1,
    fuelKg: state.fuelKg,
    setAgeLaps: state.onSet,
    wearPct: state.wearPct,
    difficulty: m.role === 'ai' ? input.model.difficulty : null,
    race: true,
    wetnessMs: worldAt(input, 'wetnessByLap', lap),
    tyreType: tyreTypeOf(state.compound),
  };
  return lapFormulaMs(lapValuesOf(input, state.compound), s, m.start, input.model.wet);
}

/** The laps a set may run (the limit): the fitted set's from `fromLap`, a new set's from its fitting; `Infinity` without one. */
function stintMax(input: DpInput, car: Pick<Car, 'compound' | 'fitted'>): number {
  if (car.fitted) return Math.max(1, Math.floor(lapsToLimitFrom(input.model, input.context, input.car, car.compound, input.carParams.wearPct)));
  return Math.floor(lapsToLimitFrom(input.model, input.context, input.car, car.compound, 0));
}

/** Whether the car may start another lap on its set (the limit). */
export const mayRun = (input: DpInput, car: Car): boolean => car.stint < stintMax(input, car);

/** The factor of a lap's wear and burn: 1 green, the model's SC or VSC factor neutralised. */
const factorOf = (f: { scFactor: number; vscFactor: number }, neutral: Neutral): number => (neutral === 'sc' ? f.scFactor : neutral === 'vsc' ? f.vscFactor : 1);

/** Lap `lap` of `car` under `neutral`: its time, and the car after it. */
function driveLap(input: DpInput, car: Car, lap: number, neutral: Neutral): { ms: number; after: Car } {
  const m = carOf(input);
  let ms: number;
  if (neutral !== 'none') ms = neutralisedLapMs(input.model.neutralised, neutral, QUEUED);
  else {
    ms = greenLapMs(input, car, lap);
    if (car.outLap) {
      // the out-lap's base: the formula without the new set's warm-up (none on a start lap) and fresh offset; the stop's
      // remainder on a green out-lap
      const v = lapValuesOf(input, car.compound);
      ms += -(isStartLap(input, lap) ? 0 : v.warmupMs[0]) - v.baseMs * v.freshOffset + outLapRemainderMs(v, v, input.context.stretchEndFraction);
    }
  }
  const wear = m.wear[car.compound];
  if (wear === null) throw new Error(`support: no wear of ${car.compound}`);
  return {
    ms,
    after: {
      ...car,
      onSet: car.onSet + 1,
      stint: car.stint + 1,
      outLap: false,
      wearPct: car.wearPct + wear.ratePct * factorOf(wear, neutral),
      fuelKg: Math.max(0, car.fuelKg - m.burn.kgPerLap * factorOf(m.burn, neutral)),
    },
  };
}

/**
 * A stop at the end of lap `lap` under `neutral` onto `compound`: `stopLapsMs`' lane loss and mean stationary time
 * (its base laps and its remainder are the in-lap's and out-lap's rows, `driveLap`), plus the lap's traffic.
 */
export function stopMs(input: DpInput, lap: number, neutral: Neutral, compound: NoiseCompound): number {
  const stop = carOf(input).stop[neutral === 'none' ? 'green' : neutral];
  const v = lapValuesOf(input, compound);
  const laps = stopLapsMs(stop, 0, 0, 0, v, v, meanStationaryMs(stop.stationary), 0, input.context.stretchEndFraction);
  return laps.inLapMs + laps.outLapMs + worldAt(input, 'trafficMsByLap', lap);
}

const startCar = (input: DpInput): Car => ({
  compound: input.carParams.compound,
  onSet: input.carParams.tyreAge,
  stint: 0,
  fitted: true,
  outLap: false,
  wearPct: input.carParams.wearPct,
  fuelKg: input.carParams.fuelKg,
});

const fittedSet = (compound: NoiseCompound, fuelKg: number): Car => ({ compound, onSet: 0, stint: 0, fitted: false, outLap: true, wearPct: 0, fuelKg });

/** Whether the car's model offers `compound` (review A8). */
const offered = (input: DpInput, compound: NoiseCompound): boolean => carOf(input).lap[compound] !== null;

/** Whether `stops` meet the compound rule for a car that starts on `start`. */
export function meetsRule(input: DpInput, stops: readonly { compound: NoiseCompound }[]): boolean {
  return !input.owesSecondCompound || stops.some((s) => DRY.includes(s.compound) && s.compound !== input.carParams.compound);
}

/** Every stint's laps of `stops` from `fromLap` to the flag: the fitted set's first, then each new set's. */
export function stintsOf(input: DpInput, stops: readonly { lap: number; compound: NoiseCompound }[]): { compound: NoiseCompound; fitted: boolean; laps: number }[] {
  const out: { compound: NoiseCompound; fitted: boolean; laps: number }[] = [];
  let from = input.fromLap;
  let compound = input.carParams.compound;
  let fitted = true;
  for (const s of stops) {
    out.push({ compound, fitted, laps: s.lap - from + 1 });
    from = s.lap + 1;
    compound = s.compound;
    fitted = false;
  }
  out.push({ compound, fitted, laps: input.totalLaps - from + 1 });
  return out;
}

/** Whether no stint of `stops` passes its laps to the limit (where no neutralisation comes). */
export function meetsLimit(input: DpInput, stops: readonly { lap: number; compound: NoiseCompound }[]): boolean {
  return stintsOf(input, stops).every((s) => s.laps <= stintMax(input, s));
}

/** The race time from `fromLap` to the flag with `stops` and the neutralisation of each lap (`neutralOf`, default green), in the first world. */
export function raceTimeMs(input: DpInput, stops: readonly { lap: number; compound: NoiseCompound }[], neutralOf: (lap: number) => Neutral = () => 'none'): number {
  let car = startCar(input);
  let total = 0;
  for (let lap = input.fromLap; lap <= input.totalLaps; lap++) {
    const neutral = neutralOf(lap);
    const { ms, after } = driveLap(input, car, lap, neutral);
    total += ms;
    car = after;
    const stop = stops.find((s) => s.lap === lap);
    if (stop !== undefined) {
      total += stopMs(input, lap, neutral, stop.compound);
      car = fittedSet(stop.compound, car.fuelKg);
    }
  }
  return total;
}

/** Every list of stops (≤ `maxStops`, within the sets, onto offered compounds) from `fromLap`, as `raceTimeMs` takes it. */
export function everyStopList(input: DpInput, maxStops = MAX_STOPS): { lap: number; compound: NoiseCompound }[][] {
  const out: { lap: number; compound: NoiseCompound }[][] = [];
  const sets = { ...input.sets };
  const walk = (from: number, acc: { lap: number; compound: NoiseCompound }[]): void => {
    out.push([...acc]);
    if (acc.length === maxStops) return;
    for (let lap = from; lap < input.totalLaps; lap++) {
      for (const compound of NOISE_COMPOUNDS) {
        if (sets[compound] <= 0 || !offered(input, compound)) continue;
        sets[compound]--;
        acc.push({ lap, compound });
        walk(lap + 1, acc);
        acc.pop();
        sets[compound]++;
      }
    }
  };
  walk(input.fromLap, []);
  return out;
}

/** The best deterministic plan (no neutralisation) by enumeration, rule and limit kept, with the runner-up's time; first world. */
export function bestDeterministic(input: DpInput): { stops: { lap: number; compound: NoiseCompound }[]; ms: number; runnerUpMs: number } {
  let best = { stops: [] as { lap: number; compound: NoiseCompound }[], ms: Infinity };
  let runnerUpMs = Infinity;
  for (const stops of everyStopList(input)) {
    if (!meetsRule(input, stops) || !meetsLimit(input, stops)) continue;
    const ms = raceTimeMs(input, stops);
    if (ms < best.ms) {
      runnerUpMs = best.ms;
      best = { stops, ms };
    } else if (ms < runnerUpMs) runnerUpMs = ms;
  }
  return { ...best, runnerUpMs };
}

/** The key of a plan's compound sequence. */
export const sequenceOf = (stops: readonly { compound: NoiseCompound }[]): string => stops.map((s) => s.compound).join('-');

type Neutralisation = { kind: Neutral; left: number };

/**
 * The closed-loop brute force in the first world: the expected remaining race time of the best play, every action and
 * every outcome walked, no table. `sequence` fixes the stops' compounds (exactly those, in order); `root` forces the
 * action at the end of `fromLap`; `rule: false` drops the compound rule, `limit: false` the limit.
 */
function expectedMs(input: DpInput, o: { sequence?: readonly NoiseCompound[]; root?: 'box' | 'stay'; rule?: boolean; limit?: boolean }): number {
  const rule = o.rule ?? true;
  const limit = o.limit ?? true;
  const sets = { ...input.sets };
  const { scDur, vscDur, byLap, vscByLap } = input.hazard;

  // the car's value from the start of `lap`, its neutralisation out (`out`, laps left after this one) or not
  const fromLapStart = (lap: number, car: Car, stops: NoiseCompound[], out: Neutralisation | null, noStart: boolean): number => {
    if (lap > input.totalLaps) {
      if (o.sequence !== undefined && stops.length !== o.sequence.length) return Infinity;
      if (rule && !meetsRule(input, stops.map((compound) => ({ compound })))) return Infinity;
      return 0;
    }
    if (limit && !mayRun(input, car)) return Infinity;
    if (out !== null) return driveAndDecide(lap, car, stops, out.kind, out.left);
    if (noStart) return driveAndDecide(lap, car, stops, 'none', 0);
    const i = lap - input.fromLap;
    const pSc = byLap[i] ?? 0;
    const pVsc = vscByLap[i] ?? 0;
    let v = 0;
    if (1 - pSc - pVsc > 0) v += (1 - pSc - pVsc) * driveAndDecide(lap, car, stops, 'none', 0);
    scDur.forEach((p, d) => {
      if (pSc * p > 0) v += pSc * p * driveAndDecide(lap, car, stops, 'sc', d);
    });
    vscDur.forEach((p, d) => {
      if (pVsc * p > 0) v += pVsc * p * driveAndDecide(lap, car, stops, 'vsc', d);
    });
    return v;
  };

  // lap `lap` under `neutral` with `left` neutralised laps after it, then the best action at its end
  const driveAndDecide = (lap: number, car: Car, stops: NoiseCompound[], neutral: Neutral, left: number): number => {
    const { ms, after } = driveLap(input, car, lap, neutral);
    const next: Neutralisation | null = neutral !== 'none' && left > 0 ? { kind: neutral, left: left - 1 } : null;
    const endsHere = neutral !== 'none' && left === 0;
    const forced = lap === input.fromLap ? o.root : undefined;
    let best = Infinity;
    if (forced !== 'box') best = fromLapStart(lap + 1, after, stops, next, endsHere);
    if (forced !== 'stay' && lap < input.totalLaps && stops.length < MAX_STOPS) {
      const choices = o.sequence !== undefined ? (o.sequence[stops.length] === undefined ? [] : [o.sequence[stops.length]!]) : NOISE_COMPOUNDS;
      for (const compound of choices) {
        if (sets[compound] <= 0 || !offered(input, compound)) continue;
        sets[compound]--;
        stops.push(compound);
        const v = stopMs(input, lap, neutral, compound) + fromLapStart(lap + 1, fittedSet(compound, after.fuelKg), stops, next, endsHere);
        stops.pop();
        sets[compound]++;
        if (v < best) best = v;
      }
    }
    return ms + best;
  };

  const car = startCar(input);
  if (input.active === null) return fromLapStart(input.fromLap, car, [], null, false);
  let v = 0;
  input.active.remaining.forEach((p, k) => {
    if (p > 0) v += p * driveAndDecide(input.fromLap, car, [], input.active!.condition, k);
  });
  return v;
}

/** Every compound sequence of at most `MAX_STOPS` stops within the sets, onto offered compounds. */
export function everySequence(input: DpInput): NoiseCompound[][] {
  const out: NoiseCompound[][] = [];
  const sets = { ...input.sets };
  const walk = (acc: NoiseCompound[]): void => {
    out.push([...acc]);
    if (acc.length === MAX_STOPS) return;
    for (const c of NOISE_COMPOUNDS) {
      if (sets[c] <= 0 || !offered(input, c)) continue;
      sets[c]--;
      acc.push(c);
      walk(acc);
      acc.pop();
      sets[c]++;
    }
  };
  walk([]);
  return out;
}

/** The brute force's answer in world `w` (default the first): per feasible sequence its expected time, and the box-this-lap and continue values. */
export function bruteForce(input: DpInput, w = 0): { bySequence: Map<string, number>; boxThisLap: number | null; continue: number } {
  const one = worldOf(input, w);
  const bySequence = new Map<string, number>();
  for (const sequence of everySequence(one)) {
    const v = expectedMs(one, { sequence });
    if (Number.isFinite(v)) bySequence.set(sequence.join('-'), v);
  }
  const box = expectedMs(one, { root: 'box' });
  const stay = expectedMs(one, { root: 'stay' });
  return { bySequence, boxThisLap: Number.isFinite(box) ? box : null, continue: Number.isFinite(stay) ? stay : expectedMs(one, { root: 'stay', rule: false, limit: false }) };
}

/**
 * A free start (`startCompound` `null`) fixed on a new set of `compound`: the car on it at age 0 and wear 0 (so the
 * fitted set's limit is a new set's), that set taken from `sets` (SP4.3d2 Task 8; see the header).
 */
export function fixedStart(input: DpInput, compound: NoiseCompound): DpInput {
  return {
    ...input,
    startCompound: compound,
    carParams: { ...input.carParams, compound, tyreAge: 0, wearPct: 0 },
    sets: { ...input.sets, [compound]: input.sets[compound] - 1 },
  };
}

/** The compounds a free start may start on: those with a set left whose values the model holds. */
export const startCompounds = (input: DpInput): NoiseCompound[] => NOISE_COMPOUNDS.filter((c) => input.sets[c] >= 1 && offered(input, c));

/** The plans of a result by their sequence key (of one world's plans). */
export const plansBySequence = (plans: readonly DpPlan[]): Map<string, DpPlan> => new Map(plans.map((p) => [sequenceOf(p.stops), p]));

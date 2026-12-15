// The forecast's field (spec 6.3; simulator switch Task C): every car's state as typed arrays, and what happens at a
// car's line: its lap ends (wear, fuel, a stop's new set) and its next lap starts (its lap time from the race model,
// its draws for that lap). The simulator reads only the plain race model (`RaceModel`, math §2.1–§2.8, §12) and its
// build context (`ModelContext`); every lap through the one owner of its kind:
// - a green lap: the lap formula (`lapFormulaMs`) on the car's values for its compound at the lap's state, the standing
//   start's term on laps 1 and 2 of a grid start (R82), the wet term (R92); in a drawn scenario plus the imperfection
//   ε − E[ε] (R91: ε the driver role's gamma at its scale and shape) and a big event at its rate, of its size;
// - a neutralised lap: `neutralisedLapMs` (R83) on the lap's queue state; no imperfection, big event or start term;
// - an out-lap: the formula without the new set's warm-up and fresh offset (they are the stop's remainder, `stopLapsMs`);
// - wear and burn per lap: the model's mean rate and burn, × the neutralised factors on an SC or VSC lap (A12 a).
import { NOISE_COMPOUNDS, tyreTypeOf, type CarModel, type ModelContext, type NoiseCompound, type Policy, type QueueState, type RaceModel, type RaceStartState, type Scenario, type StartingPoint } from '@pitwall/domain';
import { lapFormulaMs, type LapState } from '../shared/lap-formula/index.ts';
import { neutralisedLapMs } from '../shared/neutralised-lap/index.ts';
import { isWet } from '../track-wetness/wet.ts';
import { drawLap, drawsInto, gammaOf, LAP_DRAW, LAP_DRAWS, PURPOSE, streamKey, streamOf, uniformOf, type Draws, type ScenarioDraws } from './draws.ts';

/** A lap's neutralisation, by index: none, VSC, SC (SC wins where a scenario lists both). */
export const NEUTRAL = { none: 0, vsc: 1, sc: 2 } as const;

/**
 * The slots of a car's stepping state in `Field.car` (car `c` at `c × STRIDE`): what the point loop reads and writes
 * at every point, in one array so the loop loads few array headers (spec 10's budget). Integers and flags are stored
 * as doubles (exact).
 */
export const SLOT = {
  /** Its time at its last point. */
  tLast: 0,
  /** The next point it reaches (global: lap × points a lap + the point's index). */
  gNext: 1,
  /** The lap fraction at which it retires on this lap (`NO_RETIREMENT`: it does not). */
  retireAt: 2,
  /** The lap it is on: its lap time, its green lap time (the formula, no draw), its neutralisation (`NEUTRAL`), 1 on its in-lap. */
  lapMs: 3,
  greenMs: 4,
  neutral: 5,
  inLap: 6,
  /** Following: its summed pass hazard, the car holding it (-1: none), 1 in DRS range, 1 with a DRS pass chance. */
  hazard: 7,
  heldBy: 8,
  drsRange: 9,
  drsPass: 10,
} as const;
export const STRIDE = 16;

// The per-lap imports, bound once (a module runner reads an import from its namespace on every use; spec 10's budget).
const formula = lapFormulaMs;
const neutralisedLap = neutralisedLapMs;
const gamma = gammaOf;
const compounds = NOISE_COMPOUNDS;
const typeOf = tyreTypeOf;
const wetAt = isWet;
const keyOf = streamKey;
const streamAt = streamOf;
const uniformAt = uniformOf;
const drawLapInto = drawLap;
const SCATTER = PURPOSE.scatter;
const ACCEPT = PURPOSE.accept;
const RETIRE = PURPOSE.retire;
const D = LAP_DRAWS;
const D_BIG_EVENT = LAP_DRAW.bigEvent;
const D_RETIRE = LAP_DRAW.retire;
const D_GAMMA = LAP_DRAW.gamma;
const D_GAMMA_SHAPE = LAP_DRAW.gammaShape;
const W = STRIDE;
const RETIRE_AT = SLOT.retireAt;
const LAP_MS = SLOT.lapMs;
const GREEN_MS = SLOT.greenMs;
const NEUTRAL_AT = SLOT.neutral;
const IN_LAP = SLOT.inLap;
const HELD_BY = SLOT.heldBy;
const NONE = NEUTRAL.none;
const SC = NEUTRAL.sc;
const VSC = NEUTRAL.vsc;

/** A car that does not retire on this lap. */
export const NO_RETIREMENT = 2;

export type Field = {
  start: StartingPoint;
  /** The race model the race runs on (`opts.model`, else `start.model`) and its build context (`start.context`). */
  model: RaceModel;
  context: ModelContext;
  /** Whether the forecast is a grid start (`start.start` set): laps 1 and 2 carry the start term and no interaction (R82). */
  grid: boolean;
  policies: readonly Policy[];
  plain: boolean;
  draws: Draws;
  /**
   * The scenario's draws every forecast of it reads alike (`ScenarioDraws`: per car and lap at `lineIndex × LAP_DRAWS`
   * the lap draws), NaN until drawn: the caller's table for this scenario and seed, else this forecast's own.
   */
  lapDraws: Float64Array;
  /** The scenario's wetness per lap from `start.lap` (`Scenario.wetnessByLap`); undefined: the starting point's on every lap. */
  wetnessByLap: Float64Array | undefined;
  /**
   * Per lap number: the wetness the lap formula reads (`wetnessOn`) and 1 where the track is wet (`wetOn`, the pass
   * curve's wet factor), filled once per forecast: every car starting a lap reads the same two values.
   */
  wetnessMsByLap: Float64Array;
  wetByLap: Uint8Array;
  /** Per lap number: its neutralisation (`NEUTRAL`). */
  neutralByLap: Uint8Array;
  /** The last lap the forecast runs. */
  endLap: number;
  /** Per car and lap number (`lineIndex`): the compound index of its policy's stop at the end of that lap, -1 for none. */
  stopCompound: Int8Array;
  /** Per car: its stepping state (`SLOT`, `STRIDE` slots a car). */
  car: Float64Array;
  /** The race order (car slots, the leader first; the running cars only, `Run.m` of them), and the cars' draw keys. */
  order: Int16Array;
  carKeys: Int32Array;
  // per car: where it is
  lap: Int16Array;
  /** Its line times by lap number (`lineIndex`; NaN until it crosses that line). */
  lineT: Float64Array;
  running: Uint8Array;
  // per car: its set and its load
  compound: Uint8Array;
  wearPct: Float64Array;
  fuelKg: Float64Array;
  lapOnSet: Int16Array;
  /** 1 while its next lap to start is the out-lap of a stop (the new set's first lap). */
  outLap: Uint8Array;
  /** Our cars' sets fitted so far, per car and compound index. */
  setsUsed: Map<number, Int16Array>;
};

/** A lap's draws for a lap outside the field's lap numbers (a car placed on the lap before lap 0): drawn on every use. */
const outsideTable = new Float64Array(D);

/**
 * The lap states the forecast fills once per car and lap (the lap formula's input; no allocation in the loop): a lap
 * without the start term, and race lap 1 or 2 of a grid start with it.
 */
const STATE: LapState = { progressLaps: 0, fuelKg: 0, setAgeLaps: 0, wearPct: 0, difficulty: null, race: true, wetnessMs: 0, tyreType: 'slick' };
const RACE_START: RaceStartState = { lap: 1, slot: null };
const START_STATE: LapState = { ...STATE, raceStart: RACE_START };
/** One reused queue state (`neutralisedLapMs`' input). */
const QUEUE: QueueState = { gapAheadMs: null, inQueue: false };

/** A field's typed arrays, by size: per car, per car and lap, per lap. */
type Arrays = Pick<Field, 'lapDraws' | 'wetnessMsByLap' | 'wetByLap' | 'neutralByLap' | 'stopCompound' | 'car' | 'order' | 'carKeys' | 'lap' | 'lineT' | 'running' | 'compound' | 'wearPct' | 'fuelKg' | 'lapOnSet' | 'outLap'>;

function allocate(n: number, laps: number): Arrays {
  return {
    lapDraws: new Float64Array(n * laps * D),
    wetnessMsByLap: new Float64Array(laps),
    wetByLap: new Uint8Array(laps),
    neutralByLap: new Uint8Array(laps),
    stopCompound: new Int8Array(n * laps),
    car: new Float64Array(n * W),
    order: new Int16Array(n),
    carKeys: new Int32Array(n),
    lap: new Int16Array(n),
    lineT: new Float64Array(n * laps),
    running: new Uint8Array(n),
    compound: new Uint8Array(n),
    wearPct: new Float64Array(n),
    fuelKg: new Float64Array(n),
    lapOnSet: new Int16Array(n),
    outLap: new Uint8Array(n),
  };
}

/**
 * The last forecast's arrays, reused by the next of the same size (spec 10's budget: each typed array with its own
 * buffer costs about a microsecond to allocate). Every array is reset before use. Safe because one forecast runs at a
 * time (none calls another; a worker thread has its own module) and no forecast keeps its field past its result.
 */
let spare: { n: number; laps: number; arrays: Arrays } | undefined;

function arraysFor(n: number, laps: number): Arrays {
  if (spare === undefined || spare.n !== n || spare.laps !== laps) spare = { n, laps, arrays: allocate(n, laps) };
  const a = spare.arrays;
  a.neutralByLap.fill(0);
  a.car.fill(0);
  a.order.fill(0);
  a.lap.fill(0);
  a.lineT.fill(Number.NaN);
  a.outLap.fill(0);
  return a;
}

/** Copies a starting point's per-car array (one entry per car slot) into `to`. */
function copyCars(to: Uint8Array | Float64Array, from: ArrayLike<number>, n: number): void {
  for (let c = 0; c < n; c++) to[c] = from[c] ?? 0;
}

/** Whether `table` holds scenario `scenario`'s draws under base seed `seed` for `n` car slots and `laps` lap numbers. */
const drawsFit = (table: ScenarioDraws, seed: number, scenario: Scenario, n: number, laps: number): boolean =>
  table.base === seed && table.scenario === scenario.id && table.cars === n && table.laps === laps;

/** Car `c`'s model; a running car without one is a bug (C3: the builder simulates a slot as absent only when no car runs in it). */
function carModel(f: Field, c: number): CarModel {
  const m = f.model.cars[c];
  if (m === null || m === undefined) throw new Error(`race-forecast: car slot ${c} runs without a race model`);
  return m;
}

/**
 * The field of one forecast on `model`; `shared`: the caller's table of the scenario's draws (`ScenarioDraws`), read and
 * filled where it fits this scenario and seed, else the forecast draws into its own.
 */
export function createField(start: StartingPoint, model: RaceModel, context: ModelContext, policies: readonly Policy[], scenario: Scenario, seed: number, endLap: number, shared?: ScenarioDraws): Field {
  const n = start.cars;
  const laps = start.lapsTotal + 2;
  const a = arraysFor(n, laps);
  const table = shared !== undefined && drawsFit(shared, seed, scenario, n, laps) ? shared : undefined;
  if (table === undefined) a.lapDraws.fill(Number.NaN);
  const neutralByLap = a.neutralByLap;
  for (const x of scenario.neutralisations) {
    for (let l = Math.max(0, x.fromLap); l <= Math.min(laps - 1, x.toLap); l++) neutralByLap[l] = Math.max(neutralByLap[l] ?? 0, NEUTRAL[x.kind]);
  }
  fillStopTable(a.stopCompound, start, model, policies, laps);
  copyCars(a.compound, start.compound, n);
  copyCars(a.wearPct, start.wearPct, n);
  copyCars(a.fuelKg, start.fuelKg, n);
  const draws = drawsInto(seed, scenario.id, a.carKeys);
  const f: Field = {
    start,
    model,
    context,
    grid: start.start !== null,
    policies,
    plain: scenario.plain,
    draws,
    wetnessByLap: scenario.wetnessByLap,
    endLap,
    ...a,
    ...(table !== undefined && { lapDraws: table.lap }),
    setsUsed: new Map(Object.keys(start.sets).map((k) => [Number(k), new Int16Array(NOISE_COMPOUNDS.length)])),
  };
  for (let l = 0; l < laps; l++) {
    f.wetnessMsByLap[l] = pathWetnessOn(f, l);
    f.wetByLap[l] = pathWetOn(f, l) ? 1 : 0;
  }
  for (let c = 0; c < n; c++) {
    f.car[c * W + RETIRE_AT] = NO_RETIREMENT;
    f.car[c * W + HELD_BY] = -1;
    f.running[c] = start.retired[c] === 1 ? 0 : 1;
    if (f.running[c] === 1) carModel(f, c);
    f.lapOnSet[c] = (start.tyreAge[c] ?? 0) + 1;
  }
  return f;
}

/** The track's wetness on lap `lap` (`Scenario.wetnessByLap`; the starting point's where the scenario has none). */
function pathWetnessOn(f: Field, lap: number): number {
  const w = f.wetnessByLap;
  const i = lap - f.start.lap;
  if (w === undefined || w.length === 0 || i < 0) return f.start.wetness.wetnessMs;
  return w[Math.min(i, w.length - 1)] ?? f.start.wetness.wetnessMs;
}

/**
 * Whether the track is wet on lap `lap` by `track-wetness`'s one rule (O3): a scenario's path lap is one world, so the
 * rule with sd 0; the starting point's verdict where the scenario has none.
 */
function pathWetOn(f: Field, lap: number): boolean {
  const w = f.wetnessByLap;
  const i = lap - f.start.lap;
  if (w === undefined || w.length === 0 || i < 0) return f.start.wetness.wet;
  const ms = w[Math.min(i, w.length - 1)];
  return ms === undefined ? f.start.wetness.wet : wetAt(ms, 0, 0);
}

/** The last lap a forecast's per-lap tables hold: a later lap reads it (its path has ended by then, so it is the same). */
const tableLap = (f: Field, lap: number): number => Math.min(lap, f.wetByLap.length - 1);

/** The track's wetness on lap `lap`, from the field's table (`pathWetnessOn`). */
export const wetnessOn = (f: Field, lap: number): number => f.wetnessMsByLap[tableLap(f, lap)] ?? f.start.wetness.wetnessMs;

/** Whether the track is wet on lap `lap`, from the field's table (`pathWetOn`). */
export const wetOn = (f: Field, lap: number): boolean => (lap < 0 ? f.start.wetness.wet : f.wetByLap[tableLap(f, lap)] === 1);

/** Lap `lap`'s neutralisation (`NEUTRAL`); a lap past the tables' end is green. */
export const neutralOn = (f: Field, lap: number): number => (lap < 0 ? NONE : (f.neutralByLap[Math.min(lap, f.neutralByLap.length - 1)] ?? NONE));

export const lineIndex = (f: Field, car: number, lap: number): number => car * (f.start.lapsTotal + 2) + lap;

/**
 * Every car's stops by lap (`lineIndex`): the compound index of its policy's first stop at the end of that lap, -1 for
 * none (never at or after the flag). Built once, so a lap's start reads one entry instead of walking the policy. A stop
 * of a modelled car onto a compound its race model holds no values for is a caller's bug and throws (C3: exception =
 * bug): whatever needs such values is `unknown('notReceived')` before a forecast runs (the user's ruling 2026-12-12;
 * `notPlannedWhy`, `rivalCompounds` with `hasCompoundValues`).
 */
function fillStopTable(table: Int8Array, start: StartingPoint, model: RaceModel, policies: readonly Policy[], laps: number): void {
  table.fill(-1);
  for (let c = 0; c < start.cars; c++) {
    const modelled = model.cars[c] != null;
    for (const stop of policies[c]?.stops ?? []) {
      if (!Number.isInteger(stop.lap) || stop.lap < 0 || stop.lap >= start.lapsTotal) continue;
      if (modelled && !hasCompoundValues(model, c, stop.compound)) {
        throw new Error(`race-forecast: car slot ${c}'s policy stops onto ${stop.compound} on lap ${stop.lap}, whose values the race model does not hold`);
      }
      const at = c * laps + stop.lap;
      if (table[at] === -1) table[at] = NOISE_COMPOUNDS.indexOf(stop.compound);
    }
  }
}

/**
 * Whether car slot `k`'s race model holds values of `compound` (C3; the user's ruling 2026-12-12): its lap values and
 * its wear, what a car on it reads every lap. A check of values only, never of sets: a car holds a set whatever the model
 * holds, and whatever needs values it lacks is `unknown('notReceived')`. Without a model for the slot: false; without a
 * model at all (`undefined`): true (nothing to read).
 */
export function hasCompoundValues(model: { readonly cars: readonly (Pick<CarModel, 'lap' | 'wear'> | null)[] } | undefined, k: number, compound: NoiseCompound): boolean {
  if (model === undefined) return true;
  const car = model.cars[k];
  return car !== null && car !== undefined && car.lap[compound] !== null && car.wear[compound] !== null;
}

/** Car `c`'s stop at the end of lap `lap`: its compound index, -1 for none. */
export const stopAt = (f: Field, c: number, lap: number): number => f.stopCompound[lineIndex(f, c, lap)] ?? -1;

/** Car model `m`'s lap values on compound index `k`; a stop onto a compound without them throws (`fillStopTable`), so a car on one is a bug (C3). */
function lapValuesOf(m: CarModel, k: number): NonNullable<CarModel['lap'][NoiseCompound]> {
  const compound = compounds[k] ?? 'medium';
  const v = m.lap[compound];
  if (v === null) throw new Error(`race-forecast: a car runs on ${compound}, whose values the race model does not hold`);
  return v;
}

/**
 * Car `c`'s green lap `lap` by the lap formula (math §2.1): its values on its compound at the lap's state (session
 * progress the laps completed before it, R48; its fuel, set age and mean wear; the AI difficulty on an AI car's lap; the
 * standing start on laps 1 and 2 of a grid start, R82; the track's wetness and the tyre type, R92). On the out-lap of a
 * stop the new set's warm-up and fresh offset are left out: they are the stop's remainder (`stopLapsMs`, review A1).
 */
function greenLapMs(f: Field, c: number, m: CarModel, lap: number): number {
  const k = f.compound[c] ?? 0;
  const v = lapValuesOf(m, k);
  const raceStart = f.grid && (lap === 1 || lap === 2);
  const s = raceStart ? START_STATE : STATE;
  s.progressLaps = Math.max(0, lap - 1);
  s.fuelKg = f.fuelKg[c] ?? 0;
  s.setAgeLaps = (f.lapOnSet[c] ?? 1) - 1;
  s.wearPct = f.wearPct[c] ?? 0;
  s.difficulty = m.role === 'ai' ? f.model.difficulty : null;
  s.wetnessMs = wetnessOn(f, lap);
  s.tyreType = typeOf(compounds[k] ?? 'medium');
  if (raceStart) {
    RACE_START.lap = lap === 1 ? 1 : 2;
    RACE_START.slot = m.slot;
  }
  const ms = formula(v, s, m.start, f.model.wet);
  return f.outLap[c] === 1 ? ms - (raceStart ? 0 : v.warmupMs[0]) - v.baseMs * v.freshOffset : ms;
}

/**
 * Car `c` starts lap `lap` (`fromFraction`: where it is on that lap, 0 at its line). `gapAheadMs` and `inQueue`: its
 * queue state at the lap's start (R83): its gap to the car one position ahead (`null`: it leads), and whether it reached
 * its slot on the SC lap before.
 */
export function startLap(f: Field, c: number, lap: number, fromFraction: number, gapAheadMs: number | null, inQueue: boolean): void {
  const car = f.car;
  const b = c * W;
  const kind = neutralOn(f, lap);
  const m = carModel(f, c);
  const imp = m.imperfection;
  f.lap[c] = lap;
  car[b + NEUTRAL_AT] = kind;
  car[b + IN_LAP] = stopAt(f, c, lap) === -1 ? 0 : 1;
  car[b + RETIRE_AT] = NO_RETIREMENT;
  // the lap's first draws, shared by the scenario's forecasts (`Field.lapDraws`); a stream's later values on their use
  let d: Float64Array = outsideTable;
  let at = 0;
  if (!f.plain) {
    const inTable = lap >= 0 && lap < f.neutralByLap.length;
    if (inTable) {
      d = f.lapDraws;
      at = lineIndex(f, c, lap) * D;
    }
    if (!inTable || Number.isNaN(d[at] ?? Number.NaN)) drawLapInto(keyOf(f.draws, c, lap), d, at);
  }
  if (kind === NONE) {
    const green = greenLapMs(f, c, m, lap);
    car[b + GREEN_MS] = green;
    let noiseMs = 0;
    if (!f.plain) {
      // the imperfection, centred (R91): ε − E[ε], ε the role's gamma at its scale and shape
      if (imp.scale > 0) {
        // the standard gamma at the car's shape, drawn once per scenario, car and lap (`ScenarioDraws`)
        let g = d[at + D_GAMMA_SHAPE] === imp.shape ? (d[at + D_GAMMA] as number) : Number.NaN;
        if (Number.isNaN(g)) {
          const key = keyOf(f.draws, c, lap);
          g = gamma(streamAt(key, SCATTER), streamAt(key, ACCEPT), imp.shape);
          d[at + D_GAMMA] = g;
          d[at + D_GAMMA_SHAPE] = imp.shape;
        }
        noiseMs += imp.scale * g;
      }
      noiseMs -= imp.meanMs;
      // a big event (math §2.7): its rate per lap, its size
      if ((d[at + D_BIG_EVENT] ?? 1) < imp.bigRatePerLap) noiseMs += imp.bigSizeMs;
    }
    car[b + LAP_MS] = green + noiseMs;
  } else {
    // a neutralised lap replaces the formula (R83): the queue's pace, a car short of its slot closing at the delta's
    QUEUE.gapAheadMs = gapAheadMs;
    QUEUE.inQueue = inQueue;
    const ms = neutralisedLap(f.model.neutralised, kind === SC ? 'sc' : 'vsc', QUEUE);
    car[b + LAP_MS] = ms;
    car[b + GREEN_MS] = ms;
  }
  f.outLap[c] = 0;
  if (!f.plain && (d[at + D_RETIRE] ?? 1) < imp.retireRatePerLap) {
    const retireAt = streamRetireAt(f, c, lap);
    if (retireAt >= fromFraction) car[b + RETIRE_AT] = retireAt;
  }
}

/** Where on lap `lap` car `c` retires: its retirement stream's second uniform (the first decided whether it retires). */
const streamRetireAt = (f: Field, c: number, lap: number): number => uniformAt(streamAt(keyOf(f.draws, c, lap), RETIRE), 1);

/** The lap's wear and burn factor (A12 a): 1 on a green lap, the neutralised factor on an SC or VSC lap. */
const factorOf = (kind: number, f: { scFactor: number; vscFactor: number }): number => (kind === SC ? f.scFactor : kind === VSC ? f.vscFactor : 1);

/** Car `c` crossed the line ending lap `lap`: wear and fuel of the lap, a stop's new set; returns the stop's set if it stopped. */
export function endLap(f: Field, c: number, lap: number): NoiseCompound | undefined {
  const m = carModel(f, c);
  const kind = f.car[c * W + NEUTRAL_AT] ?? NONE;
  const k = f.compound[c] ?? 0;
  // the compound fitted now: after a stop the new compound's rate (the model's mean over the corners, math §2.2)
  const wear = m.wear[compounds[k] ?? 'medium'];
  if (wear === null || wear === undefined) throw new Error(`race-forecast: car slot ${c} runs on a compound whose wear the race model does not hold`);
  f.wearPct[c] = (f.wearPct[c] ?? 0) + wear.ratePct * factorOf(kind, wear);
  f.fuelKg[c] = Math.max(0, (f.fuelKg[c] ?? 0) - m.burn.kgPerLap * factorOf(kind, m.burn));
  f.lapOnSet[c] = (f.lapOnSet[c] ?? 0) + 1;
  const s = f.car[c * W + IN_LAP] === 1 ? stopAt(f, c, lap) : -1;
  return s === -1 ? undefined : fitStop(f, c, s);
}

/** Car `c` fits its stop's set of compound index `k` (a fresh one, or our car's next set of it); returns the compound. */
export function fitStop(f: Field, c: number, k: number): NoiseCompound {
  const s = f.start;
  const compound = compounds[k] ?? 'medium';
  lapValuesOf(carModel(f, c), k);
  f.compound[c] = k;
  f.lapOnSet[c] = 1;
  f.wearPct[c] = 0;
  f.outLap[c] = 1;
  const used = f.setsUsed.get(c);
  if (used !== undefined) {
    // our car fits its next set of that compound, at that set's wear; a fresh set once none is left
    const sets = (s.sets[c as keyof typeof s.sets] ?? []).filter((x) => x.compound === compound);
    const set = sets[used[k] ?? 0];
    if (set !== undefined) f.wearPct[c] = set.wearPct;
    used[k] = (used[k] ?? 0) + 1;
  }
  return compound;
}

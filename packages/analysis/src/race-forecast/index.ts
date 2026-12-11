// `race-forecast` (SP4.3a spec 6.3): a simulator (C50): the field to the flag under one scenario and one policy per
// car, from a starting point `forecast-field` built; draws only from the injected generator (C2). No reads, no
// cadence, no topic.
//
// Every car steps from point to point of the lap (braking zones, DRS detections and ends, the line; S25), all cars at
// one point before any at the next, in race order. A follower is held `minGapMs` behind the car ahead; at a braking zone
// a held, faster car passes by the pass curve on its pace advantage. Interaction is only between neighbours in race
// order, so a lapped car never holds a faster one (blue flags). Stops, retirements and neutralisations are events at
// the points; the lap's time comes from the race model (`field.ts`; simulator switch Task C). On laps 1 and 2 of a
// grid start nothing interacts (run5 revision §2.1: the start term holds the field's spread); from lap 3 the hold and
// the passes act. A pass's level is the track's `−passDifficulty` plus the follower's racecraft on the session curve's
// other terms (`context.passCurve`). A stop's in-lap and out-lap are `stop-cost`'s `stopLapsMs` (the one owner, A1, B4).
import { known, NOISE_COMPOUNDS, type CarModel, type ForecastResult, type ModelContext, type PassCurve, type Policy, type RaceModel, type Scenario, type StartingPoint, type StopCost, type StopValues } from '@pitwall/domain';
import { defineSimulator, type Rng } from '@pitwall/engine/readers';
import { passChance, type PassContext } from '../race-interaction/pass-chance.ts';
import { doubleStackWaitMs, drawStationaryMs, meanStationaryMs, stopLapsMs } from '../stop-cost/index.ts';
import { MEDIAN_PASS_HAZARD, PASS_MARGIN_MS, PLAIN_PASS_MIN_ADVANTAGE_MS } from './constants.ts';
import { normalOf, PURPOSE, streamKey, streamOf, uniform, uniformOf, type ScenarioDraws } from './draws.ts';
import { createField, endLap, fitStop, lineIndex, NEUTRAL, neutralOn, SLOT, startLap, stopAt, STRIDE, wetOn, type Field } from './field.ts';
import { lapPointsOf, POINT, type LapPoints } from './points.ts';
import { result } from './result.ts';
import { startLapOf, yieldedRejoinMs } from './stop.ts';

export {
  rejoinOnRoad,
  startLapOf,
  stopCostMs,
  stopCostOf,
  stopCostOfLoss,
  stopperRejoin,
  yieldedRejoinMs,
  type RoadAtLine,
  type StopCondition,
  type StopLosses,
  type StopperRejoin,
} from './stop.ts';
export { holdsCompound } from './field.ts';

export const SIMULATOR = defineSimulator('race-forecast');

// The hot loop's imports, bound once: under a module runner (vitest) every use of an import is a property read on its
// module's namespace, which keeps the loop from being optimised (the budget, spec 10).
const BRAKING = POINT.braking;
const DETECTION = POINT.detection;
const DRS_END = POINT.drsEnd;
const LINE = POINT.line;
const GREEN = NEUTRAL.none;
const SC = NEUTRAL.sc;
const PASS = PURPOSE.pass;
const STOP = PURPOSE.stop;
const MEDIAN_HAZARD = MEDIAN_PASS_HAZARD;
const MARGIN_MS = PASS_MARGIN_MS;
const passAt = passChance;
const uniformDraw = uniform;
const keyOf = streamKey;
const lapStart = startLap;
const lapEnd = endLap;
const lineAt = lineIndex;
const W = STRIDE;
const T_LAST = SLOT.tLast;
const G_NEXT = SLOT.gNext;
const RETIRE_AT = SLOT.retireAt;
const LAP_MS = SLOT.lapMs;
const GREEN_MS = SLOT.greenMs;
const NEUTRAL_AT = SLOT.neutral;
const IN_LAP = SLOT.inLap;
const HAZARD = SLOT.hazard;
const HELD_BY = SLOT.heldBy;
const DRS_RANGE = SLOT.drsRange;
const DRS_PASS = SLOT.drsPass;

/** A follower this close to `minGapMs` (floating error) counts as held; a car this close to its SC slot has reached it. */
const HELD_EPS_MS = 1e-6;
const PIT_LOSS = ['green', 'vsc', 'sc'] as const;
type Condition = (typeof PIT_LOSS)[number];

type Run = { f: Field; pts: LapPoints; order: Int16Array; m: number };

/**
 * Per car slot its pass curve (run5 revision §2.1): the level `−passDifficulty + racecraft` of the car as follower, the
 * curve's other terms the session's (`context.passCurve`). Built once per model and context (a model is plain and never
 * changes; a scenario's drawn model is shared by its forecasts).
 */
const curvesBuilt = new WeakMap<RaceModel, { context: ModelContext; curves: PassCurve[] }>();

function curvesOf(model: RaceModel, context: ModelContext): PassCurve[] {
  const had = curvesBuilt.get(model);
  if (had !== undefined && had.context === context) return had.curves;
  const curves = model.cars.map((m): PassCurve => ({ ...context.passCurve, level: -model.passDifficulty + (m?.racecraft ?? 0) }));
  curvesBuilt.set(model, { context, curves });
  return curves;
}

/** The race model a forecast runs on: `opts.model`, else the starting point's; neither, or no build context, is a bug (C3). */
function modelOf(start: StartingPoint, model: RaceModel | undefined): { model: RaceModel; context: ModelContext } {
  const m = model ?? start.model;
  if (m === undefined) throw new Error('race-forecast: a starting point without a race model (forecast-field fills it)');
  if (start.context === undefined) throw new Error("race-forecast: a starting point without the race model's build context");
  return { model: m, context: start.context };
}

/** DRS is enabled from `fromLap` (`start.drs`), off on a neutralised lap and the lap after one. */
const drsOn = (f: Field, fromLap: number, lap: number): boolean => lap >= fromLap && f.neutralByLap[lap] === GREEN && f.neutralByLap[lap - 1] === GREEN;

/** Where global point `g` is, in laps (lap number plus lap fraction; the line ends its lap). */
const posOf = (pts: LapPoints, g: number): number => {
  const P = pts.fraction.length;
  const i = g % P;
  return (g - i) / P + (pts.fraction[i] ?? 0);
};

/** Car `c`'s time at point `g`; back-extrapolated at its lap time for a car that started the forecast past `g`. */
function tAt(r: Run, c: number, g: number): number {
  const car = r.f.car;
  const last = (car[c * W + G_NEXT] ?? 0) - 1;
  const t = car[c * W + T_LAST] ?? 0;
  if (last === g) return t;
  return t - (posOf(r.pts, last) - posOf(r.pts, g)) * (car[c * W + LAP_MS] ?? 0);
}

/**
 * The field at the flag (or at `opts.toLap`) under `scenario`, each car following its policy (by car slot).
 * `opts.draws`: the caller's table of the scenario's draws (`scenarioDrawsTable`), so the scenario's forecasts draw
 * each value once; the result is the same with or without it. `opts.model`: the race model the race runs on (one
 * scenario's drawn model, `scenarioModel`), else `start.model`; `result.drawn` says which (review A24). A starting
 * point without a model is a bug (C3) and throws.
 */
export function raceForecast(start: StartingPoint, policies: readonly Policy[], scenario: Scenario, rng: Rng, opts?: { trace?: boolean; toLap?: number; draws?: ScenarioDraws; model?: RaceModel }): ForecastResult {
  const { model, context } = modelOf(start, opts?.model);
  const pts = lapPointsOf(start.track.brakingZones, start.track.drsZones);
  const P = pts.fraction.length;
  const toLap = opts?.toLap;
  const toFlag = toLap === undefined || toLap >= start.lapsTotal;
  const lastLap = toFlag ? start.lapsTotal : toLap;
  const f = createField(start, model, context, policies, scenario, rng.int(0, 2_147_483_647), lastLap, opts?.draws);
  const order = f.order;
  let m = 0;
  for (const c of start.order) if (f.running[c] === 1) order[m++] = c;
  const r: Run = { f, pts, order, m };
  place(r);

  const it = start.interaction;
  const minGapMs = it.minGapMs;
  const heldWithinMs = minGapMs + HELD_EPS_MS;
  const drsGainMs = it.drsStraightGainMs;
  // the one DRS rule, race-interaction's (forecast-field fills it, F7)
  const drsRangeMs = start.drs.rangeMs;
  const drsFromLap = start.drs.fromLap;
  // the one pass curve, race-interaction's (O13), per follower at its level; one context, updated per pass draw (no
  // allocation in the loop)
  const curves = curvesOf(model, context);
  const pass: PassContext = { curve: curves[0] ?? { ...context.passCurve, level: -model.passDifficulty }, wet: false, drs: false, drsRangeMs: Math.max(0, drsRangeMs) };
  // laps 1 and 2 of a grid start: no interaction (run5 revision §2.1)
  const grid = f.grid;
  // a wet lap scales the pass chance (`track-wetness`'s one rule, O3); per lap where the scenario carries a wetness path
  // (SP4.3b spec §7.1)
  const wetPath = f.wetnessByLap !== undefined;
  let wet = start.wetness.wet;
  const plain = f.plain;
  const fieldDraws = f.draws;
  const { car, running } = f;
  const kinds = pts.kind;
  const fractions = pts.fraction;
  const segments = pts.segment;

  // the loop's counters stay small integers (a double counter makes every point's `%` a float modulus)
  let gFrom = 0x7fffffff;
  // from `gSync` on every running car reaches every point (each car steps every point from its first)
  let gSync = 0;
  for (let k = 0; k < r.m; k++) {
    const gNext = car[(order[k] ?? 0) * W + G_NEXT] ?? 0;
    gFrom = Math.min(gFrom, gNext);
    gSync = Math.max(gSync, gNext);
  }
  const gEnd = lastLap * P + P - 1;
  let i = gFrom % P;
  let lap = (gFrom - i) / P;
  if (wetPath) wet = wetOn(f, lap);
  let interact = !(grid && lap <= 2);
  for (let g = gFrom; g <= gEnd; g++) {
    const kind = kinds[i] ?? LINE;
    const at = fractions[i] ?? 1;
    const segment = segments[i] ?? 0;
    const drs = (kind === DETECTION || kind === DRS_END) && drsOn(f, drsFromLap, lap);
    const drsEnd = kind === DRS_END && drs;
    const gAfter = g + 1;
    const synced = g >= gSync;
    let m = r.m;
    // the car ahead, its state's offset, and (when `aheadAt`, it has already stepped this point) its time here
    let ahead = -1;
    let a = 0;
    let aheadAt = false;
    let aheadT = 0;
    for (let k = 0; k < m; k++) {
      const c = order[k] ?? 0;
      const b = c * W;
      if (!synced && car[b + G_NEXT] !== g) {
        ahead = c;
        a = b;
        aheadAt = false;
        continue;
      }
      if (at >= (car[b + RETIRE_AT] ?? 2)) {
        // it retires before this point: it leaves the race order
        running[c] = 0;
        order.copyWithin(k, k + 1, m);
        m--;
        r.m = m;
        k--;
        continue;
      }
      // its lap time spread over the lap (a neutralised lap's is the queue's or the closing car's, `neutralisedLapMs`)
      const nc = car[b + NEUTRAL_AT] ?? GREEN;
      let t = (car[b + T_LAST] ?? 0) + segment * (car[b + LAP_MS] ?? 0);
      if (drsEnd && car[b + DRS_RANGE] === 1) t -= drsGainMs;
      let passed = false;
      let passedT = 0;
      if (ahead >= 0 && interact) {
        // the car ahead has mostly just passed this point (always once synced); else its time is back-extrapolated
        const ta = aheadAt ? aheadT : tAt(r, ahead, g);
        const within = t - ta <= heldWithinMs;
        if (!within || car[b + HELD_BY] !== ahead) car[b + HAZARD] = 0;
        car[b + HELD_BY] = within ? ahead : -1;
        t = Math.max(t, ta + minGapMs);
        if (kind === BRAKING) {
          if (within && nc === GREEN) {
            const advantageMs = (car[a + GREEN_MS] ?? 0) - (car[b + GREEN_MS] ?? 0);
            if (advantageMs > 0 && car[a + NEUTRAL_AT] === GREEN && car[b + IN_LAP] === 0) {
              // DRS is decided by the hand-over at the zone's DRS end (`DRS_PASS`), so the held car's gap counts as in range
              pass.curve = curves[c] ?? pass.curve;
              pass.wet = wet;
              pass.drs = car[b + DRS_PASS] === 1;
              const p = passAt(advantageMs, 0, pass);
              let passes: boolean;
              if (plain && advantageMs <= PLAIN_PASS_MIN_ADVANTAGE_MS) {
                // plain is the mode: below the minimum advantage a pass is less likely than not, so it stays behind
                passes = false;
              } else if (plain) {
                // plain: the held car passes once its summed hazard reaches the median pass time's
                const h = (car[b + HAZARD] ?? 0) + (p >= 1 ? Infinity : -Math.log1p(-p));
                car[b + HAZARD] = h;
                passes = h >= MEDIAN_HAZARD;
              } else passes = uniformDraw(keyOf(fieldDraws, c, lap), PASS, i) < p;
              if (passes) {
                t = ta - MARGIN_MS;
                order[k - 1] = c;
                order[k] = ahead;
                car[b + HAZARD] = 0;
                car[b + HELD_BY] = -1;
                // the passed car now leads the next one, at its time here
                passed = true;
                passedT = ta;
              }
            }
          }
          car[b + DRS_PASS] = 0;
        } else if (kind === DETECTION) car[b + DRS_RANGE] = drs && t - ta <= drsRangeMs ? 1 : 0;
        else if (kind === DRS_END) car[b + DRS_PASS] = drs && car[b + DRS_RANGE] === 1 && car[a + DRS_RANGE] === 0 ? 1 : 0;
      } else {
        car[b + HELD_BY] = -1;
        car[b + HAZARD] = 0;
        if (kind === DETECTION) car[b + DRS_RANGE] = 0;
        else if (kind === DRS_END || kind === BRAKING) car[b + DRS_PASS] = 0;
      }
      car[b + T_LAST] = t;
      car[b + G_NEXT] = gAfter;
      // a car entering the pits holds nobody at the line
      if (!(kind === LINE && car[b + IN_LAP] === 1)) {
        ahead = order[k] ?? c;
        a = ahead * W;
        aheadAt = true;
        aheadT = passed ? passedT : t;
      }
    }
    if (kind === LINE) crossLine(r, g, lap);
    if (++i === P) {
      i = 0;
      lap++;
      if (wetPath) wet = wetOn(f, lap);
      interact = !(grid && lap <= 2);
    }
  }
  const out = result(f, toFlag, opts?.trace === true);
  out.drawn = opts?.model !== undefined;
  return out;
}

/** Every car on its lap at its lap fraction (`startLapOf`), its last point's time back-extrapolated. */
function place(r: Run): void {
  const { f, pts, order } = r;
  const s = f.start;
  const P = pts.fraction.length;
  for (let k = 0; k < r.m; k++) {
    const c = order[k] ?? 0;
    const at = s.lapFraction[c] ?? 0;
    const lap = startLapOf(s, c);
    // at its line with a stop at the end of the lap it just finished: its in-lap is done, it is in the pit lane (F2)
    const pitting = at === 0 && lap >= 1 ? stopAt(f, c, lap - 1) : -1;
    if (pitting !== -1) fitStop(f, c, pitting);
    // its queue state on its first lap: the road's gap to the car ahead (R83)
    const ahead = k === 0 ? -1 : (order[k - 1] ?? -1);
    lapStart(f, c, lap, at, ahead === -1 ? null : (s.gapMs[c] ?? 0) - (s.gapMs[ahead] ?? 0), false);
    let i = 0;
    while ((pts.fraction[i] ?? 1) <= at) i++;
    const lapMs = f.car[c * W + LAP_MS] ?? 0;
    f.car[c * W + G_NEXT] = lap * P + i;
    f.car[c * W + T_LAST] = -(at - (i === 0 ? 0 : (pts.fraction[i - 1] ?? 0))) * lapMs;
    // it pays the out-lap part of its stop only (no double stack: its box is behind it)
    if (pitting !== -1) {
      const parts = stopParts(f, c, lap - 1, pitting);
      f.car[c * W + T_LAST] = (f.car[c * W + T_LAST] ?? 0) + stopLapsMs(parts.stop, 0, 0, parts.outGreenShare, parts.set, parts.set, parts.stationaryMs, 0, f.context.stretchEndFraction).outLapMs;
    }
    if (lap >= 1) f.lineT[lineAt(f, c, lap - 1)] = -at * lapMs;
  }
}

/** A stop's values, its new set's lap values, its drawn stationary time and its out-lap's green share. */
type StopParts = { stop: StopValues; set: NonNullable<CarModel['lap']['medium']>; stationaryMs: number; outGreenShare: number };

/**
 * Car `c`'s stop at the end of lap `lap` onto compound index `k` (math §2.4; R87): its values under the in-lap's
 * condition, the new set's values, its stationary time (drawn from its mixture by its role's level odds in a drawn
 * scenario, `drawStationaryMs`; the mixture's mean in a plain one) and the out-lap's green share (no tyre term acts on a
 * neutralised out-lap, R83).
 */
function stopParts(f: Field, c: number, lap: number, k: number): StopParts {
  const m = f.model.cars[c] as CarModel;
  const condition: Condition = PIT_LOSS[neutralOn(f, lap)] ?? 'green';
  const stop = m.stop[condition];
  const set = m.lap[NOISE_COMPOUNDS[k] ?? 'medium'] as StopParts['set'];
  let stationaryMs: number;
  if (f.plain) stationaryMs = meanStationaryMs(stop.stationary);
  else {
    const stream = streamOf(streamKey(f.draws, c, lap), STOP);
    stationaryMs = drawStationaryMs(stop.stationary, uniformOf(stream, 0), normalOf(stream, 1));
  }
  return { stop, set, stationaryMs, outGreenShare: neutralOn(f, lap + 1) === GREEN ? 1 : 0 };
}

/**
 * A stop's values as `doubleStackWaitMs` takes them (`StopCost`: the stop's known values; the inverse of `stop-cost`'s
 * `stopValuesOf`).
 */
const costOf = (stop: StopValues): StopCost => ({ laneMs: known(stop.laneMs, 0), inLapShare: known(stop.inLapShare, 0), stationary: known(stop.stationary, 0), releaseGapMs: known(stop.releaseGapMs, 0) });

/**
 * Every car crossed the line ending `lap` at point `g`: its line time, its stop (`stopLapsMs`: the in-lap's lane share
 * before the line, the rest, the stationary time, the double stack's wait and the new set's remainder after it), then,
 * in the race order after the stoppers rejoined, its next lap with its queue state from the gaps at this line.
 */
function crossLine(r: Run, g: number, lap: number): void {
  const { f, order } = r;
  const car = f.car;
  const stretchEnd = f.context.stretchEndFraction;
  const crossed: number[] = [];
  const stoppers: number[] = [];
  // our box's last exit (math §2.4, R41): the box arrival is the line (the timing line lies before the box)
  let boxExitMs: number | null = null;
  for (let k = 0; k < r.m; k++) {
    const c = order[k] ?? 0;
    const b = c * W;
    if (car[b + G_NEXT] !== g + 1) continue;
    // placed just past this line (its line time set by place): it crossed it before the start
    if (!Number.isNaN(f.lineT[lineAt(f, c, lap)] ?? Number.NaN)) continue;
    crossed.push(c);
    const t = car[b + T_LAST] ?? 0;
    const fitted = car[b + IN_LAP] === 1 ? stopAt(f, c, lap) : -1;
    lapEnd(f, c, lap);
    if (fitted === -1) {
      f.lineT[lineAt(f, c, lap)] = t;
      continue;
    }
    stoppers.push(c);
    const p = stopParts(f, c, lap, fitted);
    const laps = stopLapsMs(p.stop, 0, 0, p.outGreenShare, p.set, p.set, p.stationaryMs, 0, stretchEnd);
    // a stopping car's in-lap pays its share of the lane loss before the line (F2)
    const entry = t + laps.inLapMs;
    f.lineT[lineAt(f, c, lap)] = entry;
    let outMs: number = laps.outLapMs;
    if (f.setsUsed.has(c)) {
      // our cars share one box: a car arriving while the other is in it waits for its exit and its release gap
      const w = doubleStackWaitMs(costOf(p.stop), entry, boxExitMs);
      const wait = w.known ? w.value : 0;
      if (wait > 0) outMs = stopLapsMs(p.stop, 0, 0, p.outGreenShare, p.set, p.set, p.stationaryMs, wait, stretchEnd).outLapMs;
      boxExitMs = entry + wait + p.stationaryMs;
    }
    car[b + T_LAST] = entry + outMs;  }
  if (stoppers.length > 0) yieldAtPitExit(r, g, stoppers);
  // the stoppers rejoin where their time puts them; on a grid start's laps 1 and 2 (no hold) every car does
  if (stoppers.length > 0 || (f.grid && lap <= 2)) sortByTime(r, g);
  const next = lap + 1;
  if (next > f.endLap) return;
  // a car's queue state on the next lap (R83): its gap to the car one position ahead at this line; in the queue when it
  // reached its slot on this SC lap
  const wasSc = neutralOn(f, lap) === SC;
  const slotMs = f.model.neutralised.scQueueGapMs + HELD_EPS_MS;
  for (let k = 0; k < r.m; k++) {
    const c = order[k] ?? 0;
    if (!crossed.includes(c)) continue;
    const gapAheadMs = k === 0 ? null : tAt(r, c, g) - tAt(r, order[k - 1] ?? 0, g);
    lapStart(f, c, next, 0, gapAheadMs, wasSc && gapAheadMs !== null && gapAheadMs <= slotMs);
  }
}

/** The race order by time at point `g` (stable insertion sort: only cars that fell behind move back). */
function sortByTime(r: Run, g: number): void {
  const order = r.order;
  for (let k = 1; k < r.m; k++) {
    const c = order[k] ?? 0;
    const t = tAt(r, c, g);
    let j = k - 1;
    while (j >= 0 && tAt(r, order[j] ?? 0, g) > t) {
      order[j + 1] = order[j] ?? 0;
      j--;
    }
    order[j + 1] = c;
  }
}

/**
 * The pit-exit yield (SP4.3b Task 11h, the 2026-11-13 pit-stop diagnosis: in F1 25 a stopper rejoining just ahead of a
 * car that stayed out yields to it): a stopper whose rejoin time T at the line `g` has a non-stopping car crossing it at
 * t_o in [T, T + minGapMs) rejoins at t_o + minGapMs, behind the first such car. Once, against the times before any yield.
 */
function yieldAtPitExit(r: Run, g: number, stoppers: readonly number[]): void {
  const { f, order } = r;
  const car = f.car;
  const minGapMs = f.start.interaction.minGapMs;
  const rejoins = stoppers.map((c) => car[c * W + T_LAST] ?? 0);
  const stayedOut = (k: number): number | undefined => {
    const o = order[k] ?? 0;
    return stoppers.includes(o) ? undefined : tAt(r, o, g);
  };
  for (let s = 0; s < stoppers.length; s++) car[(stoppers[s] ?? 0) * W + T_LAST] = yieldedRejoinMs(rejoins[s] ?? 0, r.m, stayedOut, minGapMs);
}

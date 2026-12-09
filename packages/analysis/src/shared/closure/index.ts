// The closure check (race model Plan 2 Task X1; math §3.2 "Wear within a stint", R36, R50, R56, R80): per window of a
// session, what happened minus the model's terms (C1's lap formula, C2's stop cost), also against the field's same
// laps, with the entries a residual in that window kind points at. A diagnostic: stores and publishes nothing (C47).
//
// The windows (`windowsOf`; supervisor rulings Q1 a, Q2 a): every current lap (C25) of a car is in at most one window,
// by priority neutralised > start > stop > stintStart > stint:
// - neutralised: the car's laps that ran under an SC or VSC (`touchesNeutralisation`, lap-classes' share), one window
//   per car and neutralisation (`neutralisationsOverlapping` over the lap's frames, C26);
// - start: a race's laps 1 and 2 (the weekend-phase span's kind);
// - stop: a stop's in-lap (`stop.lap`) and out-lap (the next);
// - stintStart: the first 3 laps of a stint (the stint records, C45; a lap after the last one belongs to the running
//   set, as `warmupWindow` reads it); stint: each later lap of a stint alone.
// An in- or out-lap of no stop (a garage run's) is in no window: no model term holds its pit-lane time.
//
// The closure (`closure`): per window the sum over its laps of the lap time less the lap formula (`lapFormulaMs`) at
// the lap's state, with the values `values(car, role, compound, asOf)` gives for the lap's driver role (`driverRoleAt`,
// C39) and compound as of its window's start (`asOf`, D6: the session's last checkpoint at or before the window's first
// frame, `checkpointsOf`); on a race's laps 1–2 with the
// standing start's term at the car's grid slot (R82; a pit-lane starter's slot `null`), on a neutralised lap R83's
// neutralised lap mixed with the green formula by the lap's SC and VSC shares (`mixedLapMs`; the car's gap to the car
// ahead at the lap's start from the two cars' line crossings), each where the values hold the term (FIXRUN5 D14). Every
// window's laps less C2's stop cost over each routine stop's in- and out-lap it holds, at the stop's own condition, so a
// stop under SC or VSC inside its neutralised window too (D7; `stopCostOverLaps`, ruling Q4 a; C43: the out-lap's
// warm-up and its fresh offset outside the stretch are C2's, so the out-lap's lap formula holds neither, and on a
// neutralised out-lap only its green share of them, no tyre term acting on a neutralised lap, R83; the stretch ends at
// the out-lap's first mini-sector boundary after pit exit, `pitExitBoundaryOf`, and a stop whose boundary is unknown
// has no row).
// Against the field: each lap's residual with the levels at 0 less the field reference of its same laps
// (`fieldReference`, R42: the other cars' clean laps outside warm-up windows that started in a race-clock window around
// it, each against its car's full learned prediction, R46); a window with a lap without a reference has none
// (`unknown('notApplicable')`, ruling Q5; C3). A window holding a lap the model cannot predict (no role, values,
// fuel or wear unknown, not dry, AI difficulty unknown on an AI lap, a start or neutralised term the values hold but do
// not know, a race's lap 1 or 2 of a car without a grid fact), or a stop that is not routine (a penalty, a repair, an
// unclassified one: C2 holds none of them, R41, R52), has no row.
import {
  carLocationSpans,
  currentLaps,
  known,
  unknown,
  weekendPhaseSpans,
  type ActualCompound,
  type CarId,
  type EntryKey,
  type Known,
  type LapRecord,
  type Ms,
  type PitStopRecord,
  type ProfileId,
  type RaceLength,
  type StopCost,
  type StopTimeMixture,
} from '@pitwall/domain';
import { driverRoleAt, situationAt, type DeepReadonly, type Projection, type SessionSlice } from '@pitwall/engine/readers';
import { neutralisedMsByKind, touchesNeutralisation } from '../../lap-classes/index.ts';
import { DRIVER_LEVEL_ODDS, LEVEL_JITTER_MS, LEVEL_MS, LEVEL_ODDS } from '../../pit-stop/entries.ts';
import { doubleStackWaitMs, stopCostOverLaps } from '../../stop-cost/index.ts';
import { FIELD_WINDOW_DEFAULT_MS, fieldReferences, type LapResidual } from '../field-reference/index.ts';
import { fullResidualMs, lapFormulaMs, progressLapsIndexOfCurrent, warmupWindow, type LapState, type LapValues, type RaceStartValues } from '../lap-formula/index.ts';
import { neutralisationsOverlapping } from '../neutralised.ts';
import { mixedLapMs, type NeutralisedValues, type QueueState } from '../neutralised-lap/index.ts';
import { cleanLap, stopCondition, type StopCondition } from '../slices/conditions.ts';
import type { DriverRole } from '../slices/driven.ts';
import { dryLaps } from '../slices/dry.ts';
import { pitExitBoundaryOf } from '../pit-stretch/exit-boundary.ts';
import { membershipSourceOf } from '../slices/membership.ts';
import { stopClasses } from '../slices/stops.ts';

/** The window kinds: a stop's in- and out-lap; a stint's first 3 laps; a stint's later laps; an SC or VSC phase; race laps 1–2. */
export type WindowKind = 'stop' | 'stintStart' | 'stint' | 'neutralised' | 'start';

/** The window kinds in report order. */
export const WINDOW_KINDS: readonly WindowKind[] = ['stop', 'stintStart', 'stint', 'neutralised', 'start'];

/** One window: one car's laps (lap numbers, current versions, C25) of one kind. */
export type Window = { kind: WindowKind; car: CarId; laps: readonly number[] };

/**
 * A window's closure: the residual summed over its laps, the same against the field's same laps (`unknown` where a lap
 * of the window has no field reference: a start window's laps never do, ruling Q5), the entries it points at.
 */
export type ClosureRow = {
  window: Window;
  car: CarId;
  residualMs: number;
  fieldResidualMs: Known<number>;
  entries: EntryKey[];
  /**
   * A window holding a modelled stop: the stop's cost over its laps as the row subtracted it (D10): its lane loss, its
   * stationary time (the mixture's mean, plus a double stack's wait) and the remainder (the rest of the cost over the
   * in- and out-lap: the out-lap's tyre part outside the pit-exit stretch; on a neutralised out-lap its green share);
   * summed over the stops a window holds.
   */
  stop?: { laneMs: number; stationaryMs: number; remainderMs: number };
};

/**
 * A lap's values as `closure` takes them: C1's lap values, and where the model holds them the standing start's values
 * of the car's driver role (`start`, R82) and the track's neutralised-lap values (`neutralised`, R83; `baseMs` the lap's
 * T). Absent: no such term (a start lap without the start term, a neutralised lap by the lap formula); unknown: a lap
 * that needs it has no prediction (C3).
 */
export type ClosureLapValues = LapValues & {
  start?: Known<RaceStartValues>;
  neutralised?: Known<Omit<NeutralisedValues, 'baseMs'>>;
};

/** How many laps of a stint are its start (the plan: "a stint's first 3 laps"). */
const STINT_START_LAPS = 3;

/** The race's laps a start window holds (the plan: "race laps 1–2"). */
const START_LAPS = 2;

const LOSS_CURVE_KEYS: readonly EntryKey[] = [3, 6, 9, 12, 15, 20, 30].map((k) => `tyre-pace.lossCurve.${k}`);

/**
 * The entries a residual in each window kind points at (the fixed table, FIXRUN5 D14): the terms acting on that kind's
 * laps that act on no other kind's (stop: the lane loss, its split, the stop mixture's levels, jitter and odds, R87,
 * the release gap, the out-lap's warm-up and fresh offset; stintStart: warm-up and fresh offset; stint: the wear term,
 * item 23, and the terms of every green lap; neutralised: R83's neutralised pace; start: the standing start, R82).
 */
const ENTRIES: Readonly<Record<WindowKind, readonly EntryKey[]>> = {
  stop: [
    'pit-loss.laneMs.green',
    'pit-loss.laneMs.vsc',
    'pit-loss.laneMs.sc',
    'pit-loss.inLapShare',
    ...LEVEL_MS,
    LEVEL_JITTER_MS,
    ...LEVEL_ODDS,
    ...DRIVER_LEVEL_ODDS,
    'pit-stop.releaseGapMs',
    'tyre-warmup.lap1',
    'tyre-pace.freshOffset',
  ],
  stintStart: ['tyre-warmup.lap1', 'tyre-warmup.lap2', 'tyre-pace.freshOffset'],
  stint: ['tyre-pace.lossScale', ...LOSS_CURVE_KEYS, 'track-evolution.fuelEffect', 'track-evolution.evolution', 'car-pace.offset', 'driver-pace.offset', 'driver-pace.raceMode'],
  neutralised: ['race-hazard.scPaceFactor', 'race-hazard.scDeltaFactor', 'race-hazard.scQueueGapMs', 'race-hazard.vscPaceFactor'],
  start: ['race-start.lap1Ms', 'race-start.gridSlopeMs', 'race-start.lap2Ms', 'race-start.driverMs'],
};

/** A race's first stint's (from lap 1) stintStart window: its set's laps 1–2 are the start's (no warm-up acts on them, R82), so only the fresh offset. */
const FIRST_STINT_START: readonly EntryKey[] = ['tyre-pace.freshOffset'];

const lapKey = (car: number, lap: number): string => `${car}/${lap}`;

/** Whether the projection is a race's: its weekend-phase span's kind (C14). */
const isRace = (projection: DeepReadonly<Projection>): boolean => projection.spans[weekendPhaseSpans.machine]?.[0]?.kind === 'race';

/**
 * Each current lap's frames `[from, to)`: after the frame its car's previous current lap described, up to and including
 * its own (`dryLaps`' reading of a lap's frames); a car's first lap from frame 0.
 */
function lapFrames(current: readonly DeepReadonly<LapRecord>[]): Map<string, { from: number; to: number }> {
  const byCar = new Map<number, DeepReadonly<LapRecord>[]>();
  for (const l of current) byCar.set(l.carId, [...(byCar.get(l.carId) ?? []), l]);
  const out = new Map<string, { from: number; to: number }>();
  for (const laps of byCar.values()) {
    const sorted = [...laps].sort((a, b) => a.frame - b.frame);
    sorted.forEach((l, i) => out.set(lapKey(l.carId, l.lapNumber), { from: i === 0 ? 0 : (sorted[i - 1] as DeepReadonly<LapRecord>).frame + 1, to: l.frame + 1 }));
  }
  return out;
}

/** The first lap of the stint holding `lap` (the stint records; after the car's last one, the running set's, as `warmupWindow`). */
function stintFirstLap(lap: DeepReadonly<LapRecord>, stints: DeepReadonly<Projection>['stints']): number {
  let first = 1;
  for (const s of stints) {
    if (s.carId !== lap.carId) continue;
    if (s.firstLap <= lap.lapNumber && lap.lapNumber <= s.lastLap) return s.firstLap;
    if (s.lastLap < lap.lapNumber && s.lastLap + 1 > first) first = s.lastLap + 1;
  }
  return first;
}

/** The windows of a session's projection (C25, C26: through the projection helpers only). */
export function windowsOf(projection: DeepReadonly<Projection>): Window[] {
  const current = currentLaps(projection.laps as readonly LapRecord[]);
  const frames = lapFrames(current);
  const race = isRace(projection);
  const stopLaps = new Map<string, string>();
  for (const s of projection.pitStops) {
    const id = `stop/${s.carId}/${s.lap}`;
    stopLaps.set(lapKey(s.carId, s.lap), id);
    stopLaps.set(lapKey(s.carId, s.lap + 1), id);
  }
  // each lap's window key, by priority neutralised > start > stop > stintStart > stint (rulings Q1 a, Q2 a)
  const groups = new Map<string, Window & { laps: number[] }>();
  const add = (key: string, kind: WindowKind, l: DeepReadonly<LapRecord>): void => {
    const w = groups.get(key);
    if (w === undefined) groups.set(key, { kind, car: l.carId, laps: [l.lapNumber] });
    else w.laps.push(l.lapNumber);
  };
  for (const l of current) {
    const k = lapKey(l.carId, l.lapNumber);
    if (touchesNeutralisation(l)) {
      const f = frames.get(k) as { from: number; to: number };
      const phase = neutralisationsOverlapping({ history: projection }, f.from, f.to)[0];
      add(phase === undefined ? `neutralised/${k}` : `neutralised/${l.carId}/${phase.kind}/${phase.id}/${phase.startFrame}`, 'neutralised', l);
      continue;
    }
    if (race && l.lapNumber <= START_LAPS) {
      add(`start/${l.carId}`, 'start', l);
      continue;
    }
    const stop = stopLaps.get(k);
    if (stop !== undefined) {
      add(stop, 'stop', l);
      continue;
    }
    if (l.inLap || l.outLap) continue;
    const first = stintFirstLap(l, projection.stints);
    if (l.lapNumber - first < STINT_START_LAPS) add(`stintStart/${l.carId}/${first}`, 'stintStart', l);
    else add(`stint/${k}`, 'stint', l);
  }
  return [...groups.values()].map((w) => ({ ...w, laps: [...w.laps].sort((a, b) => a - b) }));
}

const meanCorner = (c: DeepReadonly<LapRecord>['wearAtStartPct']): number | null =>
  c.fl.known && c.fr.known && c.rl.known && c.rr.known ? (c.fl.value + c.fr.value + c.rl.value + c.rr.value) / 4 : null;

/**
 * Each grid-slot starter's slot (R82, C26): the race's `grid` facts, a car in the pit lane at the frame its fact
 * describes (a `pitLane` car-location span there) a pit-lane starter (`null`).
 */
function gridSlotsOf(projection: DeepReadonly<Projection>): Map<number, number | null> {
  const out = new Map<number, number | null>();
  for (const g of projection.grid) {
    const location = situationAt({ history: projection } as never, g.frame)[carLocationSpans.machine] ?? [];
    out.set(g.carId, location.some((s) => s.carId === g.carId && s.kind === 'pitLane') ? null : g.slot);
  }
  return out;
}

/**
 * Each current lap's queue state at its start (R83): its gap to the car that crossed the line on the same lap number
 * last before it (the car one position ahead; `null`: none, the leader, and on lap 1, which starts at no crossing).
 */
function queueStates(current: readonly DeepReadonly<LapRecord>[]): Map<string, QueueState> {
  const byLap = new Map<number, DeepReadonly<LapRecord>[]>();
  for (const l of current) byLap.set(l.lapNumber, [...(byLap.get(l.lapNumber) ?? []), l]);
  const out = new Map<string, QueueState>();
  for (const laps of byLap.values()) {
    const sorted = [...laps].sort((a, b) => a.completedAt - b.completedAt || a.frame - b.frame);
    sorted.forEach((l, i) => {
      // lap n's start is the car's crossing that completed lap n − 1
      const ahead = i === 0 ? null : (sorted[i - 1] as DeepReadonly<LapRecord>);
      out.set(lapKey(l.carId, l.lapNumber + 1), { gapAheadMs: ahead === null ? null : l.completedAt - ahead.completedAt, inQueue: false });
    });
  }
  return out;
}

/**
 * The frames a session's values are read as of (D6): frame 0 and, per lap number, the frame after the first car (the
 * leader) completed it, ascending. A window reads its values as of the last one at or before its start: only laps
 * before the window (out of sample), at most the laps the cars ahead completed since the leader's crossing fewer than a
 * run at the window's start knows; one chain copy per lap of the session, not per window (run5 revision §5, speed).
 */
function checkpointsOf(current: readonly DeepReadonly<LapRecord>[]): number[] {
  const first = new Map<number, number>();
  for (const l of current) first.set(l.lapNumber, Math.min(first.get(l.lapNumber) ?? Infinity, l.frame + 1));
  return [...new Set([0, ...first.values()])].sort((a, b) => a - b);
}

/** The last of the ascending `xs` at or before `x` (the first when none is). */
function lastAtOrBefore(xs: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((xs[mid] as number) <= x) lo = mid;
    else hi = mid - 1;
  }
  return xs[lo] as number;
}

/** A mixture's mean stationary time Σ p_i · level_i (R87; `stopCostOverLaps`' stationary part). */
const meanLevelMs = (m: DeepReadonly<StopTimeMixture>): number => m.levelMs.reduce((sum, level, i) => sum + (m.probabilities[i] ?? 0) * level, 0);

/** A lap the model predicts: its record, values, state, start on the race clock, the start term's values on a start lap. */
type Predicted = { lap: DeepReadonly<LapRecord>; role: DriverRole; v: ClosureLapValues; s: LapState; startAt: Ms; start?: RaceStartValues };

/**
 * Per window the closure row: what happened minus the model's terms. `values` gives a car's learned lap values for a
 * driver role on a compound as of a frame (ruling Q3 a; D6: its window's start, `undefined` for a lap in no window),
 * `stop` a car's stop cost in a condition for the stopping driver's role as of its window's start; an unknown one
 * leaves the window out (C3).
 */
export function closure(
  slice: DeepReadonly<SessionSlice>,
  values: (car: CarId, role: DriverRole, compound: ActualCompound, asOf: number | undefined) => Known<ClosureLapValues>,
  stop: (car: CarId, condition: StopCondition, role: DriverRole, asOf: number | undefined) => Known<StopCost>,
  windows: readonly Window[],
): ClosureRow[] {
  const projection = slice.projection;
  const current = currentLaps(projection.laps as readonly LapRecord[]);
  const source = membershipSourceOf(slice);
  const progressAt = progressLapsIndexOfCurrent(current);
  const dry = current.length === 0 ? [] : dryLaps(current, projection.weather, source);
  const race = slice.kind === 'race';
  const difficulty = slice.settings.aiDifficulty;
  const crossings = new Map<string, number>(current.map((l) => [lapKey(l.carId, l.lapNumber), l.completedAt]));
  const slots = race ? gridSlotsOf(projection) : new Map<number, number | null>();
  const queues = queueStates(current);

  // each lap's as-of frame (D6): the session's last checkpoint at or before its window's start (its window's first lap's
  // first frame: after the frame its car's previous current lap described; a car's first lap from frame 0)
  const frames = lapFrames(current);
  const checkpoints = checkpointsOf(current);
  const asOfLap = new Map<string, number>();
  for (const w of windows) {
    const from = frames.get(lapKey(w.car, w.laps[0] as number))?.from;
    if (from !== undefined) for (const n of w.laps) asOfLap.set(lapKey(w.car, n), lastAtOrBefore(checkpoints, from));
  }

  // each car's values per role, compound and window start, asked once
  const asked = new Map<string, Known<ClosureLapValues>>();
  const valuesOf = (car: CarId, role: DriverRole, compound: ActualCompound, asOf: number | undefined): Known<ClosureLapValues> => {
    const k = `${car}/${role}/${compound}/${asOf ?? '-'}`;
    let v = asked.get(k);
    if (v === undefined) {
      v = values(car, role, compound, asOf);
      asked.set(k, v);
    }
    return v;
  };

  // every lap the model predicts
  const predicted = new Map<string, Predicted>();
  current.forEach((l, i) => {
    if (dry[i] !== true || !(l.lapTimeMs > 0) || !l.fuelAtStartKg.known || !l.fuelAtEndKg.known) return;
    const ws = meanCorner(l.wearAtStartPct);
    const we = meanCorner(l.wearAtEndPct);
    const role = driverRoleAt(source, l.carId, l.frame);
    if (ws === null || we === null || role === undefined) return;
    if (role === 'ai' && !difficulty.known) return;
    const v = valuesOf(l.carId, role, l.actualCompound, asOfLap.get(lapKey(l.carId, l.lapNumber)));
    if (!v.known) return;
    // a race's laps 1–2: the standing start at the car's grid slot (R82); a car without a grid fact has no prediction
    let start: RaceStartValues | undefined;
    let raceStart: LapState['raceStart'];
    if (race && (l.lapNumber === 1 || l.lapNumber === 2)) {
      if (!slots.has(l.carId)) return;
      raceStart = { lap: l.lapNumber, slot: slots.get(l.carId) as number | null };
      if (v.value.start !== undefined) {
        if (!v.value.start.known) return;
        start = v.value.start.value;
      }
    }
    if (touchesNeutralisation(l) && v.value.neutralised !== undefined && !v.value.neutralised.known) return;
    const startAt = crossings.get(lapKey(l.carId, l.lapNumber - 1)) ?? l.completedAt - l.lapTimeMs;
    const s: LapState = {
      progressLaps: progressAt(startAt),
      fuelKg: (l.fuelAtStartKg.value + l.fuelAtEndKg.value) / 2,
      setAgeLaps: l.tyreAgeAtStart,
      wearPct: (ws + we) / 2,
      difficulty: role === 'ai' && difficulty.known ? difficulty.value : null,
      race,
      ...(raceStart !== undefined && { raceStart }),
    };
    predicted.set(lapKey(l.carId, l.lapNumber), { lap: l, role, v: v.value, s, startAt, ...(start !== undefined && { start }) });
  });

  // the field reference of every predicted lap (R42, R46): the other cars' clean, dry laps outside warm-up windows; each
  // window lap a query entry that enters no reference (`warmup`), so in- and out-laps get their same laps' reference too
  const field: LapResidual[] = [];
  const queries = new Map<string, number>();
  for (const p of predicted.values()) {
    const l = p.lap;
    field.push({ car: l.carId, lap: l.lapNumber, startAt: p.startAt, residualMs: fullResidualMs(l.lapTimeMs, p.v, p.s, p.start), clean: cleanLap(l), ai: p.role === 'ai', warmup: warmupWindow(l, projection.stints) });
  }
  for (const w of windows) {
    for (const n of w.laps) {
      const p = predicted.get(lapKey(w.car, n));
      if (p === undefined || queries.has(lapKey(w.car, n))) continue;
      queries.set(lapKey(w.car, n), field.length);
      field.push({ car: w.car, lap: n, startAt: p.startAt, residualMs: 0, clean: true, ai: p.role === 'ai', warmup: true });
    }
  }
  const refs = fieldReferences(field, FIELD_WINDOW_DEFAULT_MS, { aiOnly: false });
  const refOf = (car: CarId, n: number): number | undefined => {
    const i = queries.get(lapKey(car, n));
    return i === undefined || (refs.n[i] as number) === 0 ? undefined : (refs.refMs[i] as number);
  };

  // the stops C2 holds: routine ones and double stacks' second cars (their wait), each by car and in-lap
  const teams = new Map<ProfileId, number>();
  const teamOf = (car: CarId): number | null => {
    const p = slice.association.car[car];
    if (p === null || p === undefined) return null;
    if (!teams.has(p)) teams.set(p, teams.size);
    return teams.get(p) as number;
  };
  const classes = stopClasses(source, teamOf);
  const modelled = new Map<string, { stop: DeepReadonly<PitStopRecord>; wait: (c: DeepReadonly<StopCost>) => Known<Ms> }>();
  for (const s of classes.routine) modelled.set(lapKey(s.carId, s.lap), { stop: s, wait: () => known(0, 0) });
  for (const d of classes.doubleStacks)
    modelled.set(lapKey(d.second.carId, d.second.lap), { stop: d.second, wait: (c) => doubleStackWaitMs(c, d.secondBoxArrival, d.firstBoxExit) });

  // every stop's in- and out-lap, by car and lap: whether a window holds a lap of a stop C2 does not model
  const stopLaps = new Map<string, DeepReadonly<PitStopRecord>>();
  for (const s of projection.pitStops) {
    stopLaps.set(lapKey(s.carId, s.lap), s);
    stopLaps.set(lapKey(s.carId, s.lap + 1), s);
  }

  /** A lap's green time (the levels in it: fieldLevel · T; an out-lap of a modelled stop without warm-up and fresh offset, C2's). */
  const greenMs = (p: Predicted, outLap: boolean): number => lapFormulaMs(outLap ? { ...p.v, warmupMs: [0, 0], freshOffset: 0 } : p.v, p.s, p.start);
  /** A lap's neutralised share (its SC and VSC shares) where the values hold R83's term; else none (the lap formula). */
  const sharesOf = (p: Predicted): { sc: number; vsc: number } | null => {
    if (p.v.neutralised === undefined || !p.v.neutralised.known || !touchesNeutralisation(p.lap)) return null;
    const ms = neutralisedMsByKind(p.lap);
    return { sc: ms.sc / p.lap.lapTimeMs, vsc: ms.vsc / p.lap.lapTimeMs };
  };

  const rows: ClosureRow[] = [];
  windows: for (const w of windows) {
    const laps = w.laps.map((n) => predicted.get(lapKey(w.car, n)));
    if (laps.some((p) => p === undefined)) continue;
    const own = laps as Predicted[];
    // the stops the window holds a lap of (in-lap order); one C2 does not model leaves the window out (C3)
    const stops: { stop: DeepReadonly<PitStopRecord>; wait: (c: DeepReadonly<StopCost>) => Known<Ms> }[] = [];
    for (const p of own) {
      const k = lapKey(w.car, p.lap.lapNumber);
      const s = stopLaps.get(k);
      if (s === undefined) continue;
      const m = modelled.get(lapKey(s.carId, s.lap));
      if (m === undefined) continue windows;
      if (!stops.some((x) => x.stop === m.stop)) stops.push(m);
    }
    const outLaps = new Set(stops.map((s) => s.stop.lap + 1));
    // each lap's modelled time: green, or on a neutralised lap mixed with R83's neutralised lap by its shares
    const greenShare: number[] = [];
    const modelledMs: number[] = own.map((p) => {
      const green = greenMs(p, outLaps.has(p.lap.lapNumber));
      const shares = sharesOf(p);
      if (shares === null) {
        greenShare.push(1);
        return green;
      }
      greenShare.push(1 - shares.sc - shares.vsc);
      const nv = (p.v.neutralised as { known: true; value: Omit<NeutralisedValues, 'baseMs'> }).value;
      const queue = queues.get(lapKey(w.car, p.lap.lapNumber)) ?? { gapAheadMs: null, inQueue: false };
      return mixedLapMs(green, shares, { ...nv, baseMs: p.v.baseMs * (1 + p.v.fieldLevel) }, queue);
    });
    // C2's cost of each stop, at the stop's own condition (D7), over its laps the window holds
    let detail: ClosureRow['stop'];
    for (const s of stops) {
      const condition = stopCondition(s.stop, current);
      const inAt = own.findIndex((p) => p.lap.lapNumber === s.stop.lap);
      const outAt = own.findIndex((p) => p.lap.lapNumber === s.stop.lap + 1);
      const inLap = inAt < 0 ? undefined : own[inAt];
      const outLap = outAt < 0 ? undefined : own[outAt];
      const first = own[0] as Predicted;
      const cost = stop(w.car, condition, (inLap ?? outLap ?? first).role, asOfLap.get(lapKey(w.car, first.lap.lapNumber)));
      if (!cost.known) continue windows;
      const wait = s.wait(cost.value);
      if (!wait.known) continue windows;
      const lapV = (outLap ?? inLap ?? first).v;
      // the stretch ends at the out-lap's first mini-sector boundary after pit exit (round 2 ruling Q1 b; design §8)
      const over = stopCostOverLaps(cost.value, lapV, inLap?.v ?? lapV, outLap?.v ?? lapV, wait.value, pitExitBoundaryOf(source, s.stop));
      if (!over.known || !cost.value.laneMs.known || !cost.value.stationary.known || !cost.value.inLapShare.known) continue windows;
      const laneMs = cost.value.laneMs.value;
      const share = cost.value.inLapShare.value;
      const stationaryMs = meanLevelMs(cost.value.stationary.value) + wait.value;
      // the out-lap's tyre part outside the stretch: only on its green share (no tyre term acts on a neutralised lap, R83)
      const remainderMs = over.value.outLapMs - (1 - share) * laneMs - stationaryMs;
      const outShare = outAt < 0 ? 1 : (greenShare[outAt] as number);
      if (inAt >= 0) modelledMs[inAt] = (modelledMs[inAt] as number) + over.value.inLapMs;
      if (outAt >= 0) modelledMs[outAt] = (modelledMs[outAt] as number) + over.value.outLapMs - (1 - outShare) * remainderMs;
      // the detail as the row subtracted it: the lane loss and stationary time over the laps it holds, the remainder
      const lane = (inAt >= 0 ? share * laneMs : 0) + (outAt >= 0 ? (1 - share) * laneMs : 0);
      const d = { laneMs: lane, stationaryMs: outAt >= 0 ? stationaryMs : 0, remainderMs: outAt >= 0 ? outShare * remainderMs : 0 };
      detail = detail === undefined ? d : { laneMs: detail.laneMs + d.laneMs, stationaryMs: detail.stationaryMs + d.stationaryMs, remainderMs: detail.remainderMs + d.remainderMs };
    }
    let residualMs = 0;
    let fieldMs = 0;
    let fieldKnown = true;
    own.forEach((p, i) => {
      const r = p.lap.lapTimeMs - (modelledMs[i] as number);
      residualMs += r;
      const ref = refOf(w.car, p.lap.lapNumber);
      if (ref === undefined) fieldKnown = false;
      else fieldMs += r + p.v.baseMs * p.v.fieldLevel - ref;
    });
    const firstStint = race && w.kind === 'stintStart' && stintFirstLap((own[0] as Predicted).lap, projection.stints) === 1;
    rows.push({
      window: w,
      car: w.car,
      residualMs,
      fieldResidualMs: fieldKnown ? known(fieldMs, 0) : unknown('notApplicable'),
      entries: [...(firstStint ? FIRST_STINT_START : ENTRIES[w.kind])],
      ...(detail !== undefined && { stop: detail }),
    });
  }
  return rows;
}

/**
 * One cell of the report: mean residual ± SE (sample standard deviation / √n; infinite below two rows) over its rows,
 * and the same against the field over its rows with a field residual (`unknown` with none).
 */
export type ClosureStat = {
  n: number;
  meanMs: number;
  seMs: number;
  fieldN: number;
  fieldMeanMs: Known<number>;
  fieldSeMs: Known<number>;
  /** The effective n by session (D10; FIXRUN5 test-phase type): the sessions the cell's rows come from. */
  sessions?: number;
  /** The ± by session (D10): the sample standard deviation of the sessions' mean residuals / √sessions; infinite below two. */
  sessionSeMs?: number;
};

/** A cell per window kind and track (the slice's association's track; every setting pooled). */
export type ClosureTrackCell = ClosureStat & { kind: WindowKind; track: ProfileId };

/** A cell per window kind and race-length setting (the slice's `settings.raceLength`), pooled across tracks (R50, R56). */
export type ClosureSettingCell = ClosureStat & { kind: WindowKind; raceLength: RaceLength | 'unknown' };

export type ClosureSummary = {
  byTrack: ClosureTrackCell[];
  bySetting: ClosureSettingCell[];
  /**
   * Every row by session, in the sessions' order (D10, `--json`'s per-row detail; FIXRUN5 test-phase type): the session
   * (`<sessionUid>/<weekendId>`), its track and race-length setting, its rows as `closure` gave them.
   */
  bySession?: { session: string; track: ProfileId | null; raceLength: RaceLength | 'unknown'; rows: ClosureRow[] }[];
};

const meanSe = (xs: readonly number[]): { mean: number; se: number } => {
  const n = xs.length;
  const mean = xs.reduce((a, x) => a + x, 0) / n;
  if (n < 2) return { mean, se: Infinity };
  const ss = xs.reduce((a, x) => a + (x - mean) ** 2, 0);
  return { mean, se: Math.sqrt(ss / (n - 1) / n) };
};

/** A cell's rows, each with its session's name. */
type CellRows = { rows: ClosureRow[]; sessions: string[] };

function statOf({ rows, sessions }: CellRows): ClosureStat {
  const own = meanSe(rows.map((r) => r.residualMs));
  const f: number[] = [];
  for (const r of rows) if (r.fieldResidualMs.known) f.push(r.fieldResidualMs.value);
  const none = unknown('notApplicable');
  const fs = f.length === 0 ? null : meanSe(f);
  // the ± by session (D10): the sessions' mean residuals, each session one sample
  const bySession = new Map<string, number[]>();
  rows.forEach((r, i) => {
    const name = sessions[i] as string;
    bySession.set(name, [...(bySession.get(name) ?? []), r.residualMs]);
  });
  const means = [...bySession.values()].map((xs) => xs.reduce((a, x) => a + x, 0) / xs.length);
  return {
    n: rows.length,
    meanMs: own.mean,
    seMs: own.se,
    fieldN: f.length,
    fieldMeanMs: fs === null ? none : known(fs.mean, 0),
    fieldSeMs: fs === null ? none : known(fs.se, 0),
    sessions: means.length,
    sessionSeMs: meanSe(means).se,
  };
}

/**
 * The report over sessions' rows: per window kind and track, and per window kind and race-length setting pooled across
 * tracks, each cell with its effective n and ± by session; and every session's rows (D10).
 */
export function closureSummary(sessions: readonly { slice: DeepReadonly<SessionSlice>; rows: readonly ClosureRow[] }[]): ClosureSummary {
  const byTrack = new Map<string, { kind: WindowKind; track: ProfileId } & CellRows>();
  const bySetting = new Map<string, { kind: WindowKind; raceLength: RaceLength | 'unknown' } & CellRows>();
  const bySession: NonNullable<ClosureSummary['bySession']> = [];
  for (const { slice, rows } of sessions) {
    const track = slice.association.track;
    const raceLength = slice.settings.raceLength;
    const name = `${slice.ref.sessionUid}/${slice.ref.weekendId}`;
    bySession.push({ session: name, track: track ?? null, raceLength, rows: [...rows] });
    for (const r of rows) {
      const kind = r.window.kind;
      if (track !== null && track !== undefined) {
        const k = `${kind}|${track}`;
        const cell = byTrack.get(k) ?? { kind, track, rows: [], sessions: [] };
        cell.rows.push(r);
        cell.sessions.push(name);
        byTrack.set(k, cell);
      }
      const k = `${kind}|${raceLength}`;
      const cell = bySetting.get(k) ?? { kind, raceLength, rows: [], sessions: [] };
      cell.rows.push(r);
      cell.sessions.push(name);
      bySetting.set(k, cell);
    }
  }
  const order = (kind: WindowKind): number => WINDOW_KINDS.indexOf(kind);
  return {
    byTrack: [...byTrack.values()]
      .sort((a, b) => order(a.kind) - order(b.kind) || a.track.localeCompare(b.track))
      .map(({ kind, track, ...cell }) => ({ kind, track, ...statOf(cell) })),
    bySetting: [...bySetting.values()]
      .sort((a, b) => order(a.kind) - order(b.kind) || a.raceLength.localeCompare(b.raceLength))
      .map(({ kind, raceLength, ...cell }) => ({ kind, raceLength, ...statOf(cell) })),
    bySession,
  };
}

// A stop's lane loss over the stretch against the field (research 26 §7b, §7c.6): the stopping car's elapsed time
// between its last mini-sector boundary at or before pit-lane entry and its first at or after pit-lane exit, minus the
// median of the same two segments' elapsed times of the cars that did not pit in that lap or the next (scaled by the
// car's pace ratio to the field over its last clean green laps), minus stationary. Raw values only (C31: it reads no
// profile value); a stop it cannot measure has no entry, never 0 (C3).
//
// Each stop reads only the crossings around it (race model E2, ruling Q1: a refined calculator measures the live
// session on every pass): the crossings are in log order, sorted by `at`, so a stop's window is found by binary search;
// the current crossings of the union of the stops' windows, of the segments a stretch starts, ends or crosses the line
// at, come from the domain's windowed helper (`currentCrossingPositions`, C25: it alone knows how a crossing is
// superseded). Their times, cars and segments are copied into flat arrays the stops' loops read, and the pace ratios'
// laps are resolved (`currentLaps`) in one call (round 2, Q4: speed only). The results are those of a pass over each
// whole window. `stopStretches` also reports where the stop's box lies against the timing line (ruling Q2), as its
// caller answers it at the stopping car's line crossing (C26).
import { currentCrossingPositions, currentLaps, type CarId, type LapRecord, type MiniSectorCrossing, type Ms, type PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import { isNeutralisedLap } from '../../lap-classes/index.ts';
import { median } from '../stats.ts';

type Crossing = DeepReadonly<MiniSectorCrossing>;
type Lap = DeepReadonly<LapRecord>;
type Stop = DeepReadonly<PitStopRecord>;

/** The lane loss of one stop and the part of it before the timing line, both without the stationary time. */
export type StretchLoss = { laneMs: Ms; inLapMs: Ms | undefined };

/**
 * A stop's stretch loss and where its box lies against the timing line: `boxBeforeLine` the caller's answer
 * (`BoxBeforeLine`) at the stopping car's line crossing in the stretch; undefined without an answer or without a line
 * crossing in the stretch.
 */
export type StopStretch = StretchLoss & { boxBeforeLine: boolean | undefined };

/**
 * Where a stop's box lies against the timing line, as F7's caller answers it through the projection's readers (C26): true
 * when the box lies before the stopping car's line crossing `line` (the box span covers no frame from the crossing's on),
 * false when not, undefined without a box span. F7 hands it its line crossing and reads no frame itself.
 */
export type BoxBeforeLine = (stop: Stop, line: Crossing) => boolean | undefined;

/** Options: the window of crossings looked at around a stop, the field's minimum size, the pace laps of the ratio, the neutralised time a clean lap may hold. */
export type StretchOptions = { windowMs: number; minField: number; paceLaps: number; maxNeutralisedMs: number };

export const STRETCH_DEFAULTS: StretchOptions = { windowMs: 200_000, minField: 3, paceLaps: 3, maxNeutralisedMs: 2000 };

/** A field car's elapsed time over the stretch is no comparison when it exceeds the car's own by more than this. */
const FIELD_SLACK_MS = 60_000;
/** The fewest other clean laps of one lap number that give a pace ratio. */
const PACE_FIELD = 5;

/** The index of the first element of `list` (sorted by `at`) with `at >= t`. */
function lowerBound(list: readonly Crossing[], t: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as Crossing).at < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The index of the first element of `list` (sorted by `at`) with `at > t`. */
function upperBound(list: readonly Crossing[], t: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as Crossing).at <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The index of the first element of `positions` (ascending) that is `>= p`. */
function lowerIndex(positions: readonly number[], p: number): number {
  let lo = 0;
  let hi = positions.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((positions[mid] as number) < p) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A valid green lap of the race, neither in-lap nor out-lap, neutralised for less than `maxNeutralisedMs` (`lap-classes`' judgement, C43). */
const clean = (l: Lap | undefined, maxNeutralisedMs: number): l is Lap =>
  l !== undefined && l.valid.lap && !l.inLap && !l.outLap && l.lapTimeMs > 0 && !isNeutralisedLap(l, { maxNeutralisedMs });

/** One lap number's current laps (C25), or none. */
type LapsAt = (lapNumber: number) => readonly Lap[] | undefined;

/** A stop's key in the set of laps a car pits in: car id and lap number as one number. */
const LAP_KEY = 100_000;

/** `laps` grouped by lap number, in their order. */
const byNumber = (laps: readonly Lap[]): Map<number, Lap[]> => {
  const out = new Map<number, Lap[]>();
  for (const l of laps) {
    const list = out.get(l.lapNumber);
    if (list === undefined) out.set(l.lapNumber, [l]);
    else list.push(l);
  }
  return out;
};

/**
 * `laps` by lap number, each number's current records (`currentLaps`: per car and lap, so per number alone; none for a
 * number without laps). The numbers below `below` (the only ones the pace ratios ask for) are resolved together in one
 * `currentLaps` call the first time one is asked for, each number's records in car order as its own call gives them; any
 * other number on its own, the first time it is asked for.
 */
function lapsByNumber(laps: readonly Lap[], below: number): LapsAt {
  let early: Map<number, Lap[]> | undefined;
  let raw: Map<number, Lap[]> | undefined;
  const later = new Map<number, readonly Lap[]>();
  return (n) => {
    if (n < below) {
      early ??= byNumber(currentLaps(laps.filter((l) => l.lapNumber < below) as LapRecord[]));
      return early.get(n);
    }
    const done = later.get(n);
    if (done !== undefined) return done;
    raw ??= byNumber(laps);
    const list = raw.get(n);
    if (list === undefined) return undefined;
    const now = currentLaps(list as LapRecord[]);
    later.set(n, now);
    return now;
  };
}

/** The lap of `car` among one lap number's laps (the last one listed, as a map keyed by car and lap keeps it). */
const lapOf = (laps: readonly Lap[] | undefined, car: CarId): Lap | undefined => {
  if (laps === undefined) return undefined;
  for (let i = laps.length - 1; i >= 0; i--) if ((laps[i] as Lap).carId === car) return laps[i];
  return undefined;
};

/** The car's pace against the field: the median ratio over its last `paceLaps` clean laps before the in-lap, else 1. */
function paceRatio(stop: Stop, lapsAt: LapsAt, opts: StretchOptions): number {
  const ratios: number[] = [];
  for (let n = stop.lap - 1; n > 1 && ratios.length < opts.paceLaps; n--) {
    const l = lapOf(lapsAt(n), stop.carId);
    if (!clean(l, opts.maxNeutralisedMs)) continue;
    const others = (lapsAt(n) ?? []).filter((o) => o.carId !== stop.carId && clean(o, opts.maxNeutralisedMs)).map((o) => o.lapTimeMs);
    const m = median(others);
    if (others.length >= PACE_FIELD && m !== undefined) ratios.push(l.lapTimeMs / m);
  }
  return median(ratios) ?? 1;
}

/**
 * The crossings the stops read: `picked` the positions (ascending) of the current crossings (C25) of `[lo, hi)` of the
 * chosen segments (`chosen`; null: every segment), with each one's time, car id and segment by its index in `picked`
 * (copied once, so the stops' loops read flat arrays); `cars` one more than the highest car id among them; `isCurrent`
 * by position − `lo`, 1 where the position is picked.
 */
type Reading = {
  crossings: readonly Crossing[];
  lo: number;
  picked: readonly number[];
  at: readonly number[];
  car: readonly number[];
  segment: readonly number[];
  cars: number;
  isCurrent: Uint8Array;
  chosen: ReadonlySet<number> | null;
};

/** The reading of the current crossings of `[lo, hi)`, of the segments `chosen` (null: every segment). */
function readingOf(crossings: readonly Crossing[], lo: number, hi: number, chosen: ReadonlySet<number> | null): Reading {
  const picked = currentCrossingPositions(crossings as readonly MiniSectorCrossing[], lo, hi, chosen ?? undefined);
  const at: number[] = [];
  const car: number[] = [];
  const segment: number[] = [];
  const isCurrent = new Uint8Array(Math.max(0, hi - lo));
  let cars = 0;
  for (const i of picked) {
    const c = crossings[i] as Crossing;
    at.push(c.at);
    car.push(c.carId);
    segment.push(c.segment);
    isCurrent[i - lo] = 1;
    if (c.carId >= cars) cars = c.carId + 1;
  }
  return { crossings, lo, picked, at, car, segment, cars, isCurrent, chosen };
}

/**
 * One stop's stretch from the crossings in its window `[lo, hi)`: its own boundaries from the window, the field's from
 * `reading.picked`; undefined when it cannot be measured, 'notPicked' when the stretch starts or ends at a segment not
 * in `segments` (null: every position of the window is picked).
 */
function stretchOf(
  stop: Stop,
  lo: number,
  hi: number,
  reading: Reading,
  segments: ReadonlySet<number> | null,
  pitLaps: ReadonlySet<number>,
  lapsAt: LapsAt,
  boxBeforeLine: BoxBeforeLine | undefined,
  opts: StretchOptions,
): StopStretch | undefined | 'notPicked' {
  const { crossings, chosen, isCurrent } = reading;
  // the stopping car's own boundaries (its current crossings in the window): the last at or before entry, the first at
  // or after exit, the last at the line between them. A crossing of a segment not chosen is taken as it is: a stretch
  // starting or ending at one is 'notPicked', read again over every segment.
  const isOwn = (i: number): boolean => {
    const c = crossings[i] as Crossing;
    return c.carId === stop.carId && ((chosen !== null && !chosen.has(c.segment)) || isCurrent[i - reading.lo] === 1);
  };
  let fromAt = -1;
  for (let i = Math.min(hi, upperBound(crossings, stop.pitLaneEntry)) - 1; i >= lo; i--) {
    if (isOwn(i)) {
      fromAt = i;
      break;
    }
  }
  let toAt = -1;
  for (let i = Math.max(lo, lowerBound(crossings, stop.pitLaneExit)); i < hi; i++) {
    if (isOwn(i)) {
      toAt = i;
      break;
    }
  }
  if (fromAt < 0 || toAt < 0) return undefined;
  const from = crossings[fromAt] as Crossing;
  const to = crossings[toAt] as Crossing;
  // the picked crossings' fields, by their index `k` in `picked` (flat arrays: no crossing object is read again)
  const { picked, at, car: carOf, segment: segmentOf } = reading;
  let line: Crossing | undefined;
  // the line's crossings are among the picked ones (segment 0 always is)
  for (let k = lowerIndex(picked, Math.min(fromAt, toAt)); k < picked.length; k++) {
    const i = picked[k] as number;
    if (i >= hi || (at[k] as number) > to.at) break;
    if (segmentOf[k] === 0 && (at[k] as number) > from.at && carOf[k] === stop.carId) line = crossings[i];
  }
  if (segments !== null && (!segments.has(from.segment) || !segments.has(to.segment))) return 'notPicked';
  const carElapsed = to.at - from.at;
  // per field car (arrays by car id, every picked car below `reading.cars`): its crossing of the stretch's first segment
  // nearest the car's (the first of equals), then after it the first of the stretch's last segment and the first at the
  // line before or at that one; NaN for none
  const counted = new Int8Array(reading.cars);
  const starts = new Float64Array(reading.cars).fill(Number.NaN);
  const cars: number[] = [];
  const first = lowerIndex(picked, lo);
  for (let k = first; k < picked.length; k++) {
    const i = picked[k] as number;
    if (i >= hi) break;
    const car = carOf[k] as number;
    if (segmentOf[k] !== from.segment || car === stop.carId) continue;
    if (counted[car] === 0) counted[car] = !pitLaps.has(car * LAP_KEY + stop.lap) && !pitLaps.has(car * LAP_KEY + stop.lap + 1) ? 1 : 2;
    if (counted[car] !== 1) continue;
    const start = starts[car] as number;
    const t = at[k] as number;
    if (Number.isNaN(start)) cars.push(car);
    if (Number.isNaN(start) || Math.abs(t - from.at) < Math.abs(start - from.at)) starts[car] = t;
  }
  const ends = new Float64Array(reading.cars).fill(Number.NaN);
  const atLines = new Float64Array(reading.cars).fill(Number.NaN);
  for (let k = first; k < picked.length; k++) {
    const i = picked[k] as number;
    if (i >= hi) break;
    const segment = segmentOf[k] as number;
    if (segment !== 0 && segment !== to.segment) continue;
    const car = carOf[k] as number;
    const start = starts[car] as number;
    const t = at[k] as number;
    if (Number.isNaN(start) || t <= start || !Number.isNaN(ends[car] as number)) continue;
    if (segment === 0 && Number.isNaN(atLines[car] as number)) atLines[car] = t;
    if (segment === to.segment) ends[car] = t;
  }
  const field: number[] = [];
  const fieldToLine: number[] = [];
  for (const car of cars) {
    const start = starts[car] as number;
    const end = ends[car] as number;
    if (Number.isNaN(end)) continue;
    const elapsed = end - start;
    if (elapsed <= 0 || elapsed > carElapsed + FIELD_SLACK_MS) continue;
    field.push(elapsed);
    const atLine = atLines[car] as number;
    if (line !== undefined && !Number.isNaN(atLine) && atLine <= end) fieldToLine.push(atLine - start);
  }
  const fieldMedian = median(field);
  if (field.length < opts.minField || fieldMedian === undefined) return undefined;
  const ratio = paceRatio(stop, lapsAt, opts);
  const laneMs = Math.round(carElapsed - ratio * fieldMedian - stop.stationaryTimeMs);
  const lineMedian = median(fieldToLine);
  const inLapMs = line !== undefined && lineMedian !== undefined && fieldToLine.length >= opts.minField ? Math.round(line.at - from.at - ratio * lineMedian) : undefined;
  return { laneMs, inLapMs, boxBeforeLine: line === undefined || boxBeforeLine === undefined ? undefined : boxBeforeLine(stop, line) };
}

/** The car's nearest crossing at or before position `i` (`step` −1) or at or after it (`step` +1), within `[lo, hi)`, superseded or not. */
function nearestOwn(crossings: readonly Crossing[], car: CarId, i: number, step: 1 | -1, lo: number, hi: number): Crossing | undefined {
  for (let k = i; k >= lo && k < hi; k += step) {
    const c = crossings[k] as Crossing;
    if (c.carId === car) return c;
  }
  return undefined;
}

/**
 * The stretch of every counted stop (no penalty), keyed `carId/lap`, with where its box lies against the line
 * (`boxBeforeLine`'s answer at the stopping car's line crossing); a stop without a boundary on either side or with fewer
 * than `minField` cars to compare with has none. `crossings` in log order (sorted by `at`), only the current ones read
 * (C25); `laps` the laps, each lap's current record taken (`currentLaps`, C25).
 */
export function stopStretches(
  pitStops: readonly Stop[],
  crossings: readonly DeepReadonly<MiniSectorCrossing>[],
  laps: readonly Lap[],
  boxBeforeLine?: BoxBeforeLine,
  opts: StretchOptions = STRETCH_DEFAULTS,
): Map<string, StopStretch> {
  const out = new Map<string, StopStretch>();
  const stops = pitStops.filter((s) => !s.penaltyServed);
  if (stops.length === 0 || crossings.length === 0) return out;
  // the laps a car pits in: a stop's in-lap and the next
  const pitLaps = new Set<number>();
  for (const s of pitStops) {
    pitLaps.add(s.carId * LAP_KEY + s.lap);
    pitLaps.add(s.carId * LAP_KEY + s.lap + 1);
  }
  // the pace ratios ask only for the laps before each stop's in-lap
  const lapsAt = lapsByNumber(
    laps,
    stops.reduce((m, s) => Math.max(m, s.lap), 0),
  );
  const windows = stops.map((stop) => ({ stop, lo: lowerBound(crossings, stop.pitLaneEntry - opts.windowMs), hi: lowerBound(crossings, stop.pitLaneExit + opts.windowMs) }));
  // the segments the stretches start and end at, from each car's nearest crossings around its pit lane (the exact ones,
  // superseded crossings out, are checked below), and the line
  const segments = new Set<number>([0]);
  for (const { stop, lo, hi } of windows) {
    const from = nearestOwn(crossings, stop.carId, upperBound(crossings, stop.pitLaneEntry) - 1, -1, lo, hi);
    const to = nearestOwn(crossings, stop.carId, lowerBound(crossings, stop.pitLaneExit), 1, lo, hi);
    if (from !== undefined) segments.add(from.segment);
    if (to !== undefined) segments.add(to.segment);
  }
  // the windows' union: its current crossings of those segments, through the domain's helper (C25)
  let lo = crossings.length;
  let hi = 0;
  for (const w of windows) {
    lo = Math.min(lo, w.lo);
    hi = Math.max(hi, w.hi);
  }
  const reading = readingOf(crossings, lo, hi, segments);
  for (const w of windows) {
    let s = stretchOf(w.stop, w.lo, w.hi, reading, segments, pitLaps, lapsAt, boxBeforeLine, opts);
    if (s === 'notPicked') {
      // a superseded crossing moved the stretch's ends: this stop reads the current crossings of its whole window
      s = stretchOf(w.stop, w.lo, w.hi, readingOf(crossings, w.lo, w.hi, null), null, pitLaps, lapsAt, boxBeforeLine, opts);
    }
    if (s !== undefined && s !== 'notPicked') out.set(`${w.stop.carId}/${w.stop.lap}`, s);
  }
  return out;
}

/**
 * The stretch loss of every counted stop (no penalty), keyed `carId/lap`; a stop without a boundary on either side or
 * with fewer than `minField` cars to compare with has none. `crossings` in log order (sorted by `at`); the helper keeps
 * only the current ones (C25); `laps` the current laps.
 */
export function stretchLosses(
  pitStops: readonly Stop[],
  crossings: readonly DeepReadonly<MiniSectorCrossing>[],
  laps: readonly Lap[],
  opts: StretchOptions = STRETCH_DEFAULTS,
): Map<string, StretchLoss> {
  const out = new Map<string, StretchLoss>();
  for (const [key, s] of stopStretches(pitStops, crossings, laps, undefined, opts)) out.set(key, { laneMs: s.laneMs, inLapMs: s.inLapMs });
  return out;
}

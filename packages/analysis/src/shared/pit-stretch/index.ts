// A stop's lane loss over the stretch against the field (research 26 §7b, §7c.6): the stopping car's elapsed time
// between its last mini-sector boundary at or before pit-lane entry and its first at or after pit-lane exit, minus the
// median of the same two segments' elapsed times of the cars that did not pit in that lap or the next (scaled by the
// car's pace ratio to the field over its last clean green laps), minus stationary. Raw values only (C31: it reads no
// profile value); a stop it cannot measure has no entry, never 0 (C3).
import { currentCrossings, type CarId, type LapRecord, type MiniSectorCrossing, type Ms, type PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import { isNeutralisedLap } from '../../lap-classes/index.ts';
import { median } from '../stats.ts';

type Crossing = DeepReadonly<MiniSectorCrossing>;
type Lap = DeepReadonly<LapRecord>;

/** The lane loss of one stop and the part of it before the timing line, both without the stationary time. */
export type StretchLoss = { laneMs: Ms; inLapMs: Ms | undefined };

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

/** A valid green lap of the race, neither in-lap nor out-lap, neutralised for less than `maxNeutralisedMs` (`lap-classes`' judgement, C43). */
const clean = (l: Lap | undefined, maxNeutralisedMs: number): l is Lap =>
  l !== undefined && l.valid.lap && !l.inLap && !l.outLap && l.lapTimeMs > 0 && !isNeutralisedLap(l, { maxNeutralisedMs });

/** The stopping car's own boundaries around the stop: the last at or before entry, the first at or after exit, the timing line between. */
function ownBoundaries(own: readonly Crossing[], stop: DeepReadonly<PitStopRecord>): { from: Crossing; to: Crossing; line: Crossing | undefined } | undefined {
  let from: Crossing | undefined;
  let to: Crossing | undefined;
  for (const c of own) {
    if (c.at <= stop.pitLaneEntry) from = c;
    if (to === undefined && c.at >= stop.pitLaneExit) to = c;
  }
  if (from === undefined || to === undefined) return undefined;
  let line: Crossing | undefined;
  for (const c of own) if (c.segment === 0 && c.at > from.at && c.at <= to.at) line = c;
  return { from, to, line };
}

/** The car's pace against the field: the median ratio over its last `paceLaps` clean laps before the in-lap, else 1. */
function paceRatio(stop: DeepReadonly<PitStopRecord>, lapByKey: ReadonlyMap<string, Lap>, lapsByNumber: ReadonlyMap<number, Lap[]>, opts: StretchOptions): number {
  const ratios: number[] = [];
  for (let n = stop.lap - 1; n > 1 && ratios.length < opts.paceLaps; n--) {
    const l = lapByKey.get(`${stop.carId}/${n}`);
    if (!clean(l, opts.maxNeutralisedMs)) continue;
    const others = (lapsByNumber.get(n) ?? []).filter((o) => o.carId !== stop.carId && clean(o, opts.maxNeutralisedMs)).map((o) => o.lapTimeMs);
    const m = median(others);
    if (others.length >= PACE_FIELD && m !== undefined) ratios.push(l.lapTimeMs / m);
  }
  return median(ratios) ?? 1;
}

/**
 * The stretch loss of every counted stop (no penalty), keyed `carId/lap`; a stop without a boundary on either side or
 * with fewer than `minField` cars to compare with has none. `crossings` in log order (sorted by `at`); the helper keeps
 * only the current ones (C25); `laps` the current laps.
 */
export function stretchLosses(
  pitStops: readonly DeepReadonly<PitStopRecord>[],
  crossings: readonly DeepReadonly<MiniSectorCrossing>[],
  laps: readonly Lap[],
  opts: StretchOptions = STRETCH_DEFAULTS,
): Map<string, StretchLoss> {
  const out = new Map<string, StretchLoss>();
  if (pitStops.length === 0 || crossings.length === 0) return out;
  const current: readonly Crossing[] = currentCrossings(crossings as readonly MiniSectorCrossing[]);
  const pitLaps = new Set<string>();
  for (const s of pitStops) {
    pitLaps.add(`${s.carId}/${s.lap}`);
    pitLaps.add(`${s.carId}/${s.lap + 1}`);
  }
  const lapByKey = new Map<string, Lap>();
  const lapsByNumber = new Map<number, Lap[]>();
  for (const l of laps) {
    lapByKey.set(`${l.carId}/${l.lapNumber}`, l);
    const list = lapsByNumber.get(l.lapNumber);
    if (list === undefined) lapsByNumber.set(l.lapNumber, [l]);
    else list.push(l);
  }
  for (const stop of pitStops) {
    if (stop.penaltyServed) continue;
    const lo = lowerBound(current, stop.pitLaneEntry - opts.windowMs);
    const hi = lowerBound(current, stop.pitLaneExit + opts.windowMs);
    // per car, its crossings in the window, in time order
    const byCar = new Map<CarId, Crossing[]>();
    for (let i = lo; i < hi; i++) {
      const c = current[i] as Crossing;
      const list = byCar.get(c.carId);
      if (list === undefined) byCar.set(c.carId, [c]);
      else list.push(c);
    }
    const own = byCar.get(stop.carId);
    if (own === undefined) continue;
    const bounds = ownBoundaries(own, stop);
    if (bounds === undefined) continue;
    const { from, to, line } = bounds;
    const carElapsed = to.at - from.at;
    const field: number[] = [];
    const fieldToLine: number[] = [];
    for (const [car, list] of byCar) {
      if (car === stop.carId || pitLaps.has(`${car}/${stop.lap}`) || pitLaps.has(`${car}/${stop.lap + 1}`)) continue;
      let start: Crossing | undefined;
      for (const c of list) if (c.segment === from.segment && (start === undefined || Math.abs(c.at - from.at) < Math.abs(start.at - from.at))) start = c;
      if (start === undefined) continue;
      let end: Crossing | undefined;
      let atLine: Crossing | undefined;
      for (const c of list) {
        if (c.at <= start.at) continue;
        if (atLine === undefined && c.segment === 0) atLine = c;
        if (c.segment === to.segment) {
          end = c;
          break;
        }
      }
      if (end === undefined) continue;
      const elapsed = end.at - start.at;
      if (elapsed <= 0 || elapsed > carElapsed + FIELD_SLACK_MS) continue;
      field.push(elapsed);
      if (line !== undefined && atLine !== undefined && atLine.at <= end.at) fieldToLine.push(atLine.at - start.at);
    }
    const fieldMedian = median(field);
    if (field.length < opts.minField || fieldMedian === undefined) continue;
    const ratio = paceRatio(stop, lapByKey, lapsByNumber, opts);
    const laneMs = Math.round(carElapsed - ratio * fieldMedian - stop.stationaryTimeMs);
    const lineMedian = median(fieldToLine);
    const inLapMs = line !== undefined && lineMedian !== undefined && fieldToLine.length >= opts.minField ? Math.round(line.at - from.at - ratio * lineMedian) : undefined;
    out.set(`${stop.carId}/${stop.lap}`, { laneMs, inLapMs });
  }
  return out;
}

// A stop's pit-exit boundary (race model Plan 2 Task X1, round 2 rulings Q1 b; design §8; C3, C25, C26, C43): the
// out-lap's first mini-sector boundary after pit exit, as the share of the lap's time before it (C2's out-lap remainder
// `(1 − f) · T · freshOffset` scales lap time). The boundary: of the out-lap's current crossings (C25) in time order, the
// first after one the car's pit-lane or garage span covers (`pitAwayCoverage`, the projection's coverage, C26). Its
// share: the median, over the session's current clean laps with a current crossing of that segment, of (crossing − the
// lap's start) ÷ (completion − the lap's start), tyre-warmup's rule (E10 Q1 a), whose one owner this module is (C43).
// Unknown when no crossing of the out-lap lies in the lane, none after it, or no clean lap measures the share (C3:
// never a stand-in).
import { currentCrossingPositions, currentCrossingTimes, currentLaps, known, unknown, type CarId, type Known, type LapRecord, type MiniSectorCrossing, type PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly, MembershipSource } from '@pitwall/engine/readers';
import { pitAwayCoverage } from '../neutralised.ts';
import { cleanLap } from '../slices/conditions.ts';
import { median } from '../stats.ts';

type Crossing = DeepReadonly<MiniSectorCrossing>;
type Lap = DeepReadonly<LapRecord>;

/**
 * The segment of the out-lap's (`stop.lap + 1`) first crossing after pit exit: of its current crossings in time order, the
 * first after one the car's pit-lane or garage span covers; undefined when none lies in the lane, or none after it.
 */
export function pitExitSegmentOf(source: MembershipSource, stop: DeepReadonly<Pick<PitStopRecord, 'carId' | 'lap'>>): number | undefined {
  const crossings = source.history.crossings as readonly MiniSectorCrossing[];
  const outLap = stop.lap + 1;
  const lane = pitAwayCoverage(source, stop.carId);
  const own: Crossing[] = [];
  for (const p of currentCrossingPositions(crossings, 0, crossings.length)) {
    const c = crossings[p] as Crossing;
    if (c.carId === stop.carId && c.lap === outLap) own.push(c);
  }
  own.sort((a, b) => a.at - b.at || a.frame - b.frame);
  let inLane = false;
  for (const c of own) {
    if (lane(c.frame, c.frame + 1)) inLane = true;
    else if (inLane) return c.segment;
  }
  return undefined;
}

/**
 * Each current lap's start (by index of `current`): its car's previous current lap's completion, else its completion
 * less its time.
 */
function lapStarts(current: readonly Lap[]): Float64Array {
  const out = new Float64Array(current.length);
  const ends = new Map<string, number>();
  for (const l of current) ends.set(`${l.carId}/${l.lapNumber}`, l.completedAt);
  current.forEach((l, k) => {
    out[k] = ends.get(`${l.carId}/${l.lapNumber - 1}`) ?? l.completedAt - l.lapTimeMs;
  });
  return out;
}

/**
 * Per boundary segment `k`, the share of the lap's time before it: the median over the session's current clean laps (C25)
 * with a current crossing of `k` of (crossing k − the lap's start) ÷ (completion − the lap's start); a segment no such
 * lap measures has none.
 */
export function lapSharesBefore(crossings: readonly Crossing[], laps: readonly Lap[], segments: ReadonlySet<number>): Map<number, number> {
  const out = new Map<number, number>();
  if (segments.size === 0) return out;
  const current = currentLaps(laps as readonly LapRecord[]);
  const starts = lapStarts(current);
  const clean: { l: Lap; start: number }[] = [];
  let cars = 0;
  let lapCount = 0;
  current.forEach((l, k) => {
    if (!cleanLap(l) || !(l.lapTimeMs > 0)) return;
    clean.push({ l, start: starts[k] as number });
    cars = Math.max(cars, l.carId + 1);
    lapCount = Math.max(lapCount, l.lapNumber);
  });
  if (clean.length === 0) return out;
  const ks = [...segments];
  const times = currentCrossingTimes(crossings as readonly MiniSectorCrossing[], cars, lapCount, ks);
  ks.forEach((k, j) => {
    const ratios: number[] = [];
    for (const { l, start } of clean) {
      const ak = times[(l.carId * (lapCount + 1) + l.lapNumber) * ks.length + j] as number;
      if (Number.isNaN(ak) || !(l.completedAt > start) || !(ak >= start)) continue;
      ratios.push((ak - start) / (l.completedAt - start));
    }
    const m = median(ratios);
    if (m !== undefined && m > 0 && m < 1) out.set(k, m);
  });
  return out;
}

/** An out-lap that leaves the pit lane (R94): its car and its lap number (a race stop's out-lap, a garage out-lap alike). */
export type PitExit = { carId: CarId; lap: number };

/**
 * Simulator switch Task J, test phase (type-only stub; the implement phase defines it): the out-lap's first mini-sector
 * boundary after the car leaves the pit lane, as the share of the lap's time before it, for any out-lap leaving the pit
 * lane (R94: a race stop's out-lap and a practice or qualifying garage out-lap alike), the one owner `pitExitBoundaryOf`
 * calls (C43); unknown when no crossing locates it or no clean lap measures its share (C3).
 */
export declare function exitBoundaryOf(source: MembershipSource, exit: DeepReadonly<PitExit>): Known<number>;

/**
 * Simulator switch Task J, test phase (type-only stub; the implement phase defines it): every out-lap of the session
 * that leaves the pit lane, as the car-location spans show where a car left it (R94), in the order of the exits.
 */
export declare function pitExitsOf(source: MembershipSource): PitExit[];

/**
 * The out-lap's (`stop.lap + 1`) first mini-sector boundary after pit exit, as the share of the lap's time before it;
 * unknown when no crossing locates it or no clean lap measures its share (C3).
 */
export function pitExitBoundaryOf(source: MembershipSource, stop: DeepReadonly<Pick<PitStopRecord, 'carId' | 'lap'>>): Known<number> {
  const segment = pitExitSegmentOf(source, stop);
  if (segment === undefined) return unknown('notApplicable');
  const share = lapSharesBefore(source.history.crossings, source.history.laps, new Set([segment])).get(segment);
  return share === undefined ? unknown('insufficientData') : known(share, 0);
}

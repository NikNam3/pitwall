// A stop's pit-exit boundary (race model Plan 2 Task X1, round 2 rulings Q1 b; design §8; C3, C25, C26, C43): the
// out-lap's first mini-sector boundary after pit exit, as the share of the lap's time before it (C2's out-lap remainder
// `(1 − f) · T · freshOffset` scales lap time). The boundary: of the out-lap's current crossings (C25) in time order, the
// first after one the car's pit-lane or garage span covers (`pitAwayCoverage`, the projection's coverage, C26). Its
// share: the median, over the session's current clean laps with a current crossing of that segment, of (crossing − the
// lap's start) ÷ (completion − the lap's start), tyre-warmup's rule (E10 Q1 a), whose one owner this module is (C43).
// Unknown when no crossing of the out-lap lies in the lane, none after it, or no clean lap measures the share (C3:
// never a stand-in).
import { carLocationSpans, currentCrossingPositions, currentCrossingTimes, currentLaps, known, unknown, type CarId, type Known, type LapRecord, type MiniSectorCrossing, type PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly, MembershipSource } from '@pitwall/engine/readers';
import { pitAwayCoverage } from '../neutralised.ts';
import { cleanLap } from '../slices/conditions.ts';
import { median } from '../stats.ts';

type Crossing = DeepReadonly<MiniSectorCrossing>;
type Lap = DeepReadonly<LapRecord>;

/** An out-lap that leaves the pit lane (R94): its car and its lap number (a race stop's out-lap, a garage out-lap alike). */
export type PitExit = { carId: CarId; lap: number };

/**
 * Per exit, the segment of its out-lap's first crossing after the car leaves the pit lane (R94: any out-lap, a race
 * stop's or a garage out-lap's): of the out-lap's current crossings in time order, the first after one the car's pit-lane
 * or garage span covers; undefined when none lies in the lane, or none after it. One pass over the crossings for all of
 * them: its callers ask for every exit of the session so far at each update.
 */
export function exitSegmentsOf(source: MembershipSource, exits: readonly DeepReadonly<PitExit>[]): (number | undefined)[] {
  if (exits.length === 0) return [];
  // the crossings of the out-laps asked for, by car and lap
  const ownOf = new Map<CarId, Map<number, Crossing[]>>();
  for (const e of exits) {
    let byLap = ownOf.get(e.carId);
    if (byLap === undefined) ownOf.set(e.carId, (byLap = new Map()));
    if (!byLap.has(e.lap)) byLap.set(e.lap, []);
  }
  const crossings = source.history.crossings as readonly MiniSectorCrossing[];
  for (const p of currentCrossingPositions(crossings, 0, crossings.length)) {
    const c = crossings[p] as Crossing;
    ownOf.get(c.carId)?.get(c.lap)?.push(c);
  }
  const lanes = new Map<CarId, ReturnType<typeof pitAwayCoverage>>();
  return exits.map((e) => {
    let lane = lanes.get(e.carId);
    if (lane === undefined) lanes.set(e.carId, (lane = pitAwayCoverage(source, e.carId)));
    const own = [...(ownOf.get(e.carId)?.get(e.lap) ?? [])].sort((a, b) => a.at - b.at || a.frame - b.frame);
    let inLane = false;
    for (const c of own) {
      if (lane(c.frame, c.frame + 1)) inLane = true;
      else if (inLane) return c.segment;
    }
    return undefined;
  });
}

/**
 * Every out-lap of the session that leaves the pit lane (R94), in the order of the exits: where a car's closed pit-lane
 * or garage span (`pitAwayCoverage`, the one rule of those kinds) ends at a frame no such span of the car covers, so the
 * car left for the track there (C26: a span covers frames up to, not including, its end); its out-lap the lap of the
 * car's first current crossing (C25) at or after that frame. An exit no later crossing of the car names has no lap yet,
 * and none here.
 */
export function pitExitsOf(source: MembershipSource): PitExit[] {
  const spans = source.history.spans[carLocationSpans.machine] ?? [];
  const ends = new Map<CarId, number[]>();
  const lanes = new Map<CarId, ReturnType<typeof pitAwayCoverage>>();
  for (const s of spans) {
    // a zero-length span covers no frame (C26): the coverage check below drops it
    if (s.carId === undefined || s.carId === null) continue;
    const car = s.carId as CarId;
    let lane = lanes.get(car);
    if (lane === undefined) lanes.set(car, (lane = pitAwayCoverage(source, car)));
    if (!lane(s.startFrame, s.startFrame + 1) || lane(s.endFrame, s.endFrame + 1)) continue;
    ends.set(car, [...(ends.get(car) ?? []), s.endFrame]);
  }
  if (ends.size === 0) return [];
  // each car's current crossings in time order
  const crossings = source.history.crossings as readonly MiniSectorCrossing[];
  const byCar = new Map<CarId, Crossing[]>();
  for (const p of currentCrossingPositions(crossings, 0, crossings.length)) {
    const c = crossings[p] as Crossing;
    if (!ends.has(c.carId)) continue;
    const own = byCar.get(c.carId);
    if (own === undefined) byCar.set(c.carId, [c]);
    else own.push(c);
  }
  const out: { exit: PitExit; frame: number }[] = [];
  for (const [car, frames] of ends) {
    const own = (byCar.get(car) ?? []).sort((a, b) => a.frame - b.frame || a.at - b.at);
    for (const frame of frames) {
      const after = own.find((c) => c.frame >= frame);
      if (after !== undefined) out.push({ exit: { carId: car, lap: after.lap }, frame });
    }
  }
  out.sort((a, b) => a.frame - b.frame || a.exit.carId - b.exit.carId);
  return out.map((x) => x.exit);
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
  for (const [k, ratios] of lapRatiosBefore(crossings, laps, segments)) {
    const share = shareOfRatios(ratios);
    if (share !== undefined) out.set(k, share);
  }
  return out;
}

/** The share before a boundary from its clean laps' ratios (`lapRatiosBefore`): their median, none outside (0, 1). */
export function shareOfRatios(ratios: readonly number[]): number | undefined {
  const m = median([...ratios]);
  return m !== undefined && m > 0 && m < 1 ? m : undefined;
}

/**
 * Per boundary segment `k`, the session's current clean laps' (C25) ratios with a current crossing of `k`, (crossing k −
 * the lap's start) ÷ (completion − the lap's start), whose median `lapSharesBefore` takes; a segment no such lap measures
 * has none.
 */
export function lapRatiosBefore(crossings: readonly Crossing[], laps: readonly Lap[], segments: ReadonlySet<number>): Map<number, number[]> {
  const out = new Map<number, number[]>();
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
    if (ratios.length > 0) out.set(k, ratios);
  });
  return out;
}

/** An exit's boundary: its segment, its share of the lap before it (`shareOfRatios`) and the clean laps' ratios it rests on. */
export type ExitBoundary = { segment: number; share: number; ratios: readonly number[] };

/**
 * Each exit's first mini-sector boundary after the car leaves the pit lane, as the share of the lap's time before it (R94:
 * any out-lap leaving the pit lane, a race stop's and a practice or qualifying garage out-lap alike; C43, the one owner),
 * with the clean laps' ratios it rests on, the ratios read once for every exit: unknown `notApplicable` when no crossing
 * locates it, `insufficientData` when no clean lap measures its share (C3).
 */
export function exitBoundariesOf(source: MembershipSource, exits: readonly DeepReadonly<PitExit>[]): Known<ExitBoundary>[] {
  const segments = exitSegmentsOf(source, exits);
  const ratios = lapRatiosBefore(source.history.crossings, source.history.laps, new Set(segments.filter((s): s is number => s !== undefined)));
  return segments.map((segment): Known<ExitBoundary> => {
    if (segment === undefined) return unknown('notApplicable');
    const rs = ratios.get(segment) ?? [];
    const share = shareOfRatios(rs);
    return share === undefined ? unknown('insufficientData') : known({ segment, share, ratios: rs }, 0);
  });
}

/** An exit's boundary share (`exitBoundariesOf`); unknown with its reason (C3). */
export function exitBoundaryOf(source: MembershipSource, exit: DeepReadonly<PitExit>): Known<number> {
  const b = exitBoundariesOf(source, [exit])[0] as Known<ExitBoundary>;
  return b.known ? known(b.value.share, 0) : b;
}

/**
 * The out-lap's (`stop.lap + 1`) first mini-sector boundary after pit exit, as the share of the lap's time before it
 * (`exitBoundaryOf` of the stop's out-lap); unknown when no crossing locates it or no clean lap measures its share (C3).
 */
export function pitExitBoundaryOf(source: MembershipSource, stop: DeepReadonly<Pick<PitStopRecord, 'carId' | 'lap'>>): Known<number> {
  return exitBoundaryOf(source, { carId: stop.carId, lap: stop.lap + 1 });
}

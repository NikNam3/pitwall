// The neutralised lap (race model run5 revision §2.2, R83; math §2.1 "a neutralised lap replaces the formula"; C43): the
// one function the closure, the refined calculators and, at the simulator switch, the simulator use. Under SC the
// queue's leader laps at `T_s · race-hazard.scPaceFactor`; a car behind laps at `T_s · race-hazard.scDeltaFactor`
// until it reaches its slot (`race-hazard.scQueueGapMs` behind the car ahead), then at the queue's pace; under VSC
// every car laps at `T_s · race-hazard.vscPaceFactor`. No car, driver, tyre, fuel, evolution, wetness, difficulty,
// race-mode or damage term acts on a neutralised lap. A partly neutralised lap mixes the green formula and the
// neutralised lap by their time shares (as `fuel` mixes burns).
//
// The closing share: the car ahead laps at the queue's pace, so a car closing over a share `f` of its lap gains
// `f · T_s · (scPaceFactor − scDeltaFactor)` on it; it closes until its gap is `scQueueGapMs`, so
// `f = min(1, (gap − scQueueGapMs) / (T_s · (scPaceFactor − scDeltaFactor)))` (0 at or inside its slot) and its lap is
// `f · T_s · scDeltaFactor + (1 − f) · T_s · scPaceFactor`. Where the delta pace is no faster than the queue's, a car
// short of its slot never reaches it: the whole lap closes.
//
// The queue state (`queueStates`, run5 revision §2.2; C43, C45: the one rule race-hazard's measure and the closure
// read): a car's gap to the car ahead (the car one position ahead at the line, `positionAtEnd`) at a lap's end is the
// difference of the two cars' crossings of the line on that lap (`completedAt`), at its start the previous lap's; none
// for the queue's leader and where a crossing is missing. A fully SC lap is in the queue when the gap rule holds (gap at
// most `maxGapMs` at both ends, changed by at most `maxGapChangeMs`; race-hazard's measuring knobs, C47) and the car
// ahead's same lap is in the queue (queue laps chain from the leader); the leader's fully SC laps are. A green or partly
// neutralised lap is in no queue (supervisor ruling 2026-12-10, Q1 a). Positions on track, whoever drives: a human car
// ahead is a link.
import type { CarId, LapRecord } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import { neutralisedMsByKind } from '../../lap-classes/index.ts';

/** The values a neutralised lap reads: the race's base lap `T_s` (`T` at the race's session value, R88) and R83's four entries. */
export type NeutralisedValues = { baseMs: number; scPaceFactor: number; scDeltaFactor: number; scQueueGapMs: number; vscPaceFactor: number };

/** The neutralisation a lap runs under. */
export type Neutralisation = 'sc' | 'vsc';

/**
 * A car's queue state at the lap's start: its gap to the car ahead (ms; `null`: no car ahead, the queue's leader) and
 * whether it is in the queue already.
 */
export type QueueState = { gapAheadMs: number | null; inQueue: boolean };

/**
 * The share of an SC lap a car spends closing up at the delta pace (`f` above): 0 for the leader, a queued car or a car
 * at its slot; 1 for a car that cannot reach its slot this lap.
 */
export function closingShare(v: NeutralisedValues, queue: QueueState): number {
  if (queue.gapAheadMs === null || queue.inQueue) return 0;
  const toClose = queue.gapAheadMs - v.scQueueGapMs;
  if (toClose <= 0) return 0;
  const closable = v.baseMs * (v.scPaceFactor - v.scDeltaFactor);
  return closable <= 0 ? 1 : Math.min(1, toClose / closable);
}

/** A fully neutralised lap's time (ms). */
export function neutralisedLapMs(v: NeutralisedValues, kind: Neutralisation, queue: QueueState): number {
  if (kind === 'vsc') return v.baseMs * v.vscPaceFactor;
  const f = closingShare(v, queue);
  return v.baseMs * (f * v.scDeltaFactor + (1 - f) * v.scPaceFactor);
}

/**
 * A partly neutralised lap's time (ms): its green part (`greenMs`, the lap formula's prediction) and its SC and VSC
 * parts (`neutralisedLapMs`) mixed by the lap's time shares (`shares.sc`, `shares.vsc`, each in [0, 1], summing to at
 * most 1).
 */
export function mixedLapMs(greenMs: number, shares: { sc: number; vsc: number }, v: NeutralisedValues, queue: QueueState): number {
  const green = 1 - shares.sc - shares.vsc;
  return green * greenMs + (shares.sc > 0 ? shares.sc * neutralisedLapMs(v, 'sc', queue) : 0) + (shares.vsc > 0 ? shares.vsc * neutralisedLapMs(v, 'vsc', queue) : 0);
}

/** The queue rule's measuring knobs (race-hazard's `scQueueMaxGapMs`, `scQueueMaxGapChangeMs`; C47). */
export type QueueKnobs = { maxGapMs: number; maxGapChangeMs: number };

/** A lap's queue state: at its start (`QueueState`), and its gap to the car ahead at its end (`null`: none, as at its start). */
export type LapQueueState = QueueState & { gapEndMs: number | null };

/** Whether the whole lap ran under SC: its SC time (`lap-classes`' `neutralisedMsByKind`, C43) is its lap time. */
const fullySc = (l: DeepReadonly<LapRecord>): boolean => l.lapTimeMs > 0 && neutralisedMsByKind(l).sc >= l.lapTimeMs;

/**
 * Each lap's queue state (see the header), by car and lap number: one entry per lap of `laps` (a race's current laps,
 * C25).
 */
export function queueStates(laps: readonly DeepReadonly<LapRecord>[], knobs: QueueKnobs): ReadonlyMap<CarId, ReadonlyMap<number, LapQueueState>> {
  const key = (position: number, lap: number): string => `${position}|${lap}`;
  const crossed = new Map<string, number>(laps.map((l) => [key(l.positionAtEnd, l.lapNumber), l.completedAt]));
  const at = (position: number, lap: number): number | undefined => crossed.get(key(position, lap));
  // each lap's gaps to the car one position ahead, at its start (the previous lap's crossings) and its end
  const gaps = laps.map((l): { start: number | null; end: number | null } => {
    if (l.positionAtEnd <= 1) return { start: null, end: null };
    const aheadEnd = at(l.positionAtEnd - 1, l.lapNumber);
    const startOwn = at(l.positionAtEnd, l.lapNumber - 1);
    const startAhead = at(l.positionAtEnd - 1, l.lapNumber - 1);
    return { start: startOwn === undefined || startAhead === undefined ? null : startOwn - startAhead, end: aheadEnd === undefined ? null : l.completedAt - aheadEnd };
  });
  // the gap rule per position and lap on fully SC laps (the leader's always holds); then the chain from the leader
  const rule = new Map<string, boolean>();
  laps.forEach((l, i) => {
    if (!fullySc(l)) return;
    const { start, end } = gaps[i] as { start: number | null; end: number | null };
    const holds = l.positionAtEnd <= 1 || (start !== null && end !== null && start <= knobs.maxGapMs && end <= knobs.maxGapMs && Math.abs(end - start) <= knobs.maxGapChangeMs);
    rule.set(key(l.positionAtEnd, l.lapNumber), holds);
  });
  const chained = new Map<string, boolean>();
  const inQueue = (position: number, lap: number): boolean => {
    const k = key(position, lap);
    const hit = chained.get(k);
    if (hit !== undefined) return hit;
    const q = rule.get(k) === true && (position <= 1 || inQueue(position - 1, lap));
    chained.set(k, q);
    return q;
  };
  const out = new Map<CarId, Map<number, LapQueueState>>();
  laps.forEach((l, i) => {
    const { start, end } = gaps[i] as { start: number | null; end: number | null };
    const byLap = out.get(l.carId) ?? new Map<number, LapQueueState>();
    byLap.set(l.lapNumber, { gapAheadMs: start, gapEndMs: end, inQueue: fullySc(l) && inQueue(l.positionAtEnd, l.lapNumber) });
    out.set(l.carId, byLap);
  });
  return out;
}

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

// The neutralised lap (race model run5 revision §2.2, R83; math §2.1 "a neutralised lap replaces the formula"; C43): the
// one function the closure, the refined calculators and, at the simulator switch, the simulator use. Under SC the
// queue's leader laps at `T_s · race-hazard.scPaceFactor`; a car behind laps at `T_s · race-hazard.scDeltaFactor`
// until it reaches its slot (`race-hazard.scQueueGapMs` behind the car ahead), then at the queue's pace; under VSC
// every car laps at `T_s · race-hazard.vscPaceFactor`. No car, driver, tyre, fuel, evolution, wetness, difficulty,
// race-mode or damage term acts on a neutralised lap. A partly neutralised lap mixes the green formula and the
// neutralised lap by their time shares (as `fuel` mixes burns).
// FIXRUN5 test phase: types only; lane TERMS' implement phase writes the bodies.

/** The values a neutralised lap reads: the race's base lap `T_s` (`T` at the race's session value, R88) and R83's four entries. */
export type NeutralisedValues = { baseMs: number; scPaceFactor: number; scDeltaFactor: number; scQueueGapMs: number; vscPaceFactor: number };

/** The neutralisation a lap runs under. */
export type Neutralisation = 'sc' | 'vsc';

/**
 * A car's queue state at the lap's start: its gap to the car ahead (ms; `null`: no car ahead, the queue's leader) and
 * whether it is in the queue already.
 */
export type QueueState = { gapAheadMs: number | null; inQueue: boolean };

/** A fully neutralised lap's time (ms). */
export function neutralisedLapMs(_v: NeutralisedValues, _kind: Neutralisation, _queue: QueueState): number {
  throw new Error('neutralisedLapMs: not implemented (FIXRUN5 lane TERMS)');
}

/**
 * A partly neutralised lap's time (ms): its green part (`greenMs`, the lap formula's prediction) and its SC and VSC
 * parts (`neutralisedLapMs`) mixed by the lap's time shares (`shares.sc`, `shares.vsc`, each in [0, 1], summing to at
 * most 1).
 */
export function mixedLapMs(_greenMs: number, _shares: { sc: number; vsc: number }, _v: NeutralisedValues, _queue: QueueState): number {
  throw new Error('mixedLapMs: not implemented (FIXRUN5 lane TERMS)');
}

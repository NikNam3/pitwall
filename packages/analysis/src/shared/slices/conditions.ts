// The neutralisation condition of a stop and the clean-lap rule (C12a; race model design §4, R3-Q4): a stop is judged
// by its in-lap and out-lap, not only by the flag at the stop. Stub of the test phase.
import type { LapRecord, PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';

/** A stop's neutralisation condition (C12a). */
export type StopCondition = 'green' | 'vsc' | 'sc';

/**
 * A stop's condition from its car's in-lap (`stop.lap`) and out-lap (`stop.lap + 1`) among `laps`: either lap with
 * ≥ 2000 ms under SC or VSC makes it not green; then the kind with the larger share of the two laps wins.
 */
export function stopCondition(stop: DeepReadonly<PitStopRecord>, laps: readonly DeepReadonly<LapRecord>[]): StopCondition {
  void stop;
  void laps;
  throw new Error('not implemented');
}

/** A clean lap: valid, no in- or out-lap, less than `maxNeutralisedMs` under SC or VSC, its tyre (slick or wet) known. */
export function cleanLap(lap: DeepReadonly<LapRecord>, maxNeutralisedMs = 2000): boolean {
  void lap;
  void maxNeutralisedMs;
  throw new Error('not implemented');
}

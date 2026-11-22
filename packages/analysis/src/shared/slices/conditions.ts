// The neutralisation condition of a stop and the clean-lap rule (C12a; race model design §4, R3-Q4): a stop is judged
// by its in-lap and out-lap, not only by the flag at the stop. Which laps are neutralised is `lap-classes`' (C43).
import { ActualCompound, type LapRecord, type PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import { isNeutralisedLap } from '../../lap-classes/index.ts';

/** A stop's neutralisation condition (C12a). */
export type StopCondition = 'green' | 'vsc' | 'sc';

/**
 * A stop's condition from its car's in-lap (`stop.lap`) and out-lap (`stop.lap + 1`) among `laps`: either lap with
 * ≥ 2000 ms under SC or VSC makes it not green; then the kind with the larger share of the two laps wins.
 */
export function stopCondition(stop: DeepReadonly<PitStopRecord>, laps: readonly DeepReadonly<LapRecord>[]): StopCondition {
  void stop;
  void laps;
  // Blocked (M3 implement report, "Requested changes"): the per-kind time under SC and under VSC is `lap-classes`'
  // (C43) and it exports no helper giving it yet.
  throw new Error('not implemented');
}

/** A clean lap: valid, no in- or out-lap, less than `maxNeutralisedMs` under SC or VSC, its tyre (slick or wet) known. */
export function cleanLap(lap: DeepReadonly<LapRecord>, maxNeutralisedMs = 2000): boolean {
  return lap.valid.lap && !lap.inLap && !lap.outLap && !isNeutralisedLap(lap, { maxNeutralisedMs }) && lap.actualCompound !== ActualCompound.unknown;
}

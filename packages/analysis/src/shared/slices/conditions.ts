// The neutralisation condition of a stop and the clean-lap rule (C12a; race model design §4, R3-Q4): a stop is judged
// by its in-lap and out-lap, not only by the flag at the stop. Which laps are neutralised is `lap-classes`' (C43).
import { ActualCompound, currentLaps, type LapRecord, type PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import { isNeutralisedLap, neutralisedMsByKind } from '../../lap-classes/index.ts';

/** A stop's in-lap or out-lap under SC or VSC for at least this long makes it not green (design §4, R3-Q4). */
const STOP_NEUTRALISED_MS = 2000;

/** A stop's neutralisation condition (C12a). */
export type StopCondition = 'green' | 'vsc' | 'sc';

/**
 * A stop's condition from its car's in-lap (`stop.lap`) and out-lap (`stop.lap + 1`) among `laps`: either lap with
 * ≥ 2000 ms under SC or VSC makes it not green; then the kind with the larger share of the two laps wins.
 */
export function stopCondition(stop: DeepReadonly<PitStopRecord>, laps: readonly DeepReadonly<LapRecord>[]): StopCondition {
  // The stop's in-lap (its lap) and out-lap (the next), its own car's current records only (C25).
  const own = currentLaps(laps as LapRecord[]).filter((l) => l.carId === stop.carId && (l.lapNumber === stop.lap || l.lapNumber === stop.lap + 1));
  if (!own.some((l) => isNeutralisedLap(l, { maxNeutralisedMs: STOP_NEUTRALISED_MS }))) return 'green';
  let sc = 0;
  let vsc = 0;
  for (const l of own) {
    const ms = neutralisedMsByKind(l);
    sc += ms.sc;
    vsc += ms.vsc;
  }
  return sc >= vsc ? 'sc' : 'vsc';
}

/** A clean lap: valid, no in- or out-lap, less than `maxNeutralisedMs` under SC or VSC, its tyre (slick or wet) known. */
export function cleanLap(lap: DeepReadonly<LapRecord>, maxNeutralisedMs = 2000): boolean {
  return lap.valid.lap && !lap.inLap && !lap.outLap && !isNeutralisedLap(lap, { maxNeutralisedMs }) && lap.actualCompound !== ActualCompound.unknown;
}

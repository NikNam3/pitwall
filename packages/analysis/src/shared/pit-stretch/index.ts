// Type-only stub of the test phase (F7): the implement phase replaces it with the stretch helper (research 26 §7b,
// §7c.6). A stop's lane loss over the stretch against the field, raw (C31: no profile value).
import type { LapRecord, MiniSectorCrossing, Ms, PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';

/** The lane loss of one stop and the part of it before the timing line, both without the stationary time. */
export type StretchLoss = { laneMs: Ms; inLapMs: Ms | undefined };

/** Options: the window of crossings looked at around a stop, the field's minimum size, the pace laps of the ratio, the neutralised time a clean lap may hold. */
export type StretchOptions = { windowMs: number; minField: number; paceLaps: number; maxNeutralisedMs: number };

export declare const STRETCH_DEFAULTS: StretchOptions;

export declare function stretchLosses(
  pitStops: readonly DeepReadonly<PitStopRecord>[],
  crossings: readonly DeepReadonly<MiniSectorCrossing>[],
  laps: readonly DeepReadonly<LapRecord>[],
  opts?: StretchOptions,
): Map<string, StretchLoss>;

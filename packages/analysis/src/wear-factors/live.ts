// `wear-factors-live` (race model Plan 2 E12 round 4; C30, C31, C41, C43; M8 `liveFrom`): the unit's incremental
// live-statistic calculator, an accumulator folding the projection's laps (and weather) into what `measure` needs per
// driver role, compound and stage (`init` = from scratch, rebuilt on `rewound`), fed to every refined calculator of the
// unit through M8's `liveFrom`. A stub of the test phase: no fold yet (the implement phase builds it).
import type { CalculatorId, DeepReadonly, IncrementalCalculator, SessionSlice } from '@pitwall/engine/readers';
import type { WearStat } from './wear.ts';

/** The calculator id. */
export const WEAR_FACTORS_LIVE_ID: CalculatorId = 'wear-factors-live';

/** The calculator's output (the implement phase defines it). */
export type WearFactorsLive = unknown;

const notYet = (): never => {
  throw new Error('wear-factors-live: not implemented (E12 round 4, test phase)');
};

/** The live-statistic calculator (stub). */
export const wearFactorsLiveCalculator: IncrementalCalculator<unknown, WearFactorsLive> = {
  id: WEAR_FACTORS_LIVE_ID,
  kind: 'incremental',
  reads: [],
  cadence: 'frame',
  init: notYet,
  update: notYet,
  output: notYet,
};

/** M8's `liveFrom` statistic: this session's wear statistic from the calculator's output and the live slice, equal to `measureWear(slice)` (stub). */
export const wearLiveStatistic = (_out: unknown, _slice: DeepReadonly<SessionSlice>): WearStat => notYet();

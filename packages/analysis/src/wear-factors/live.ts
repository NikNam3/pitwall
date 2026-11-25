// `wear-factors-live` (race model Plan 2 E12 round 4; C25, C30, C31, C41, C43; M8 `liveFrom`): the unit's incremental
// live-statistic calculator, fed to every refined calculator of the unit through M8's `liveFrom`.
//  - Its accumulator is a fold over the projection's laps alone (C31.2): each car's current lap record per lap number
//    (C25, `addLaps`'s rule: a confirmed record replaces anything, a provisional one never a confirmed one) with the part
//    of the wear rule that reads that lap alone (`wearLapOf`). Each frame folds only its delta's new lap records
//    (C31.1); `init` is the same fold from scratch, and a rewind rebuilds it by `init` (C30, C31.5).
//  - Its output: the current laps' `WearLap`s in `currentLaps`' order (by car, then lap number).
//  - Its statistic (`wearLiveStatistic`) applies the rest of the wear rule to them with the live slice (`wearStatOf`:
//    the driver roles from the slice's role frames, the profiles from its association, which laps are dry from its
//    weather and car-driver spans), so the refined values read exactly what `measureWear` reads of the live slice (C43).
import type { LapRecord } from '@pitwall/domain';
import type { CalculatorId, ChangeTag, DeepReadonly, EngineView, HistoryDelta, IncrementalCalculator, SessionSlice } from '@pitwall/engine/readers';
import { teachesWear, wearLapOf, wearStatOf, type WearLap, type WearStat } from './wear.ts';

/** The calculator id. */
export const WEAR_FACTORS_LIVE_ID: CalculatorId = 'wear-factors-live';

type Lap = DeepReadonly<LapRecord>;

/** One current lap record and its `WearLap` (none: the lap is no wear lap). */
type Current = { record: Lap; wear: WearLap | undefined };

/** The fold's state (C31.2): per car id, per lap number, the current record and its `WearLap`. */
type State = { cars: (Current | undefined)[][] };

/** The calculator's output: this session's current wear laps in `currentLaps`' order. */
export type WearFactorsLive = { readonly kind: 'wear-factors-live'; readonly laps: readonly WearLap[] };

/** Folds the projection's lap records from position `from` on into `s` (mutates and returns it). */
const fold = (s: State, laps: readonly Lap[], from: number): State => {
  for (let i = from; i < laps.length; i++) {
    const record = laps[i] as Lap;
    const byLap = (s.cars[record.carId] ??= []);
    if (record.status === 'provisional' && byLap[record.lapNumber]?.record.status === 'confirmed') continue;
    byLap[record.lapNumber] = { record, wear: wearLapOf(record) };
  }
  return s;
};

const init = (view: EngineView): State => fold({ cars: [] }, view.history.laps as readonly Lap[], 0);

const update = (acc: State, delta: HistoryDelta, view: EngineView): State =>
  delta.rewound !== undefined ? init(view) : fold(acc, view.history.laps as readonly Lap[], delta.before.laps ?? 0);

const output = (acc: State): WearFactorsLive => {
  const laps: WearLap[] = [];
  for (const byLap of acc.cars) {
    if (byLap === undefined) continue;
    for (const c of byLap) if (c?.wear !== undefined) laps.push(c.wear);
  }
  return { kind: 'wear-factors-live', laps };
};

/** The list the fold reads (C41). */
const READS: ChangeTag[] = ['laps'];

const calculator: IncrementalCalculator<State, WearFactorsLive> = {
  id: WEAR_FACTORS_LIVE_ID,
  kind: 'incremental',
  reads: READS,
  cadence: { onChange: READS },
  init,
  update,
  output,
};

/** The live-statistic calculator (see the file header); its accumulator is private (C31.4). */
export const wearFactorsLiveCalculator = calculator as unknown as IncrementalCalculator<unknown, WearFactorsLive>;

const isLive = (out: unknown): out is WearFactorsLive => typeof out === 'object' && out !== null && (out as { kind?: unknown }).kind === 'wear-factors-live';

/**
 * M8's `liveFrom` statistic of every estimator of the unit: this session's wear statistic from the calculator's output
 * and the live slice, equal to `measureWear(slice)` (C43).
 */
export const wearLiveStatistic = (out: unknown, slice: DeepReadonly<SessionSlice>): WearStat => {
  if (!isLive(out)) throw new Error(`wear-factors: no ${WEAR_FACTORS_LIVE_ID} output`);
  return teachesWear(slice) ? wearStatOf(slice, out.laps) : [];
};

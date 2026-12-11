// `wear-factors-live` (race model Plan 2 E12 round 4; C25, C30, C31, C41, C43; M8 `liveFrom`): the unit's incremental
// live-statistic calculator, fed to every refined calculator of the unit through M8's `liveFrom`.
//  - Its accumulator is a fold over the projection's laps alone (C31.2): each car's current lap record per lap number,
//    kept by the domain's `addLaps` (C25), with the part of the wear rule that reads that lap alone (`wearLapOf`) for
//    each record current when folded. Each frame folds only its delta's new lap records
//    (C31.1); `init` is the same fold from scratch, and a rewind rebuilds it by `init` (C30, C31.5).
//  - Its output: the current laps' `WearLap`s in `currentLaps`' order (by car, then lap number).
//  - Its statistic (`wearLiveStatistic`) applies the rest of the wear rule to them with the live slice (`wearStatOf`:
//    the driver roles from the slice's role frames, the profiles from its association, which laps are dry from its
//    weather and car-driver spans), so the refined values read exactly what `measureWear` reads of the live slice (C43).
import { addLaps, emptyCurrentLaps, type CurrentLaps, type LapRecord } from '@pitwall/domain';
import type { AsOfView, CalculatorId, ChangeTag, DeepReadonly, EngineView, HistoryDelta, IncrementalCalculator, SessionSlice } from '@pitwall/engine/readers';
import { teachesWear, wearLapOf, wearStatOf, type WearLap, type WearStat } from './wear.ts';

/** The calculator id. */
export const WEAR_FACTORS_LIVE_ID: CalculatorId = 'wear-factors-live';

type Lap = DeepReadonly<LapRecord>;

/**
 * The fold's state (C31.2): the current lap records (`addLaps`, C25) and, per car id, per lap number, the `WearLap` of
 * the current record (none: the lap is no wear lap).
 */
type State = { current: CurrentLaps; wear: (WearLap | undefined)[][] };

/** The calculator's output: this session's current wear laps in `currentLaps`' order. */
export type WearFactorsLive = { readonly kind: 'wear-factors-live'; readonly laps: readonly WearLap[] };

/** Folds the projection's lap records from position `from` on into `s` (mutates and returns it). */
const fold = (s: State, laps: readonly Lap[], from: number): State => {
  const batch = laps.slice(from) as LapRecord[];
  addLaps(s.current, batch);
  // each record the batch leaves current (its lap's current record) gets its `WearLap`, in log order
  for (const record of batch) {
    if (s.current[record.carId]?.[record.lapNumber] !== record) continue;
    (s.wear[record.carId] ??= [])[record.lapNumber] = wearLapOf(record);
  }
  return s;
};

const init = (view: Pick<EngineView, 'history'>): State => fold({ current: emptyCurrentLaps(), wear: [] }, view.history.laps as readonly Lap[], 0);

const update = (acc: State, delta: HistoryDelta, view: EngineView): State =>
  delta.rewound !== undefined ? init(view) : fold(acc, view.history.laps as readonly Lap[], delta.before.laps ?? 0);

const output = (acc: State): WearFactorsLive => {
  const laps: WearLap[] = [];
  for (const byLap of acc.wear) {
    if (byLap === undefined) continue;
    for (const w of byLap) if (w !== undefined) laps.push(w);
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

/**
 * The calculator's output as of the view's frame (simulator switch Task Q, review N3): `init` over the projection cut
 * there, then `output`; equal to the run's output at that frame (C31.3). Pure, so a rewind needs nothing (C33).
 */
export const wearFactorsLiveAsOf = (view: AsOfView): WearFactorsLive => output(init(view));

const isLive = (out: unknown): out is WearFactorsLive => typeof out === 'object' && out !== null && (out as { kind?: unknown }).kind === 'wear-factors-live';

/**
 * M8's `liveFrom` statistic of every estimator of the unit: this session's wear statistic from the calculator's output
 * and the live slice, equal to `measureWear(slice)` (C43).
 */
export const wearLiveStatistic = (out: unknown, slice: DeepReadonly<SessionSlice>): WearStat => {
  if (!isLive(out)) throw new Error(`wear-factors: no ${WEAR_FACTORS_LIVE_ID} output`);
  return teachesWear(slice) ? wearStatOf(slice, out.laps) : [];
};

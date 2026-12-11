// `race-interaction-zones` (race model Plan 2 E17 round 2; ruling Q1 (a); C26, C30, C31, C41, C43): the unit's
// incremental calculator of this session's held braking zones, fed to both refined calculators through M8's `liveFrom`.
// Its accumulator is the unit's one episode rule as a fold (`held-zones.ts`): each frame folds only its delta's new
// laps, crossings and filter spans (C31.1); `init` is the same fold from scratch, and a rewind rebuilds it by `init`
// (C30, C31.5); `output` reads the folded held zones with the view's open spans applied (`heldZonesWithOpen`, C20,
// C26), so the running race judges a lap as the same race stored does. `measure` folds a stored race at once
// (`heldZonesOf`), so the refined values read exactly what `measure` reads of the same race stored (C43).
import { carStatusSpans, sessionPhaseRaceSpans } from '@pitwall/domain';
import type { AsOfView, CalculatorId, ChangeTag, DeepReadonly, EngineView, HistoryDelta, IncrementalCalculator, SessionSlice } from '@pitwall/engine/readers';
import { emptyHeldZones, foldHeldZones, heldZonesWithOpen, type HeldZone, type HeldZonesState } from './held-zones.ts';
import { sessionZonesOf, type ZoneStat } from './zones.ts';

/** The calculator id. */
export const RACE_INTERACTION_ZONES: CalculatorId = 'race-interaction-zones';

/** The output: this session's dry held zones in the episodes' order. */
export type RaceInteractionZones = readonly HeldZone[];

const init = (view: Pick<EngineView, 'track' | 'history' | 'config'>): HeldZonesState =>
  foldHeldZones(emptyHeldZones(view.track.known ? view.track.value : undefined), view.history, {}, view.config);

const update = (acc: HeldZonesState, delta: HistoryDelta, view: EngineView): HeldZonesState =>
  delta.rewound !== undefined ? init(view) : foldHeldZones(acc, view.history, delta.before, view.config);

/** The list and span tags the fold reads (C41); the track file and the config are always readable. */
const READS: ChangeTag[] = ['laps', 'miniSectors', `spans:${sessionPhaseRaceSpans.machine}`, `spans:${carStatusSpans.machine}`] as ChangeTag[];

const calculator: IncrementalCalculator<HeldZonesState, RaceInteractionZones> = {
  id: RACE_INTERACTION_ZONES,
  kind: 'incremental',
  reads: READS,
  cadence: { onChange: READS },
  init,
  update,
  output: (acc, view) => heldZonesWithOpen(acc, view),
};

/** The held-zones calculator (see the file header); its accumulator is private (C31.4). */
export const raceInteractionZonesCalculator = calculator as unknown as IncrementalCalculator<unknown, RaceInteractionZones>;

/**
 * The calculator's output as of the view's frame (simulator switch Task Q, review N3): `init` over the projection cut
 * there, then `output` with the open spans then (C20, C26); equal to the run's output at that frame (C31.3). Pure, so a
 * rewind needs nothing (C33).
 */
export const raceInteractionZonesAsOf = (view: AsOfView): RaceInteractionZones => heldZonesWithOpen(init(view), view);

/**
 * M8's `liveFrom` statistic of both estimators: this session's zones from the calculator's output, each held zone with
 * its follower's driver role from the live slice (C39), equal to `measure(slice)` (C43).
 */
export const zonesStatistic = (out: unknown, slice: DeepReadonly<SessionSlice>): ZoneStat => {
  if (!Array.isArray(out)) throw new Error(`race-interaction: no ${RACE_INTERACTION_ZONES} output`);
  return [sessionZonesOf(slice, () => out as readonly HeldZone[])];
};

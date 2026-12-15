// `pit-loss` as of frame N (SP4.3a spec 4.3, 6.1, plan Task 15b; simulator switch Task F): the session's observations,
// every car's stops of the session with their loss and use, per condition the median stationary time and the counted
// stops. A stop's cost is `stop-cost`'s (C43). It reads the projection cut at N, the situation at N and the run's fixed
// inputs (`AsOfView`); the scheduled run is `pitLossAsOf(asOfNow(view))`. No accumulator (C31).
import { currentLaps, known, unknown, type Known, type LapRecord, type Ms, type PitCondition, type PitLossStop } from '@pitwall/domain';
import type { AsOfView, EngineView } from '@pitwall/engine/readers';
import { LAP_CLASSES_CONFIG } from '../lap-classes/index.ts';
import { PACE_DELTA_CONFIG } from '../pace-delta/config.ts';
import { behaviourFor } from '../shared/behaviour.ts';
import { median } from '../shared/stats.ts';
import { PIT_LOSS_BEHAVIOUR, phaseRow, type PitLossEffect } from './behaviour.ts';
import { sessionStops, type PitLossOptions } from './loss.ts';
import { PIT_CONDITIONS } from './conditions.ts';

/** One condition's observations: the median stationary time of its stops and how many of its stops counted. */
export type PitLossObserved = { stationaryMedianMs: Known<Ms>; sessionStops: number };

/** The output: per condition its observations, and every car's stops of the session in lap order. */
export type PitLossOutput = { conditions: Record<PitCondition, PitLossObserved>; stops: PitLossStop[] };

/**
 * The parts of the view `behaviourFor` (the open spans) and a config section's `read` (the config) look at. Both are
 * typed on the whole `EngineView` though they read only these: the as-of view has no live state.
 */
const readersOf = (view: AsOfView): EngineView => ({ situation: view.situation, config: view.config }) as Pick<EngineView, 'situation' | 'config'> as EngineView;

/** The median stationary time of a condition's stops that served no penalty (R12), known since the newest one's pit-lane exit. */
const stationaryMedianOf = (view: AsOfView, condition: PitCondition): Known<Ms> => {
  const records = view.history.pitStops.filter((s) => s.flag === condition && !s.penaltyServed);
  const stationaryMs = median(records.map((s) => s.stationaryTimeMs));
  if (stationaryMs === undefined) return unknown('insufficientData');
  const at = records.reduce((t, s) => Math.max(t, s.pitLaneExit), 0);
  return known(Math.round(stationaryMs), at);
};

/** The output of `pit-loss` as of the view's frame. */
export function pitLossAsOf(view: AsOfView): PitLossOutput {
  const readers = readersOf(view);
  // the session's row (the weekend phase), over the grid's (C14: a pending phase reads as the race): lap 1 of a race
  // is no reference lap
  const session: PitLossEffect = Object.assign({}, phaseRow('pending'), ...behaviourFor(PIT_LOSS_BEHAVIOUR, readers));
  const opts: PitLossOptions = {
    window: PACE_DELTA_CONFIG.read(readers).windowLaps,
    classes: { isRace: session.isRace === true, ...LAP_CLASSES_CONFIG.read(readers) },
  };
  const laps = currentLaps(view.history.laps as readonly LapRecord[]);
  const stops: PitLossStop[] = sessionStops(view.history.pitStops, laps, opts);
  const conditions = {} as Record<PitCondition, PitLossObserved>;
  for (const condition of PIT_CONDITIONS) {
    const counted = stops.filter((s) => s.condition === condition && s.use === 'used' && s.lossMs.known).length;
    conditions[condition] = { stationaryMedianMs: stationaryMedianOf(view, condition), sessionStops: counted };
  }
  return { conditions, stops };
}

// Value type of the `pit-losses` analysis (spec 4.3, 5): the pit loss per condition and this session's stops, for the pit-loss table.
import type { EstimateSource } from '../estimates.ts';
import type { CarId } from '../ids.ts';
import type { Known } from '../known.ts';
import type { PitStopRecord } from '../records.ts';
import type { Ms } from '../units.ts';

/** The track condition of a stop: its record's flag (green, VSC, SC). */
export type PitCondition = PitStopRecord['flag'];

/**
 * The stop of one condition for the player car's driver role (`stop-cost`, simulator switch Task F; review N9, R87, B17):
 * `laneMs` its lane loss, `inLapShare` the share of the lane loss paid on the in-lap, `stationaryMeanMs` its stationary
 * mixture's mean, `source` the lane value's; and the session's observations: the median stationary time of its stops,
 * how many stops of the session counted.
 */
export type PitLossEstimate = {
  laneMs?: Known<Ms>;
  inLapShare: Known<number>;
  stationaryMeanMs?: Known<Ms>;
  stationaryMedianMs: Known<Ms>;
  sessionStops: number;
  source: EstimateSource;
};

/** One stop of the session: its loss, its stationary time, and whether it counts (`noReference`: no clean reference laps; `penalty`: the stop served a penalty, R12). */
export type PitLossStop = { carId: CarId; lap: number; condition: PitCondition; lossMs: Known<Ms>; stationaryMs: Ms; use: 'used' | 'noReference' | 'penalty' };

/** `pitLosses.track`: per condition the loss, and this session's stops in lap order. */
export type PitLosses = { conditions: Record<PitCondition, PitLossEstimate>; stops: PitLossStop[] };

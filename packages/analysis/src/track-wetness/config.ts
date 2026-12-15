// Defaults of `track-wetness` (SP4.3a spec 5.1, 8).
import { defineConfig } from '@pitwall/engine/readers';

export const TRACK_WETNESS_CONFIG = defineConfig('track-wetness', {
  /** The filter's process noise per lap: how far the wetness may move from one lap to the next (ms). Source: pitwall estimate (research 12 §3). */
  processNoiseMs: 400,
  /** The filter's measurement noise of one lap's common mode (ms). Source: pitwall estimate (research 12 §3). */
  measurementNoiseMs: 600,
  /** The dry laps a car's reference rests on: its stint's first free-air pace laps. Source: pitwall estimate (research 12 §3). */
  dryReferenceLaps: 5,
  /** The sd of the filter's start, a dry track (ms). Source: pitwall estimate (research 12 §3). */
  initialSdMs: 1_000,
  /**
   * How much a forecast rain chance widens the prediction step: its variance × `1 + factor · rainPct / 100`. Source:
   * pitwall estimate (research 12 §3: the same rain % gives different lap times, so rain only adds uncertainty).
   */
  forecastRainNoiseFactor: 1,
  /**
   * A lap is wet once the filtered state after it is more than this many sd above a dry track: a stint with wet laps is
   * refitted on its dry ones. Source: pitwall estimate.
   */
  wetSigmas: 2,
  /**
   * The race's wetness at its start on the planning view (C62d, ruling R13): the first sample of the race's forecast
   * (`nextForecast`) is rain (`lightRain`, `heavyRain`, `storm`) → this wetness with sd `initialSdMs`, else a dry track
   * (0 ms). Source: `weather-paths`' one rain lap (`WETNESS_RISE_MS_PER_LAP`, spike 4.3b-defaults, research 19 wetness:
   * Singapore's rain onset, 8,501 ± 109 ms/lap); track-wetness's own value, not imported.
   */
  startRainWetnessMs: 8_500,
  /** The soft's fresh-set offset against medium without a track file's, in ms (the calibration path's prior, `priorOffsets`; moved from forecast-field, simulator switch Y Q3 a). Source: research 13 §1 (assumed). */
  defaultSoftOffsetMs: -600,
  /** The hard's fresh-set offset against medium without a track file's, in ms (the calibration path's prior, `priorOffsets`). Source: research 13 §1 (assumed). */
  defaultHardOffsetMs: 500,
});

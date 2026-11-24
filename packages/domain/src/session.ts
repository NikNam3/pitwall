import type { SessionTime } from './ids.ts';
import type { Celsius, Kmh, Metres, Ms, Percent } from './units.ts';

export type Weather = 'clear' | 'lightCloud' | 'overcast' | 'lightRain' | 'heavyRain' | 'storm';
export type Trend = 'up' | 'down' | 'flat';
export type ZoneFlag = 'unknown' | 'none' | 'green' | 'blue' | 'yellow';

/** One forecast sample of this session (step 1 keeps only these). */
export type ForecastSample = {
  /** The time after the session start the sample describes, integer ms (C4). */
  offsetMs: Ms;
  weather: Weather;
  trackTempC: Celsius;
  trackTempTrend: Trend;
  airTempC: Celsius;
  airTempTrend: Trend;
  rainPct: Percent;
};

type Level = 'off' | 'reduced' | 'standard' | 'increased';

/** The game's race-length setting (Session `m_sessionLength`, 2 very short … 7 full; R56, C12a). */
export type RaceLength = 'veryShort' | 'short' | 'medium' | 'mediumLong' | 'long' | 'full';
/** The six settings in the game's order. */
export const RACE_LENGTHS = ['veryShort', 'short', 'medium', 'mediumLong', 'long', 'full'] as const satisfies readonly RaceLength[];

/** The game's assists and rules for this session. */
export type GameSettings = {
  safetyCar: Level;
  redFlags: Level;
  carDamage: 'off' | 'reduced' | 'standard' | 'simulation';
  carDamageRate: 'reduced' | 'standard' | 'simulation';
  tyreTemperature: 'surfaceOnly' | 'surfaceAndCarcass';
  lowFuelMode: 'easy' | 'hard';
  recoveryMode: 'none' | 'flashbacks' | 'autoRecovery';
  flashbackLimit: 'low' | 'medium' | 'high' | 'unlimited';
  surfaceType: 'simplified' | 'realistic';
  collisions: 'off' | 'playerToPlayerOff' | 'on';
  pitLaneTyreSim: boolean;
  parcFerme: boolean;
  equalCarPerformance: boolean;
  formationLap: boolean;
  aiDifficulty: number;
  gameMode: number;
  /** The race-length setting (R56); `'unknown'` for a code the game's table does not list (0 in practice and qualifying). */
  raceLength: RaceLength | 'unknown';
};

/** The session's values as the Session packet describes them (spec 6.1); its signals are no part of it (C13). */
export type SessionState = {
  trackId: number;
  formula: number;
  totalLaps: number;
  trackLengthM: Metres;
  sector2StartM: Metres;
  sector3StartM: Metres;
  durationMs: Ms;
  timeLeftMs: Ms;
  pitSpeedLimitKmh: Kmh;
  weather: Weather;
  trackTempC: Celsius;
  airTempC: Celsius;
  forecast: ForecastSample[];
  forecastAccuracy: 'perfect' | 'approximate';
  /**
   * The forecast samples of the session after this one in the weekend's structure (SP4.3d spec §7.3); `[]` when the
   * packet lists none or this is the last session.
   */
  nextForecast: ForecastSample[];
  /** The player's strategy; 0 = none. */
  pitWindow: { idealLap: number; latestLap: number; rejoinPosition: number };
  settings: GameSettings;
  networkGame: boolean;
  link: { season: number; weekend: number; session: number };
  updatedAt: SessionTime;
};

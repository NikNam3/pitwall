// Which laps are dry (race model R19, R23; math §7.5; review I14): slick values learn from dry laps only; wet values are
// deferred (R31). Rain is read from the weather list, never from a forecast or a wetness estimate (R19).
import type { LapRecord, WeatherRecord } from '@pitwall/domain';
import type { DeepReadonly, MembershipSource } from '@pitwall/engine/readers';

/**
 * A car's lap is dry when every weather record up to its last frame has a known weather that is neither `lightRain`,
 * `heavyRain` nor `storm` (review I14) and no AI-driven car is on an inter (7) or wet (8) at any frame of it; in a lobby
 * without AI cars the weather alone decides. Unknown weather is not dry (C3).
 */
export function dryLap(_lap: DeepReadonly<LapRecord>, _weather: readonly DeepReadonly<WeatherRecord>[], _source: MembershipSource): boolean {
  throw new Error('L1');
}

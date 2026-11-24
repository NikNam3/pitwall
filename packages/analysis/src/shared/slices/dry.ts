// Which laps are dry (race model R19, R23; math §7.5; review I14): slick values learn from dry laps only; wet values are
// deferred (R31). Rain is read from the weather list, never from a forecast or a wetness estimate (R19).
import { ActualCompound, currentLaps, type LapRecord, type Weather, type WeatherRecord } from '@pitwall/domain';
import { roleFramesOf, type DeepReadonly, type MembershipSource } from '@pitwall/engine/readers';

const RAIN: ReadonlySet<Weather> = new Set<Weather>(['lightRain', 'heavyRain', 'storm']);
const WET_TYRES: ReadonlySet<ActualCompound> = new Set<ActualCompound>([ActualCompound.inter, ActualCompound.wet]);

/** Half-open frame interval `[from, to)`. */
type Frames = { from: number; to: number };

/**
 * The frames of a lap: after the frame its car's previous lap completed on, up to and including the frame it completed
 * on (`[previous + 1, frame + 1)`); a car's first lap from the session's first frame.
 */
const framesOf = (lap: DeepReadonly<LapRecord>, laps: readonly LapRecord[]): Frames => {
  let previous = -1;
  for (const l of laps) if (l.carId === lap.carId && l.frame < lap.frame && l.frame > previous) previous = l.frame;
  // `previous` stays −1 for a car's first lap: its frames start at frame 0.
  return { from: previous + 1, to: lap.frame + 1 };
};

const overlaps = (a: Frames, b: { from: number; to?: number }): boolean => a.from < (b.to ?? Infinity) && b.from < a.to;

/**
 * A car's lap is dry when every weather record up to its last frame has a known weather that is neither `lightRain`,
 * `heavyRain` nor `storm` (review I14) and no AI-driven car is on an inter (7) or wet (8) at any frame of it; in a lobby
 * without AI cars the weather alone decides. Unknown weather is not dry (C3). The driver roles come from the car-driver
 * spans (`roleFramesOf`, C26); laps are read in their current versions (C25).
 */
export function dryLap(lap: DeepReadonly<LapRecord>, weather: readonly DeepReadonly<WeatherRecord>[], source: MembershipSource): boolean {
  let seen = false;
  for (const w of weather) {
    if (w.frame > lap.frame) continue;
    if (!w.weather.known || RAIN.has(w.weather.value)) return false;
    seen = true;
  }
  if (!seen) return false;

  const laps = currentLaps(source.history.laps as readonly LapRecord[]);
  const wet = laps.filter((l) => WET_TYRES.has(l.actualCompound));
  if (wet.length === 0) return true;
  const own = framesOf(lap, laps);
  for (const other of wet) {
    if (other.frame < own.from) continue; // completed before the lap began
    const frames = framesOf(other, laps);
    if (!overlaps(own, frames)) continue;
    const both = { from: Math.max(own.from, frames.from), to: Math.min(own.to, frames.to) };
    if (roleFramesOf(source, other.carId).ai.some((r) => overlaps(both, r))) return false;
  }
  return true;
}

// Which laps are dry (race model R19, R23; math §7.5; review I14): slick values learn from dry laps only; wet values are
// deferred (R31). Rain is read from the weather list, never from a forecast or a wetness estimate (R19).
import { ActualCompound, currentLaps, type LapRecord, type Weather, type WeatherRecord } from '@pitwall/domain';
import { roleFramesOf, type DeepReadonly, type MembershipSource } from '@pitwall/engine/readers';

const RAIN: ReadonlySet<Weather> = new Set<Weather>(['lightRain', 'heavyRain', 'storm']);
const WET_TYRES: ReadonlySet<ActualCompound> = new Set<ActualCompound>([ActualCompound.inter, ActualCompound.wet]);

/** Half-open frame interval `[from, to)`. */
type Frames = { from: number; to: number };

const overlaps = (a: Frames, b: { from: number; to?: number }): boolean => a.from < (b.to ?? Infinity) && b.from < a.to;

/**
 * The frames of a lap: after the frame its car's previous lap completed on, up to and including the frame it completed
 * on (`[previous + 1, frame + 1)`); a car's first lap from the session's first frame. `byCar`: each car's current laps'
 * frames, ascending.
 */
const framesOf = (lap: DeepReadonly<Pick<LapRecord, 'carId' | 'frame'>>, byCar: ReadonlyMap<number, readonly number[]>): Frames => {
  const frames = byCar.get(lap.carId) ?? [];
  // the first index whose frame is ≥ the lap's: the one before it is the previous lap
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((frames[mid] as number) < lap.frame) lo = mid + 1;
    else hi = mid;
  }
  // a car's first lap: its frames start at frame 0
  const previous = lo === 0 ? -1 : (frames[lo - 1] as number);
  return { from: previous + 1, to: lap.frame + 1 };
};

/**
 * Which of `laps` are dry, in their order: one pass over the weather and the session's current laps for all of them
 * (`dryLap` is one lap of it). A car's lap is dry when every weather record up to its last frame has a known weather
 * that is neither `lightRain`, `heavyRain` nor `storm` (review I14) and no AI-driven car is on an inter (7) or wet (8)
 * at any frame of it; in a lobby without AI cars the weather alone decides. Unknown weather is not dry (C3). The driver
 * roles come from the car-driver spans (`roleFramesOf`, C26); laps are read in their current versions (C25).
 */
export function dryLaps(laps: readonly DeepReadonly<LapRecord>[], weather: readonly DeepReadonly<WeatherRecord>[], source: MembershipSource): boolean[] {
  // the first frame with any record, and the first with a record that is not dry: a lap sees the records up to its frame
  let seenFrom = Infinity;
  let wetFrom = Infinity;
  for (const w of weather) {
    seenFrom = Math.min(seenFrom, w.frame);
    if (!w.weather.known || RAIN.has(w.weather.value)) wetFrom = Math.min(wetFrom, w.frame);
  }
  const byWeather = (lap: DeepReadonly<LapRecord>): boolean => seenFrom <= lap.frame && wetFrom > lap.frame;

  // no lap of the log on an inter or wet: no current one either, and the weather alone decides
  const raw = source.history.laps as readonly LapRecord[];
  if (!raw.some((l) => WET_TYRES.has(l.actualCompound))) return laps.map(byWeather);
  const current = currentLaps(raw);
  const wet = current.filter((l) => WET_TYRES.has(l.actualCompound));
  if (wet.length === 0) return laps.map(byWeather);

  const byCar = new Map<number, number[]>();
  for (const l of current) {
    const own = byCar.get(l.carId);
    if (own === undefined) byCar.set(l.carId, [l.frame]);
    else own.push(l.frame);
  }
  for (const frames of byCar.values()) frames.sort((a, b) => a - b);
  // each wet lap's frames and its car's AI-driven frames, once
  const roles = new Map<number, ReturnType<typeof roleFramesOf>['ai']>();
  const others = wet.map((other) => {
    let ai = roles.get(other.carId);
    if (ai === undefined) {
      ai = roleFramesOf(source, other.carId).ai;
      roles.set(other.carId, ai);
    }
    return { frame: other.frame, frames: framesOf(other, byCar), ai };
  });
  return laps.map((lap) => {
    if (!byWeather(lap)) return false;
    const own = framesOf(lap, byCar);
    for (const other of others) {
      if (other.frame < own.from) continue; // completed before the lap began
      if (!overlaps(own, other.frames)) continue;
      const both = { from: Math.max(own.from, other.frames.from), to: Math.min(own.to, other.frames.to) };
      if (other.ai.some((r) => overlaps(both, r))) return false;
    }
    return true;
  });
}

/** Whether one lap is dry: `dryLaps` of it alone. */
export function dryLap(lap: DeepReadonly<LapRecord>, weather: readonly DeepReadonly<WeatherRecord>[], source: MembershipSource): boolean {
  return dryLaps([lap], weather, source)[0] as boolean;
}

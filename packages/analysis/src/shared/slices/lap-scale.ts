// The session's lap scale T for a pace estimator that turns a ms residual into a fraction of the lap before
// `session-levels.base` is learned (reading it would invert the chain): the median of the session's current clean laps
// (tyre-pace Q1 B; E4 Q2, E7 Q1; one owner, C43).
import { currentLaps, type LapRecord } from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';
import { cleanLap } from './conditions.ts';

/** The median of lap times (ms) a caller already counted, or null when there are none. */
export function medianOf(times: readonly number[]): number | null {
  const xs = [...times].sort((a, b) => a - b);
  const n = xs.length;
  if (n === 0) return null;
  return n % 2 === 1 ? (xs[(n - 1) / 2] as number) : ((xs[n / 2 - 1] as number) + (xs[n / 2] as number)) / 2;
}

/** The median of `laps`' current clean laps with a time (ms), or null when it has none. */
export function medianCleanLapMs(laps: readonly DeepReadonly<LapRecord>[]): number | null {
  return medianOf(
    currentLaps(laps as readonly LapRecord[])
      .filter((l) => cleanLap(l) && l.lapTimeMs > 0)
      .map((l) => l.lapTimeMs),
  );
}

/** The slice's lap scale: `medianCleanLapMs` over its projection's laps. */
export const sessionLapScaleMs = (slice: DeepReadonly<SessionSlice>): number | null => medianCleanLapMs(slice.projection.laps);

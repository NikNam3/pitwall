// Whether a car's role was driven in a session (C39, C62c): enough clean current laps (C25) in the role's frames of
// the slice.
import { currentLaps, type CarId, type FrameNumber, type LapRecord } from '@pitwall/domain';
import type { DeepReadonly, FrameRange, SessionSlice } from '@pitwall/engine/readers';
import { cleanLap } from './conditions.ts';

/** A driver role of a car slot. */
export type DriverRole = 'ai' | 'human';

const covers = (r: DeepReadonly<FrameRange>, frame: FrameNumber): boolean => r.from <= frame && (r.to === undefined || frame < r.to);

/** At least `minCleanLaps` clean current laps of `car` whose described frame lies in `role`'s frames of the slice. */
export function isDriven(slice: DeepReadonly<SessionSlice>, car: CarId, role: DriverRole, minCleanLaps: number): boolean {
  const ranges = slice.roleFrames.find((r) => r.car === car)?.[role] ?? [];
  if (ranges.length === 0) return false;
  let clean = 0;
  for (const lap of currentLaps(slice.projection.laps as readonly LapRecord[])) {
    if (lap.carId !== car || !ranges.some((r) => covers(r, lap.frame)) || !cleanLap(lap)) continue;
    clean += 1;
    if (clean >= minCleanLaps) return true;
  }
  return clean >= minCleanLaps;
}

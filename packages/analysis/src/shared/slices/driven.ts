// Whether a car's role was driven in a session (C39, C62c): enough clean current laps (C25) in the role's frames of
// the slice. Stub of the test phase.
import type { CarId } from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';

/** A driver role of a car slot. */
export type DriverRole = 'ai' | 'human';

/** At least `minCleanLaps` clean current laps of `car` whose described frame lies in `role`'s frames of the slice. */
export function isDriven(slice: DeepReadonly<SessionSlice>, car: CarId, role: DriverRole, minCleanLaps: number): boolean {
  void slice;
  void car;
  void role;
  void minCleanLaps;
  throw new Error('not implemented');
}

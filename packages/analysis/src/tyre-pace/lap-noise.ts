// R84 (run5 revision §2.3): a driver role's lap noise = the track's `tyre-pace.fieldLapNoiseMs` × the role's
// `tyre-pace.driverLapNoiseFactor`, with its sensitivities to both; every reader of a driver's lap noise reads it here.
// FIXRUN5 test phase: a stub, implemented in the implement phase.
import type { ProfileId, SessionRef, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, ReadValue } from '@pitwall/engine/readers';

/** A driver role's noise and its sensitivities to the two values read (field, factor). */
export type DriverNoise = { value: number; sensitivities: Record<ValueRef, number> };

/** A driver role's lap noise (ms) on `track`: field × factor; `session` reads the field's session value (R88); undefined when either value is missing (C3). */
export const driverLapNoiseMs = (_read: ReadValue, _track: ProfileId, _driver: ProfileId, _session?: DeepReadonly<SessionRef>): DriverNoise | undefined => {
  throw new Error('driverLapNoiseMs: not implemented (FIXRUN5 implement phase)');
};

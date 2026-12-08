// R84 (run5 revision §2.3): a driver role's burn noise (logs) = the track's `fuel.fieldBurnNoise` × the role's
// `fuel.driverBurnNoiseFactor`, with its sensitivities to both; every reader of a driver's burn noise reads it here.
// FIXRUN5 test phase: a stub, implemented in the implement phase.
import type { ProfileId, SessionRef, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, ReadValue } from '@pitwall/engine/readers';

/** A driver role's noise and its sensitivities to the two values read (field, factor). */
export type DriverNoise = { value: number; sensitivities: Record<ValueRef, number> };

/** A driver role's burn noise on `track`: field × factor; `session` reads the field's session value (R88); undefined when either value is missing (C3). */
export const driverBurnNoise = (_read: ReadValue, _track: ProfileId, _driver: ProfileId, _session?: DeepReadonly<SessionRef>): DriverNoise | undefined => {
  throw new Error('driverBurnNoise: not implemented (FIXRUN5 implement phase)');
};

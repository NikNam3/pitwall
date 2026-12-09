// R84 (run5 revision §2.3): a driver role's lap noise = the track's `tyre-pace.fieldLapNoiseMs` × the role's
// `tyre-pace.driverLapNoiseFactor`, with its sensitivities to both; every reader of a driver's lap noise reads it here.
import type { ProfileId, SessionRef, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, ReadValue } from '@pitwall/engine/readers';
import { DRIVER_LAP_NOISE, FIELD_LAP_NOISE } from './common.ts';

/** A driver role's noise and its sensitivities to the two values read (field, factor). */
export type DriverNoise = { value: number; sensitivities: Record<ValueRef, number> };

/** A driver role's lap noise (ms) on `track`: field × factor; `session` reads the field's session value (R88); undefined when either value is missing (C3). */
export const driverLapNoiseMs = (read: ReadValue, track: ProfileId, driver: ProfileId, session?: DeepReadonly<SessionRef>): DriverNoise | undefined => {
  const field = read(track, FIELD_LAP_NOISE, session);
  const factor = read(driver, DRIVER_LAP_NOISE);
  if (field === undefined || factor === undefined || !field.value.known || !factor.value.known) return undefined;
  const f = field.value.value;
  const d = factor.value.value;
  return { value: f * d, sensitivities: { [`${track}|${FIELD_LAP_NOISE}`]: d, [`${driver}|${DRIVER_LAP_NOISE}`]: f } };
};

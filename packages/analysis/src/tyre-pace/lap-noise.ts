// R84 (run5 revision §2.3): a driver role's lap noise = the track's `tyre-pace.fieldLapNoiseMs` × the role's
// `tyre-pace.driverLapNoiseFactor`, with its sensitivities to both; every reader of a driver's lap noise reads it here.
// `fieldTimesFactor` is the one rule of the three noise families (tyre-pace, wear-factors, fuel): each family's function
// is it over its own two keys.
import type { EntryKey, ProfileId, SessionRef, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, ReadValue } from '@pitwall/engine/readers';
import { DRIVER_LAP_NOISE, FIELD_LAP_NOISE } from './common.ts';

/** A driver role's noise and its sensitivities to the two values read (field, factor). */
export type DriverNoise = { value: number; sensitivities: Record<ValueRef, number> };

/** A noise family's function: a driver role's noise on `track` = the field's × the role's factor. */
export type NoiseOf = (read: ReadValue, track: ProfileId, driver: ProfileId, session?: DeepReadonly<SessionRef>) => DriverNoise | undefined;

/**
 * The noise of the family whose field entry is `fieldKey` (track each) and whose driver entry is `factorKey`: field ×
 * factor, ∂ / ∂ field = the factor, ∂ / ∂ factor = the field; `session` reads the field's session value (R88);
 * undefined when either value is missing (C3: never a stand-in).
 */
export const fieldTimesFactor =
  (fieldKey: EntryKey, factorKey: EntryKey): NoiseOf =>
  (read, track, driver, session) => {
    const fd = fieldAndFactor(read, track, driver, session, fieldKey, factorKey);
    if (fd === undefined) return undefined;
    const [f, d] = fd;
    return { value: f * d, sensitivities: { [`${track}|${fieldKey}`]: d, [`${driver}|${factorKey}`]: f } };
  };

/** The two values a family's noise reads (field, factor); undefined when either is missing. */
function fieldAndFactor(read: ReadValue, track: ProfileId, driver: ProfileId, session: DeepReadonly<SessionRef> | undefined, fieldKey: EntryKey, factorKey: EntryKey): readonly [number, number] | undefined {
  const field = read(track, fieldKey, session);
  const factor = read(driver, factorKey);
  if (field === undefined || factor === undefined || !field.value.known || !factor.value.known) return undefined;
  return [field.value.value, factor.value.value];
}

/** `fieldTimesFactor`'s value alone (field × factor; a reader that needs no sensitivities, a secant's point). */
export const fieldTimesFactorValue =
  (fieldKey: EntryKey, factorKey: EntryKey) =>
  (read: ReadValue, track: ProfileId, driver: ProfileId, session?: DeepReadonly<SessionRef>): number | undefined => {
    const fd = fieldAndFactor(read, track, driver, session, fieldKey, factorKey);
    return fd === undefined ? undefined : fd[0] * fd[1];
  };

/** A driver role's lap noise (ms) on `track`: field × factor; `session` reads the field's session value (R88); undefined when either value is missing (C3). */
export const driverLapNoiseMs: NoiseOf = fieldTimesFactor(FIELD_LAP_NOISE, DRIVER_LAP_NOISE);

/** `driverLapNoiseMs`'s value alone. */
export const driverLapNoiseValueMs = fieldTimesFactorValue(FIELD_LAP_NOISE, DRIVER_LAP_NOISE);

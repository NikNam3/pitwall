// R84 (run5 revision §2.3): a driver role's burn noise (logs) = the track's `fuel.fieldBurnNoise` × the role's
// `fuel.driverBurnNoiseFactor`, with its sensitivities to both; every reader of a driver's burn noise reads it here.
import type { NoiseOf } from '../tyre-pace/lap-noise.ts';
import { fieldTimesFactor } from '../tyre-pace/lap-noise.ts';

export type { DriverNoise } from '../tyre-pace/lap-noise.ts';

/** The field's burn noise (track each) and a driver role's factor against it (driver each). */
export const FIELD_BURN_NOISE = 'fuel.fieldBurnNoise';
export const DRIVER_BURN_NOISE = 'fuel.driverBurnNoiseFactor';

/** A driver role's burn noise on `track`: field × factor; `session` reads the field's session value (R88); undefined when either value is missing (C3). */
export const driverBurnNoise: NoiseOf = fieldTimesFactor(FIELD_BURN_NOISE, DRIVER_BURN_NOISE);

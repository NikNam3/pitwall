// R84 (run5 revision §2.3): a driver role's wear lap noise (logs) = the track's `wear-factors.fieldLapNoise` × the
// role's `wear-factors.driverLapNoiseFactor`, with its sensitivities to both; every reader of a driver's wear noise
// reads it here.
import type { NoiseOf } from '../tyre-pace/lap-noise.ts';
import { fieldTimesFactor, fieldTimesFactorValue } from '../tyre-pace/lap-noise.ts';
import { DRIVER_NOISE_KEY, FIELD_NOISE_KEY } from './wear.ts';

export type { DriverNoise } from '../tyre-pace/lap-noise.ts';

/** A driver role's wear lap noise on `track`: field × factor; `session` reads the field's session value (R88); undefined when either value is missing (C3). */
export const driverWearNoise: NoiseOf = fieldTimesFactor(FIELD_NOISE_KEY, DRIVER_NOISE_KEY);

/** `driverWearNoise`'s value alone. */
export const driverWearNoiseValue = fieldTimesFactorValue(FIELD_NOISE_KEY, DRIVER_NOISE_KEY);

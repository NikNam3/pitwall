// R84 (run5 revision §2.3, §2.5): `wear-factors`' lap noise as a field entry and a driver entry against it.
// `wear-factors.field-lap-noise` → `wear-factors.fieldLapNoise` (track each): the retired `lap-noise`'s per-role
// statistic (a lap's log wear around its own session's centre for that driver and compound), pooled over the session's
// AI roles as the lap-count-weighted mean of the roles' log scatters; `wear-factors.driver-lap-noise` →
// `wear-factors.driverLapNoiseFactor` (driver each): the role's scatter ÷ the field's session value. Every wear
// observation's variance reads `driverWearNoise` (field × factor). The measurement, recovery and ported per-role tests
// are in `estimators.test.ts`.
import type { Estimator } from '@pitwall/engine/readers';
import { WEAR_FACTORS_ESTIMATORS } from '../../src/wear-factors/index.ts';
import { driverWearNoise } from '../../src/wear-factors/lap-noise.ts';
import { describeNoiseFamily } from '../tyre-pace/noise-family.ts';
import { IDS, K, RETIRED_NOISE } from './support.ts';

describeNoiseFamily({
  unit: 'wear-factors',
  retired: RETIRED_NOISE,
  field: { key: K.fieldLapNoise, estimator: IDS.fieldLapNoise, unit: 'dimensionless', range: [0, 0.5], declared: { value: 0.25, spread: 0.125 } },
  driver: { key: K.driverLapNoise, estimator: IDS.driverLapNoise, zeroPoint: 'ai-wear-noise-1' },
  teaches: ['practice', 'race'],
  estimators: () => WEAR_FACTORS_ESTIMATORS as readonly Estimator<unknown>[],
  noiseOf: driverWearNoise,
});

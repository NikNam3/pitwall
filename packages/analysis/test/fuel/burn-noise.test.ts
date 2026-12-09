// R84 (run5 revision §2.3, §2.5): `fuel`'s burn-factor noise as a field entry and a driver entry against it.
// `fuel.field-burn-noise` → `fuel.fieldBurnNoise` (track each): the retired `burn-factor-noise`'s per-role statistic (a
// lap's log burn around its own session's centre for that driver), pooled over the session's AI roles as the
// lap-count-weighted mean of the roles' log scatters; `fuel.driver-burn-noise` → `fuel.driverBurnNoiseFactor` (driver
// each): the role's scatter ÷ the field's session value. burn-factor's observation variance reads `driverBurnNoise`
// (field × factor). `fuel.base.noise` and the SC / VSC scatters are unchanged. The measurement, recovery and ported
// per-role tests are in `estimators.test.ts`.
import type { Estimator } from '@pitwall/engine/readers';
import { FUEL_ESTIMATORS } from '../../src/fuel/estimators.ts';
import { driverBurnNoise } from '../../src/fuel/burn-noise.ts';
import { describeNoiseFamily } from '../tyre-pace/noise-family.ts';
import { NOISE_KEY, RETIRED_BURN_NOISE } from './support.ts';

describeNoiseFamily({
  unit: 'fuel',
  retired: RETIRED_BURN_NOISE,
  field: { key: NOISE_KEY.fieldBurn, estimator: 'fuel.field-burn-noise', unit: 'dimensionless', range: [0, 0.5], declared: { value: 0.25, spread: 0.125 } },
  driver: { key: NOISE_KEY.driverBurn, estimator: 'fuel.driver-burn-noise', zeroPoint: 'ai-burn-noise-1' },
  teaches: ['practice', 'race'],
  estimators: () => FUEL_ESTIMATORS as readonly Estimator<unknown>[],
  noiseOf: driverBurnNoise,
});

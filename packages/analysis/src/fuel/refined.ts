// `fuel`'s refinement (race model Plan 1 F8, Plan 2 E14 on M8; C43, C62a): per estimator M8's round calculator
// (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this session; live tags the estimator table's row),
// and `fuel-refined`, the one owner of the unit's refined values: the union of the nine `refined:<id>` outputs (M8's
// `unitRefinedCalculator`); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { FUEL_ESTIMATORS } from './estimators.ts';

/** Per profile, `fuel`'s refined value of each of its entries. */
export type FuelRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const FUEL_REFINED = 'fuel-refined';

/**
 * The live tags each refined calculator reruns on and reads (C41): the estimator table's row, the laps, and the weather
 * records `dryLap` reads (R19).
 */
export const FUEL_LIVE: readonly ChangeTrigger[] = ['laps', 'weather'];

const estimator = (id: string): Estimator<unknown> => {
  const e = FUEL_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`fuel: no estimator ${id}`);
  return e;
};

const round = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));
const refined = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => refinedCalculator(estimator(id), { live: FUEL_LIVE });

// each by name: the package's generic tests and registries collect named calculator exports
export const fuelBaseNoiseRoundCalculator = round('fuel.base-noise');
export const fuelBaseNoiseRefinedCalculator = refined('fuel.base-noise');
export const fuelScNoiseRoundCalculator = round('fuel.sc-noise');
export const fuelScNoiseRefinedCalculator = refined('fuel.sc-noise');
export const fuelVscNoiseRoundCalculator = round('fuel.vsc-noise');
export const fuelVscNoiseRefinedCalculator = refined('fuel.vsc-noise');
export const fuelFieldBurnNoiseRoundCalculator = round('fuel.field-burn-noise');
export const fuelFieldBurnNoiseRefinedCalculator = refined('fuel.field-burn-noise');
export const fuelDriverBurnNoiseRoundCalculator = round('fuel.driver-burn-noise');
export const fuelDriverBurnNoiseRefinedCalculator = refined('fuel.driver-burn-noise');
export const fuelBaseRoundCalculator = round('fuel.base');
export const fuelBaseRefinedCalculator = refined('fuel.base');
export const fuelScBurnRoundCalculator = round('fuel.sc-burn');
export const fuelScBurnRefinedCalculator = refined('fuel.sc-burn');
export const fuelVscBurnRoundCalculator = round('fuel.vsc-burn');
export const fuelVscBurnRefinedCalculator = refined('fuel.vsc-burn');
export const fuelBurnFactorRoundCalculator = round('fuel.burn-factor');
export const fuelBurnFactorRefinedCalculator = refined('fuel.burn-factor');

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const FUEL_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  fuelBaseNoiseRoundCalculator,
  fuelBaseNoiseRefinedCalculator,
  fuelScNoiseRoundCalculator,
  fuelScNoiseRefinedCalculator,
  fuelVscNoiseRoundCalculator,
  fuelVscNoiseRefinedCalculator,
  fuelFieldBurnNoiseRoundCalculator,
  fuelFieldBurnNoiseRefinedCalculator,
  fuelDriverBurnNoiseRoundCalculator,
  fuelDriverBurnNoiseRefinedCalculator,
  fuelBaseRoundCalculator,
  fuelBaseRefinedCalculator,
  fuelScBurnRoundCalculator,
  fuelScBurnRefinedCalculator,
  fuelVscBurnRoundCalculator,
  fuelVscBurnRefinedCalculator,
  fuelBurnFactorRoundCalculator,
  fuelBurnFactorRefinedCalculator,
];

export const fuelRefinedCalculator: QuickCalculator<Known<DeepReadonly<FuelRefined>>> = unitRefinedCalculator<FuelRefined>(FUEL_REFINED, FUEL_ESTIMATORS);

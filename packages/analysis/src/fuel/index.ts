// `fuel` (spec 5.2): publishes the per-car topic `fuel.car`. An owner unit of the race model's entries (race model Plan 1
// F8, Plan 2 E14): its entries (`entries.ts`), its eight estimators (`estimators.ts`) and its refined output (`refined.ts`).
import type { CarId, FuelState } from '@pitwall/domain';

export type { FuelState } from '@pitwall/domain';
export * from './behaviour.ts';

/** The calculator id. */
export const FUEL = 'fuel';

/** The output: the topic's value per car; the binding's `select` picks `params.carId`. */
export type FuelOutput = Record<CarId, FuelState>;
export * from './config.ts';
export * from './entries.ts';
export * from './estimators.ts';
export * from './refined.ts';

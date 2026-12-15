// `tyre-model` (SP4.3c spec §5.2, O1; simulator switch Task G): per car, compound and corner the tyre terms every planner
// and forecast reads, on the race model's values. A calculator: no topic (C42). (The old per-type modules, `types/`, and
// their config sections went in Task Y: no reader since Task G.)
export * from './behaviour.ts';
export * from './config.ts';
export { tyreModelAsOf, tyreModelCalculator, tyreModelFitCalculator } from './calculator.ts';
export { TYRE_MODEL, TYRE_MODEL_FIT } from './id.ts';
export type { TyreModelFitCar, TyreModelFitOutput } from './model.ts';
export { wearFactorKey } from './model.ts';
export { TYRE_MODEL_PROFILES } from './profiles.ts';
export { setRateOf } from './set-rate.ts';
export { worstWearRate } from './worst.ts';
export type { TyreModelOutput } from '@pitwall/domain';

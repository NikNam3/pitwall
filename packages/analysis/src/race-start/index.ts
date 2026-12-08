// `race-start` (race model run5 revision §2.1, R82): the standing start's extra time on race laps 1 and 2, an owner unit
// of the race model's entries (estimators, a round calculator and a refined calculator, as `tyre-warmup`; C42: no
// topic, no insight). Supervisor pre-step: the unit's id only; FIXRUN5's worker adds its entries (`entries.ts`, then
// `pnpm gen:entries`), estimators and refined output here and exports them.

/** The unit id (C80: the folder's kebab-case name; its entries' `owner`). */
export const RACE_START = 'race-start';

export * from './stubs.ts';

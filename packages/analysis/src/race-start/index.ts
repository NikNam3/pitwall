// `race-start` (race model run5 revision §2.1, R82): the standing start's extra time on race laps 1 and 2, an owner unit
// of the race model's entries: its entries (`entries.ts`), its estimators (`estimators.ts`) and its refined output
// (`refined.ts`), as `tyre-warmup`'s; C42: a calculator unit, no topic, no insight.

/** The unit id (C80: the folder's kebab-case name; its entries' `owner`). */
export const RACE_START = 'race-start';

export * from './entries.ts';
export * from './estimators.ts';
export * from './refined.ts';

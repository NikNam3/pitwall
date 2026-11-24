// What `stop-cost` does per situation (contract C43, C44): one row per kind of every sub-machine it reads. The machine
// decided who drives a car; the row says which driver role's profile (C62c) the stop's stationary time and release gap
// come from.
import type { BehaviourTable } from '../shared/behaviour.ts';

/** What a car-driver span says about a stop's cost: the driver role whose profile it reads (C62c). */
export type StopCostEffect = { role: 'aiDriver' | 'humanDriver' };

export const STOP_COST_BEHAVIOUR: BehaviourTable<StopCostEffect> = {
  'car-driver': { ai: { role: 'aiDriver' }, human: { role: 'humanDriver' } },
};

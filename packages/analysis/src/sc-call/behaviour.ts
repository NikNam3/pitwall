// What `sc-call` does per situation (contract C14, C43, C44; SP4.3b spec §9.3, SP4.2 spec 3.3): one row per kind of
// every sub-machine its job reads, its own and those of `strategy`'s input (`car-status` included). The machine decided
// the situation; `prepare` only looks up the rows of the spans open now, per our car. The 4.2 `weekend-phase` rows are
// kept.
import type { BehaviourTable } from '../shared/behaviour.ts';

/**
 * `call`: green running: three blocks, SC and VSC each forced from now and GREEN (SP4.3d spec §6.3);
 * `realCondition`: a neutralisation is out: its block only, scored on it as it is;
 * `notApplicable`: no block (C14: outside the race phase; before the start; the race stopped or over; the car in the
 * pit lane, no longer competing or done with its race). `notApplicable` wins over `realCondition`, which wins over
 * `call`.
 */
export type ScCallEffect = 'call' | 'realCondition' | 'notApplicable';

export const SC_CALL_BEHAVIOUR: BehaviourTable<ScCallEffect> = {
  'weekend-phase': { practice: 'notApplicable', qualifying: 'notApplicable', race: 'call', none: 'notApplicable' },
  'session-phase-race': {
    // before the start: no stop to call yet (spec §6.3)
    grid: 'notApplicable',
    formation: 'notApplicable',
    startLights: 'notApplicable',
    racing: 'call',
    neutralised: 'realCondition',
    suspended: 'notApplicable',
    finished: 'notApplicable',
    postSession: 'notApplicable',
  },
  'car-status': { competing: 'call', retired: 'notApplicable', disqualified: 'notApplicable', absent: 'notApplicable' },
  'car-activity-race': {
    racingLap: 'call',
    inLap: 'call',
    // in the pit lane: no box-or-stay-out choice left (spec §9.3)
    boxStop: 'notApplicable',
    servingPenalty: 'notApplicable',
    outLap: 'call',
    finished: 'notApplicable',
    coolDown: 'notApplicable',
    notCompeting: 'notApplicable',
  },
  // the driver changes the stop's length (the starting point's `human`), never the call
  'car-driver': { ai: 'call', human: 'call' },
  // read by `driver-noise` inside the starting point (its time-loss exclusion), never whether the call is made; the
  // pit lane's row is `car-activity-race`'s
  'car-location': { track: 'call', pitLane: 'call', garage: 'call' },
  // the race model's refined values read `mistakes`, which reads the zones' flags (simulator switch)
  'zone-flags': { noFlag: 'call', green: 'call', blue: 'call', yellow: 'call', unknown: 'call' },
  // the rule is the DP's (`owesSecondCompound`), never whether the call is made
  'compound-rule': { required: 'call', waived: 'call' },
};

/** The rows of one car combined: `notApplicable` over `realCondition` over `call`. */
export function effectOf(rows: readonly ScCallEffect[]): ScCallEffect {
  if (rows.includes('notApplicable')) return 'notApplicable';
  return rows.includes('realCondition') ? 'realCondition' : 'call';
}

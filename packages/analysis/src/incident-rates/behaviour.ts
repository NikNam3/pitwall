// What `incident-rates` does per situation (contract C26, C43, C44): one row per kind of every sub-machine its own
// measure reads (the retirement estimator's live tags: car status, the race's session phase). M8's refine path covers
// the machines it reads itself (`REFINE_BEHAVIOUR`).
import type { MachineId } from '@pitwall/domain';
import type { BehaviourTable } from '../shared/behaviour.ts';

/** What a span says about a retirement count. */
export type IncidentRatesEffect = {
  /** A car-status span that, confirmed and opening before the chequered flag, is one retirement of the role driving then. */
  retirement?: boolean;
  /** A race session phase whose opening is the chequered flag: a retired span opening at or after it is no retirement. */
  finish?: boolean;
};

const NONE: IncidentRatesEffect = {};

export const INCIDENT_RATES_BEHAVIOUR: BehaviourTable<IncidentRatesEffect> = {
  'car-status': { competing: NONE, retired: { retirement: true }, disqualified: NONE, absent: NONE },
  'session-phase-race': { grid: NONE, formation: NONE, startLights: NONE, racing: NONE, neutralised: NONE, suspended: NONE, finished: { finish: true }, postSession: NONE },
};

/** The row of `machine`'s span kind `kind`; a kind without a row is a bug in the table (C3): it throws. */
export function rowOf(machine: MachineId, kind: string): IncidentRatesEffect {
  const byKind = INCIDENT_RATES_BEHAVIOUR[machine];
  if (byKind === undefined || !Object.hasOwn(byKind, kind)) throw new Error(`incident-rates behaviour table: no row for ${machine} ${kind}`);
  return byKind[kind] as IncidentRatesEffect;
}

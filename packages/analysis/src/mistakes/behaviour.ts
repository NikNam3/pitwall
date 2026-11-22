// What `mistakes` does per situation (contract C43, C44): one row per kind of every sub-machine it reads. The machine
// decided the situation; the calculator only looks up the row of each span covering a mini-sector's frames (C26): a
// closed one of the projection (confirmed only, C18) or an open one of the situation (C20).
import type { BehaviourTable } from '../shared/behaviour.ts';

/**
 * What a span covering a mini-sector does to it: `measured`, nothing; `neutralised`, its loss is `neutralised` (an SC,
 * VSC or red flag of the session, a yellow in its marshal zone); `excluded`, it has no entry (no racing pace: a pit
 * visit, a garage spell, a car out of the race, the session before the start or after the flag).
 */
export type MistakesRow = { segment: 'measured' | 'neutralised' | 'excluded' };

const MEASURED: MistakesRow = { segment: 'measured' };
const NEUTRALISED: MistakesRow = { segment: 'neutralised' };
const EXCLUDED: MistakesRow = { segment: 'excluded' };

export const MISTAKES_BEHAVIOUR: BehaviourTable<MistakesRow> = {
  'session-phase-race': {
    grid: EXCLUDED,
    formation: EXCLUDED,
    startLights: EXCLUDED,
    racing: MEASURED,
    neutralised: NEUTRALISED,
    suspended: NEUTRALISED,
    finished: EXCLUDED,
    postSession: EXCLUDED,
  },
  'car-location': { garage: EXCLUDED, pitLane: EXCLUDED, track: MEASURED },
  'car-status': { competing: MEASURED, retired: EXCLUDED, disqualified: EXCLUDED, absent: EXCLUDED },
  // only the segments of the zone the flag is in (`zoneOf`)
  'zone-flags': { noFlag: MEASURED, green: MEASURED, blue: MEASURED, yellow: NEUTRALISED, unknown: MEASURED },
};

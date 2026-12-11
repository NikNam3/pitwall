// `race-hazard` (SP4.3b spec §5.2; simulator switch Task H): the scheduled run of its form on the profiles
// (`raceHazardFromProfiles`, the refined rates of the track role's profile over the track file's shape) at the current
// frame, on the refined outputs' `live` values. A quick calculator (C31) on change only (C41): a new leader lap, a race
// session-phase span opened, closed or given a stage, a change of the session's game settings (the lobby's SC setting),
// or another run snapshot in force (a snapshot-chosen decision, C62a).
import type { RaceHazard } from '@pitwall/domain';
import { asOfNow, type Dependency, type EngineView, type QuickCalculator } from '@pitwall/engine/readers';
import { GAPS } from '../gaps/index.ts';
import { HAZARD_REFINED_READS, raceHazardFromProfiles } from './from-profiles.ts';
import { RACE_HAZARD } from './id.ts';

/**
 * `session`: totalLaps, the lobby setting and the race-length setting; `laps`: the leader's lap at a neutralisation's
 * start and end; `gaps`: the leader's progress now (SP4.3c Task 6); `decisions`: the profiles in force (C39); the refined
 * outputs its values come from (`HAZARD_REFINED_READS`). `view.track` is fixed for the run (C62b).
 */
const READS: Dependency[] = [
  'session',
  'spans:session-phase-race',
  'spans:weekend-phase',
  'laps',
  { calculator: GAPS },
  'decisions',
  ...HAZARD_REFINED_READS.map((calculator) => ({ calculator })),
];

export const raceHazardCalculator: QuickCalculator<RaceHazard> = {
  id: RACE_HAZARD,
  kind: 'quick',
  reads: READS,
  cadence: { onChange: ['leaderLap', 'spans:session-phase-race', 'sessionSettings', 'profiles'] },
  compute: (view: EngineView): RaceHazard => raceHazardFromProfiles(asOfNow(view), 'live'),
};

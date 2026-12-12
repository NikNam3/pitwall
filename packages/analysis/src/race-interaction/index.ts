// `race-interaction` (SP4.3a spec 5.4): per difficulty band its episode and pass counts, the DRS pass factor and straight
// gain, the minimum following gap, the time the car ahead loses while held, the rejoin push-back and dirty air. A pair's
// pass curve is the profiles' (`passCurveFromProfiles`, simulator switch Task H). A calculator: no topic. The calculator
// itself is exported from the package index (`calculator.ts`).
import type { RaceInteraction } from '@pitwall/domain';

export { RACE_INTERACTION_BEHAVIOUR, type RaceInteractionEffect } from './behaviour.ts';
export * from './config.ts';
export { raceInteractionAsOf } from './asof.ts';
export { excludedLap, followingEpisodes, type EpisodeZone, type FollowingEpisode, type LapFilterCtx } from './episodes.ts';
export { passChance, sessionCurve, type PassContext } from './pass-chance.ts';

/** The calculator id. */
export const RACE_INTERACTION = 'race-interaction';

/** The output: the interaction parameters of the track and session. */
export type RaceInteractionOutput = RaceInteraction;
export * from './entries.ts';
export { PASS_DIFFICULTY, RACE_INTERACTION_ESTIMATORS, RACE_INTERACTION_LIVE, RACECRAFT, type RaceInteractionLive } from './estimators.ts';
export * from './refined.ts';
export { RACE_INTERACTION_ZONES, raceInteractionZonesCalculator, type RaceInteractionZones } from './zones-calculator.ts';

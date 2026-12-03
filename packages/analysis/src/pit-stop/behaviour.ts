// `pit-stop`'s behaviour table (contract C44): every kind of the sub-machine its estimators' live path reads
// (`spans:car-activity-race`, `PIT_STOP_LIVE`) → whether its spans are the stops `stopClasses` classifies. Only a box
// stop is one (L1's `stopClasses`: a stop's stationary time, its double stacks); a served penalty is classified by
// `stopClasses` from the pit stop itself and never teaches a routine stop (R41, R52).
import { carActivityRaceSpans } from '@pitwall/domain';
import type { BehaviourTable } from '../shared/behaviour.ts';

/** What a car-activity-race kind means to the estimators' statistic: its spans are box stops `stopClasses` reads. */
export type PitStopEffect = { readonly boxStop: boolean };

const STOP: PitStopEffect = { boxStop: true };
const NONE: PitStopEffect = { boxStop: false };

export const PIT_STOP_BEHAVIOUR: BehaviourTable<PitStopEffect> = {
  [carActivityRaceSpans.machine]: {
    racingLap: NONE,
    inLap: NONE,
    boxStop: STOP,
    servingPenalty: NONE,
    outLap: NONE,
    finished: NONE,
    coolDown: NONE,
    notCompeting: NONE,
  },
};

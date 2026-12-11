// `pit-losses` (spec 5): publishes `pitLosses.track`: per condition the player car's stop (`stop-cost`'s) with the lane
// value's source, and this session's observed stops (`pit-loss`'s).
import type { PitLosses } from '@pitwall/domain';

export type { PitLosses } from '@pitwall/domain';

/** The analysis id. */
export const PIT_LOSSES = 'pit-losses';

/** The output: the topic's value. */
export type PitLossesOutput = PitLosses;

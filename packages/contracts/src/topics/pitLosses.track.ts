// Per condition the player car's stop (its driver role's lane loss, in-lap share and mean stationary time, `stop-cost`'s;
// the lane value's source) and this session's observed stops, for the pit-loss table (spec 4.3, 5; simulator switch
// Task F, review B17).
import type { PitLosses } from '@pitwall/domain';
import { defineTopic, type NoParams } from '../topic-def.ts';

export default defineTopic<NoParams, PitLosses>({ owner: 'pit-losses', mode: 'state', maxHz: 1 });

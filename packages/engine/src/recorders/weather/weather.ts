// The weather recorder (contract C8, C10, C11, C12, C26, C29; race model Plan 2 Task W1, review C4): a step-3 recorder
// appending a `WeatherRecord` to `weather` at the first frame, at every frame the live state's current weather, track
// temperature or air temperature changes, and at the frame the race's formation span closes on (the first frame after
// it): C29 hides a record describing a frame inside formation, so without that one a race whose weather never changes
// would show none. One record per frame at most. The values are the live state's, which step 1 writes from the Session
// packet (C8; weather is a value, C12); session-wide, so realism hides none of them. Its own open state is the last
// recorded values; a flashback restores it with every open state (C27).
import { known } from '@pitwall/domain/known';
import type { Weather } from '@pitwall/domain/session';
import type { Recorder } from '../../step/types.ts';

/** The three values a record holds, as last recorded. */
type Recorded = { weather: Weather; trackTempC: number; airTempC: number };

/** The weather recorder's own open state (C10): the values of its last record; `undefined` before the first. */
export type WeatherOwn = { last: Recorded | undefined };

/** The span whose close re-records the weather: the race's formation lap (C29's hiding span). */
const FORMATION = { machine: 'session-phase-race', kind: 'formation' } as const;

const same = (a: Recorded, b: Recorded): boolean => a.weather === b.weather && a.trackTempC === b.trackTempC && a.airTempC === b.airTempC;

export const weatherRecorder: Recorder<WeatherOwn> = {
  id: 'weather',
  init: () => ({ last: undefined }),
  apply(input, own, log, out) {
    const { weather, trackTempC, airTempC } = input.live.session;
    const now: Recorded = { weather, trackTempC, airTempC };
    const formationClosed = (input.closed?.[FORMATION.machine] ?? []).some((s) => s.kind === FORMATION.kind);
    if (own.last !== undefined && same(own.last, now) && !formationClosed) return own;
    const { at, frameNumber } = input;
    log.append('weather', { frame: frameNumber, at, weather: known(weather, at), trackTempC: known(trackTempC, at), airTempC: known(airTempC, at) });
    out.changed.add('weather');
    return { last: now };
  },
};

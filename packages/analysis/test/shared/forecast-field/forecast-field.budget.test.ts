// `forecast-field`'s budget (SP4.3a spec 10, plan Task 16 row 7): one build of the starting point stays under 2 ms on
// the long-race builder (70 laps, 20 cars) at the leader's lap 70, where the projection is largest. The build is
// `buildStartingPoint` without lap progress (the as-of placement, as the scoreboard builds about 280 a job); the units'
// outputs are computed outside the timing (each unit has its own budget). Best of warm passes (docs/testing.md 6).
import { asOfNow } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { buildStartingPoint } from '../../../src/shared/forecast-field/index.ts';
import { longRace } from '../../../../../test-support/builders/long-race.ts';
import { withDeclaredProfiles } from '../../../../../test-support/builders/declared-profiles.ts';
import { withGameSets } from '../../tyre-model/support.ts';
import { GENERATED_TRACK_ID, materialised, plainNoise, TRACK, upstreamOf } from './support.ts';

const WARM = 5;
const PASSES = 25;
const TARGET_MS = 2;

describe('forecast-field budget', () => {
  it(`budget: one build under ${TARGET_MS} ms on the long race at lap 70`, () => {
    const race = longRace();
    const frame = race.framesOfLap(70)[0]!;
    // ported in the simulator switch (Task D; R92): the empty run snapshot, so the build carries its race model; the
    // cars' current sets (`setsNow`, the game's: the builder's cars hold none), as a live race's view carries them; on
    // Zandvoort, the track of `TRACK` (its role profile names its committed file)
    const v = race.viewAt(frame);
    const onTrack = { ...v, live: { ...v.live, session: { ...v.live.session, trackId: GENERATED_TRACK_ID } }, track: TRACK };
    const view = materialised(asOfNow(withDeclaredProfiles(withGameSets(onTrack))));
    const outputs = upstreamOf(view, plainNoise(race.cars, [], view.at));
    const sp = buildStartingPoint(view, outputs);
    expect(sp.known).toBe(true);
    expect(sp.known && sp.value.model, 'the build carries its race model').toBeTruthy();
    for (let k = 0; k < WARM; k++) buildStartingPoint(view, outputs);
    let best = Infinity;
    for (let k = 0; k < PASSES; k++) {
      const start = performance.now();
      buildStartingPoint(view, outputs);
      best = Math.min(best, performance.now() - start);
    }
    console.info(`[forecast-field budget] ${best.toFixed(3)} ms per build at lap 70 (${race.cars} cars), target ${TARGET_MS} ms`);
    expect(best).toBeLessThan(TARGET_MS);
  });
});

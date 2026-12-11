// The as-of refinement's speed target (simulator switch Task Q; reviews A13, N4): the whole `REFINED_AS_OF` set as of
// one frame costs at most twice the live calculators' pass from scratch on the same view (Task I: the refined
// calculators are incremental, so the as-of form of one frame is `init` over the cut projection then `output`, the
// computation a live calculator runs from scratch, as a newly needed one does, C49; folding frame by frame is
// `runAsOfSeries`'s). The view is snapshot-sized (A13): lap 50 of the long race (20 cars), every role profile of its
// declared run snapshot with every key (`withDeclaredProfiles`), each value with sensitivities to its reads and its
// parent (`withSensitivities`), two full basis sessions. Each figure is the best of several warm passes, so machine load
// cannot flake it (docs/testing.md 6); no fixed ms figure. The timer is in this test only.
import type { FrameNumber } from '@pitwall/domain';
import { asOfNow, runAsOf } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { REFINED_AS_OF } from '../../../src/shared/refine/as-of.ts';
import { COVERED, liveOrder, livePass, longRaceView, race, withSensitivities } from './as-of-support.ts';

const PASSES = 3;
/** The as-of pass costs at most this many live passes (review N4). */
const FACTOR = 2;

const ORDER = liveOrder(COVERED);

const best = (run: () => void): number => {
  run(); // warm
  let min = Infinity;
  for (let k = 0; k < PASSES; k++) {
    const start = performance.now();
    run();
    min = Math.min(min, performance.now() - start);
  }
  return min;
};

describe('the as-of refinement budget (N4)', () => {
  it(`budget: the whole set as of one frame at lap 50 of the long race, snapshot-sized, at most ${FACTOR}× the live calculators' pass from scratch on the same view`, () => {
    const frame = race.framesOfLap(50)[1] as FrameNumber;
    const view = withSensitivities(longRaceView(frame, { from: (frame - 1) as FrameNumber }));
    expect(view.profiles.known && Object.keys(view.profiles.value.values).length).toBeGreaterThanOrEqual(20);
    expect(view.basis?.sessions.length).toBe(2);
    // quick ones compute, incremental ones `init` over the projection then `output` (`livePass`)
    const liveMs = best(() => livePass(ORDER, view));
    const asOfMs = best(() => runAsOf(REFINED_AS_OF, asOfNow(view)));
    console.info(`[refined as-of budget] ${REFINED_AS_OF.length} units: as of ${asOfMs.toFixed(1)} ms, live pass from scratch ${liveMs.toFixed(1)} ms (target ≤ ${FACTOR}×)`);
    expect(asOfMs).toBeLessThanOrEqual(FACTOR * liveMs);
  }, 300_000);
});

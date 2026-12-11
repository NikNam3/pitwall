// The as-of refinement's speed target (simulator switch Task Q; reviews A13, N4): the whole `REFINED_AS_OF` set as of
// one frame costs at most twice the live calculators' pass on the same view. The view is snapshot-sized (A13): lap 50 of
// the long race (20 cars), every role profile of its declared run snapshot with every key (`withDeclaredProfiles`), each
// value with sensitivities to its reads and its parent (`withSensitivities`), two full basis sessions. The live pass is
// a run's: every quick calculator computed on the view, every incremental one folding the frame's delta into its
// accumulator of the frame before (C31.1). Each figure is the best of several warm passes, so machine load cannot flake
// it (docs/testing.md 6); no fixed ms figure. The timer is in this test only.
import type { FrameNumber } from '@pitwall/domain';
import { asOfNow, runAsOf, type Calculator, type CalculatorId, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { REFINED_AS_OF } from '../../../src/shared/refine/as-of.ts';
import { COVERED, liveOrder, longRaceView, race, withSensitivities } from './as-of-support.ts';

const PASSES = 3;
/** The as-of pass costs at most this many live passes (review N4). */
const FACTOR = 2;

const ORDER = liveOrder(COVERED);

const best = (prepare: () => () => void): number => {
  prepare()(); // warm
  let min = Infinity;
  for (let k = 0; k < PASSES; k++) {
    const run = prepare();
    const start = performance.now();
    run();
    min = Math.min(min, performance.now() - start);
  }
  return min;
};

/** The live calculators' pass a run makes on `view` (`before` its frame before): quick ones compute, incremental ones fold the delta into their accumulator of `before`. */
const livePassOf = (order: readonly Calculator[], before: EngineView, view: EngineView) => () => {
  // the accumulators of the frame before, built outside the timed part
  const accs = new Map<CalculatorId, unknown>();
  for (const calc of order) if (calc.kind === 'incremental') accs.set(calc.id, calc.init(before));
  return () => {
    const outputs = new Map<CalculatorId, unknown>();
    for (const calc of order) {
      const v = { ...view, outputs };
      outputs.set(calc.id, calc.kind === 'quick' ? calc.compute(v) : calc.output(calc.update(accs.get(calc.id), view.delta, v), v));
    }
  };
};

describe('the as-of refinement budget (N4)', () => {
  it(`budget: the whole set as of one frame at lap 50 of the long race, snapshot-sized, at most ${FACTOR}× the live calculators' pass on the same view`, () => {
    const frame = race.framesOfLap(50)[1] as FrameNumber;
    const view = withSensitivities(longRaceView(frame, { from: (frame - 1) as FrameNumber }));
    const before = withSensitivities(longRaceView((frame - 1) as FrameNumber));
    expect(view.profiles.known && Object.keys(view.profiles.value.values).length).toBeGreaterThanOrEqual(20);
    expect(view.basis?.sessions.length).toBe(2);
    const liveMs = best(livePassOf(ORDER, before, view));
    const asOfMs = best(() => () => runAsOf(REFINED_AS_OF, asOfNow(view)));
    console.info(`[refined as-of budget] ${REFINED_AS_OF.length} units: as of ${asOfMs.toFixed(1)} ms, live pass ${liveMs.toFixed(1)} ms (target ≤ ${FACTOR}×)`);
    expect(asOfMs).toBeLessThanOrEqual(FACTOR * liveMs);
  }, 300_000);
});

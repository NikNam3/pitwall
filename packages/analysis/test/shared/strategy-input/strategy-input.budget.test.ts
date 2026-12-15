// The strategy input's speed and size on a snapshot-sized race (simulator switch Task D; reviews A13, B11; spec §8.1;
// C51): `strategy`'s job prepare (the shared strategy input, its starting point with the race model, its points, roles,
// context and the draw's inputs) at most 20 ms; the structured clone the job's worker gets at most 12 ms (5 ms until
// 2026-12-15: the chained draw's inputs, ~640 KiB, clone in ~9.5 ms; a copy once per job trigger, user) and 4 MB. The
// view is snapshot-sized (A13): lap 50 of the long race (20 cars), every role profile of its declared run snapshot with
// every key, each value with sensitivities to its reads and its parent (`withSensitivities`), two basis sessions; its
// outputs hold the live refined and round calculators' (`REFINED_AS_OF`), as a run's scheduler does. Each figure is the
// best of several warm passes (docs/testing.md 6); the timer is in this test only.
import { serialize } from 'node:v8';
import type { FrameNumber } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { STRATEGY_JOB } from '../../../src/strategy/index.ts';
import { longRaceView, race, withSensitivities } from '../refine/as-of-support.ts';
import { refinedOutputsOf } from './model-support.ts';

const WARM = 2;
const PASSES = 7;
const PREPARE_MS = 20;
const CLONE_MS = 12;
const CLONE_BYTES = 4 * 1024 * 1024;

const best = (run: () => unknown): number => {
  for (let k = 0; k < WARM; k++) run();
  let min = Infinity;
  for (let k = 0; k < PASSES; k++) {
    const start = performance.now();
    run();
    min = Math.min(min, performance.now() - start);
  }
  return min;
};

describe('the strategy input budget (A13, B11)', () => {
  it(`budget: prepare ≤ ${PREPARE_MS} ms; its structured clone ≤ ${CLONE_MS} ms and ≤ 4 MB, at lap 50 of the long race, snapshot-sized`, () => {
    const frame = race.framesOfLap(50)[1] as FrameNumber;
    // the cars' current sets (the game's: the builder's cars hold none), as a live race's view carries them, before the
    // run snapshot is declared (its association names their compounds)
    const base = withSensitivities(longRaceView(frame, { gameSets: true }));
    const view: EngineView = { ...base, outputs: new Map([...base.outputs, ...refinedOutputsOf(base)]) };
    const input = STRATEGY_JOB.prepare(view);
    expect(input.start.known, input.start.known ? '' : input.start.reason).toBe(true);
    expect(input.start.known && input.start.value.model, 'the input carries its race model').toBeTruthy();
    expect(input.start.known && input.start.value.profileDraws, "the draw's inputs").toBeTruthy();
    const prepareMs = best(() => STRATEGY_JOB.prepare(view));
    const cloneMs = best(() => structuredClone(input));
    const bytes = serialize(input).byteLength;
    console.info(`[strategy-input budget] prepare ${prepareMs.toFixed(2)} ms (≤ ${PREPARE_MS}), clone ${cloneMs.toFixed(2)} ms (≤ ${CLONE_MS}), ${(bytes / 1024).toFixed(0)} KiB (≤ 4096)`);
    expect(prepareMs).toBeLessThanOrEqual(PREPARE_MS);
    expect(cloneMs).toBeLessThanOrEqual(CLONE_MS);
    expect(bytes).toBeLessThanOrEqual(CLONE_BYTES);
  }, 300_000);
});

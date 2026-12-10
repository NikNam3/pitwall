// `neutralisedLapMs` and `mixedLapMs` (race model run5 revision §2.2, R83; math §2.1; C43): a neutralised lap replaces
// the lap formula. Under SC the queue's leader laps at `T_s · scPaceFactor`; a car behind laps at `T_s · scDeltaFactor`
// until it reaches its slot (`scQueueGapMs` behind the car ahead), then at the queue's pace; under VSC every car laps at
// `T_s · vscPaceFactor`. A partly neutralised lap mixes the green formula and the neutralised lap by their time shares.
// The values are this test's own numbers (research defaults appear nowhere as a correct output).
import { describe, expect, it } from 'vitest';
import { mixedLapMs, neutralisedLapMs, type NeutralisedValues, type QueueState } from '../../../src/shared/neutralised-lap/index.ts';

const T_S = 92_000;
const V: NeutralisedValues = { baseMs: T_S, scPaceFactor: 1.35, scDeltaFactor: 1.08, scQueueGapMs: 900, vscPaceFactor: 1.22 };

const LEADER: QueueState = { gapAheadMs: null, inQueue: true };
const queued = (gapAheadMs: number): QueueState => ({ gapAheadMs, inQueue: true });
const behind = (gapAheadMs: number): QueueState => ({ gapAheadMs, inQueue: false });

/** How much a car closing the whole lap at the delta pace gains on a car at the queue's pace in one lap (ms). */
const CLOSABLE = T_S * (V.scPaceFactor - V.scDeltaFactor);

const within = (actual: number, expected: number, tol = 1e-6): void => {
  expect(Math.abs(actual - expected), `${actual} against ${expected}`).toBeLessThanOrEqual(tol);
};

describe('neutralisedLapMs under VSC: every car at T_s · vscPaceFactor', () => {
  it('the leader, a queued car and a car far behind lap alike', () => {
    for (const q of [LEADER, queued(800), behind(600), behind(45_000)]) within(neutralisedLapMs(V, 'vsc', q), T_S * V.vscPaceFactor);
  });

  it('it scales with T_s and the factor alone', () => {
    within(neutralisedLapMs({ ...V, baseMs: 2 * T_S }, 'vsc', behind(10_000)), 2 * T_S * V.vscPaceFactor);
    within(neutralisedLapMs({ ...V, vscPaceFactor: 1.4 }, 'vsc', LEADER), T_S * 1.4);
    // the SC values never act on a VSC lap
    within(neutralisedLapMs({ ...V, scPaceFactor: 1.9, scDeltaFactor: 1.01, scQueueGapMs: 100 }, 'vsc', behind(10_000)), T_S * V.vscPaceFactor);
  });
});

describe('neutralisedLapMs under SC: the queue', () => {
  it('the queue’s leader (no car ahead) laps at T_s · scPaceFactor', () => {
    within(neutralisedLapMs(V, 'sc', LEADER), T_S * V.scPaceFactor);
    within(neutralisedLapMs(V, 'sc', { gapAheadMs: null, inQueue: false }), T_S * V.scPaceFactor);
  });

  it('a car in the queue laps at the queue’s pace, whatever its gap', () => {
    for (const gap of [300, 900, 1_400]) within(neutralisedLapMs(V, 'sc', queued(gap)), T_S * V.scPaceFactor);
  });

  it('a car behind already at its slot (gap at most scQueueGapMs) laps at the queue’s pace', () => {
    for (const gap of [0, 500, V.scQueueGapMs]) within(neutralisedLapMs(V, 'sc', behind(gap)), T_S * V.scPaceFactor);
  });

  it('a car too far behind to reach its slot this lap closes the whole lap: T_s · scDeltaFactor', () => {
    for (const gap of [V.scQueueGapMs + 2 * CLOSABLE, 60_000, 120_000]) within(neutralisedLapMs(V, 'sc', behind(gap)), T_S * V.scDeltaFactor);
  });

  it('a car reaching its slot during the lap: between the delta lap and the queue’s lap, the shorter the further it had to close', () => {
    const gaps = Array.from({ length: 41 }, (_, i) => V.scQueueGapMs + (i * CLOSABLE) / 40);
    const laps = gaps.map((g) => neutralisedLapMs(V, 'sc', behind(g)));
    for (const [i, ms] of laps.entries()) {
      expect(ms, `gap ${gaps[i]}`).toBeGreaterThanOrEqual(T_S * V.scDeltaFactor - 1e-6);
      expect(ms, `gap ${gaps[i]}`).toBeLessThanOrEqual(T_S * V.scPaceFactor + 1e-6);
      if (i > 0) expect(ms, `gap ${gaps[i]} after ${gaps[i - 1]}`).toBeLessThanOrEqual(laps[i - 1]! + 1e-6);
    }
    // strictly inside for a gap half way
    const mid = neutralisedLapMs(V, 'sc', behind(V.scQueueGapMs + CLOSABLE / 2));
    expect(mid).toBeGreaterThan(T_S * V.scDeltaFactor + 1);
    expect(mid).toBeLessThan(T_S * V.scPaceFactor - 1);
  });

  it('continuous in the gap: no jump at the slot, none where closing fills the lap', () => {
    for (let g = 0; g <= V.scQueueGapMs + 2 * CLOSABLE; g += 250) {
      const a = neutralisedLapMs(V, 'sc', behind(g));
      const b = neutralisedLapMs(V, 'sc', behind(g + 1));
      expect(Math.abs(b - a), `gap ${g} → ${g + 1}`).toBeLessThanOrEqual(5);
    }
  });

  it('the queue gap sets the slot: a larger scQueueGapMs makes the same car reach it sooner (its lap no shorter: less of it at the delta pace)', () => {
    const gap = V.scQueueGapMs + CLOSABLE / 2;
    expect(neutralisedLapMs({ ...V, scQueueGapMs: V.scQueueGapMs + 2_000 }, 'sc', behind(gap))).toBeGreaterThanOrEqual(neutralisedLapMs(V, 'sc', behind(gap)));
  });

  it('the VSC factor never acts on an SC lap', () => {
    for (const q of [LEADER, queued(800), behind(V.scQueueGapMs + CLOSABLE / 3), behind(80_000)]) within(neutralisedLapMs({ ...V, vscPaceFactor: 1.9 }, 'sc', q), neutralisedLapMs(V, 'sc', q));
  });
});

describe('mixedLapMs: a partly neutralised lap by its time shares', () => {
  const GREEN = 93_400;
  const q = behind(V.scQueueGapMs + CLOSABLE / 4);

  it('no share: the green lap; a whole share: the neutralised lap', () => {
    within(mixedLapMs(GREEN, { sc: 0, vsc: 0 }, V, q), GREEN);
    within(mixedLapMs(GREEN, { sc: 1, vsc: 0 }, V, q), neutralisedLapMs(V, 'sc', q));
    within(mixedLapMs(GREEN, { sc: 0, vsc: 1 }, V, q), neutralisedLapMs(V, 'vsc', q));
  });

  it('linear in the shares: (1 − s_sc − s_vsc) · green + s_sc · SC lap + s_vsc · VSC lap', () => {
    for (const [sc, vsc] of [[0.3, 0], [0, 0.45], [0.2, 0.5], [0.75, 0.1]] as const) {
      const expected = (1 - sc - vsc) * GREEN + sc * neutralisedLapMs(V, 'sc', q) + vsc * neutralisedLapMs(V, 'vsc', q);
      within(mixedLapMs(GREEN, { sc, vsc }, V, q), expected);
    }
  });
});

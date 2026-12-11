// The stint limits on the race model (simulator switch Task C; R90; review B8, N10): the simulator ends no set itself;
// the limits the policies and the rivals' plans read come from one owner, `lapsToLimitFrom` (laps until the worst
// corner, the model's mean rate × the corner's share, reaches the limit). A car fitted on a new set at the grid start
// (our car's start compound, or a rival's drawn start option) gets that set's limit from it, not the old per-compound
// table (`tyre.lapsToLimit`, which the builder fills from the same owner). Hand-built models (`../race-forecast/start.ts`)
// with a worn-unevenly medium and a planted old table that disagrees.
import { NOISE_COMPOUNDS, type StartingPoint } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { drawsInto } from '../../src/race-forecast/draws.ts';
import { drawStarts, fittedStart } from '../../src/race-monte-carlo/start.ts';
import { lapsToLimitFrom } from '../../src/shared/race-model/index.ts';
import { startingPoint, withCar } from '../race-forecast/start.ts';

const UNEVEN = { fl: 1.3, fr: 1.1, rl: 0.8, rr: 0.8 };

/** A grid start of two cars (ours: slot 0); the medium and hard wear 2.5 and 1.5 %/lap, the front left 1.3× the mean; the old table 99 laps. */
function gridStart(): StartingPoint {
  let start = startingPoint({
    lap: 1,
    lapsTotal: 50,
    grid: true,
    cars: [0, 1].map(() => ({ gapMs: 0, tyre: { medium: { wearRatePct: 2.5, lapsToLimit: 99 }, hard: { wearRatePct: 1.5, lapsToLimit: 99 } } })),
    ours: [0],
  });
  for (const car of [0, 1]) start = withCar(start, car, (m) => ({ ...m, cornerShare: { ...m.cornerShare, medium: UNEVEN, hard: UNEVEN } }));
  return { ...start, context: { ...start.context!, cornerShare: start.model!.cars.map((m) => m!.cornerShare) } };
}

describe('race-monte-carlo: the stint limits (R90; review B8)', () => {
  it("a policy's start set: its limit = lapsToLimitFrom on the race's model (the worst corner), not the old table", () => {
    const start = gridStart();
    const fitted = fittedStart(start, [{ startCompound: 'medium', stops: [] }, { stops: [] }]);
    // the starting point's field holds whole laps (`Int16Array`): the owner's value floored (test-fix round, ruling Q5 a)
    const expected = Math.floor(lapsToLimitFrom(start.model!, start.context!, 0, 'medium', 0));
    expect(fitted.fittedLapsToLimit[0]).toBe(expected);
    expect(expected).not.toBe(99);
    // the worst corner binds: fewer laps than the mean rate alone gives
    expect(expected).toBeLessThan(start.context!.limitPct / 2.5);
  });

  it("a rival's drawn start option: its set's limit = lapsToLimitFrom on the race's model", () => {
    const base = gridStart();
    const odds = [null, [{ compound: 'hard' as const, p: 1, stopLow: 20, stopMid: 25, stopHigh: 30 }]];
    const start: StartingPoint = { ...base, start: { freeCompound: new Uint8Array(2), odds } };
    const { start: drawn } = drawStarts(start, new Set([0]), drawsInto(1, 1, new Int32Array(3)));
    expect(drawn.compound[1]).toBe(NOISE_COMPOUNDS.indexOf('hard'));
    expect(drawn.fittedLapsToLimit[1]).toBe(Math.floor(lapsToLimitFrom(start.model!, start.context!, 1, 'hard', 0)));
  });
});

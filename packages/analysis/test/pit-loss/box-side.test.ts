// B6FIX (C89 review of batch 6, finding 1; C26, ruling Q2): a stop's part before the timing line loses its stationary
// time where its box lies before the line, the box's side decided at the stopping car's line crossing's frame through
// the projection's readers (`stopClasses`' answer). A span covers its frames up to, not including, the one it closed
// on: a line crossing on the box span's end frame lies after the box; one on the frame before lies inside it.
import { LEARN_HYPER_DEFAULTS, type MiniSectorCrossing } from '@pitwall/domain';
import type { DeepReadonly, EstimatorCtx, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { estimatorOf, IN_LAP_SHARE, raceSlice, routineStops } from './support.ts';

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** The box of car 5's stop on in-lap 3 (its record describes frame 340): frames [320, 330). */
const BOX = [320, 330] as const;

/** A race of five routine stops, car 5's with its box span, car 5's crossing of the line ending lap 3 describing `lineFrame`. */
const sliceWithLineAt = (lineFrame: number): DeepReadonly<SessionSlice> => {
  const [first, ...rest] = routineStops(17_000, { share: 0.3 });
  const slice = raceSlice({ uid: 'box-side', track: 'track:3', stops: [{ ...first!, box: BOX }, ...rest] });
  const crossings = slice.projection.crossings.map((c) => (c.carId === 5 && c.lap === 4 && c.segment === 0 ? { ...c, frame: lineFrame } : c)) as MiniSectorCrossing[];
  return { ...slice, projection: { ...slice.projection, crossings } } as DeepReadonly<SessionSlice>;
};

/** Car 5's measured part before the line (its routine stop's `inLapMs`). */
const inLapOf = (slice: DeepReadonly<SessionSlice>): number | null => {
  const stat = estimatorOf(IN_LAP_SHARE).measure(slice, CTX) as readonly { stops: readonly { inLapMs: number | null; laneMs: number }[] }[];
  const stops = stat[0]?.stops ?? [];
  expect(stops).toHaveLength(5);
  // the stops in record order: car 5's (in-lap 3) first
  return stops[0]?.inLapMs ?? null;
};

describe("the box's side of the line at the crossing's frame (C26, ruling Q2)", () => {
  it("a line crossing on the box span's end frame: the box lies before the line, its stationary time out of the part before it", () => {
    const inside = inLapOf(sliceWithLineAt(BOX[1] - 1));
    const after = inLapOf(sliceWithLineAt(BOX[1]));
    expect(inside).not.toBeNull();
    expect(after).not.toBeNull();
    // the planted stationary time (3 300 ms) comes off only when the box lies before the line
    expect((inside as number) - (after as number)).toBe(3300);
  });
});

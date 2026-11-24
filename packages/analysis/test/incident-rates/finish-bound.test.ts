// B5FIX (C89 review of batch 5, finding 2; C26, C44): a retirement's place against the chequered flag at the span bound.
// A retired span is a retirement while the race's session phase covering its opening frame is no finish (the
// `finished` row, and the `postSession` after it); membership from the projection module (`situationAt`), never an own
// frame comparison. Frames = times in these races (`raceProjection`, C26).
import { describe, expect, it } from 'vitest';
import { measureRetirements } from '../../src/incident-rates/counts.ts';
import { associationOf, raceSlice } from './support.ts';

const AI5 = 'driver:ai:5';
const FINISH_AT = 2_000_000;

/** The retirement events of car 0 (AI driver 5) whose retired span opens at `retireAt`, the race finished at `FINISH_AT`. */
const eventsAt = (retireAt: number): number => {
  const slice = raceSlice({ cars: [{ car: 0, laps: 20, retireAt }], association: associationOf([AI5]), finishAt: FINISH_AT, noCrossings: true });
  return measureRetirements(slice).byProfile[AI5]?.events ?? Number.NaN;
};

describe('a retirement at the finish bound (C26)', () => {
  it('a retired span opening on the frame before the finish is a retirement', () => {
    expect(eventsAt(FINISH_AT - 1)).toBe(1);
  });

  it('a retired span opening on the finish frame itself is none (the finished span covers it)', () => {
    expect(eventsAt(FINISH_AT)).toBe(0);
  });

  it('a retired span opening during the finished phase or the post-session after it is none', () => {
    expect(eventsAt(FINISH_AT + 30_000)).toBe(0);
    expect(eventsAt(FINISH_AT + 90_000)).toBe(0);
  });
});

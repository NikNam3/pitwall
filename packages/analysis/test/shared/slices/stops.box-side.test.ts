// B6FIX (C89 review of batch 6, finding 1; C26, C43): where a stop's box lies against a frame (the stopping car's
// timing-line crossing's) is `stopClasses`' answer, the box's one owner, decided by the projection module's readers
// (`spansOverlapping` or `situationAt` at that frame), never by a comparison against the box span's bounds. A span
// covers its frames from the one it opened on up to, not including, the one it closed on: a crossing on the box
// span's end frame lies after the box (the box before the line); one on the frame before lies inside it.
import type * as readers from '@pitwall/engine/readers';
import { situationAt, spansOverlapping, type MembershipSource } from '@pitwall/engine/readers';
import { carId, type CarId, type LapRecord, type PitStopRecord, type Span } from '@pitwall/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { history, lap } from '../../../../../test-support/builders/index.ts';
import { stopClasses, type StopClasses } from '../../../src/shared/slices/index.ts';

vi.mock('@pitwall/engine/readers', async (importOriginal) => {
  const real = await importOriginal<typeof readers>();
  return { ...real, spansOverlapping: vi.fn(real.spansOverlapping), situationAt: vi.fn(real.situationAt) };
});

const overlapping = vi.mocked(spansOverlapping);
const at = vi.mocked(situationAt);

const ACTIVITY = 'car-activity-race';
const teamOf = (car: CarId): number | null => car;

/** The box span of car 0's stop: frames [10 300, 10 330), its stop record on frame 10 600 (laps of 1 000 frames). */
const BOX = { from: 10_300, to: 10_330 } as const;

function source(): { source: MembershipSource; stop: PitStopRecord; boxless: PitStopRecord } {
  const laps: LapRecord[] = [];
  for (const car of [0, 1]) for (let n = 1; n <= 12; n++) laps.push(lap({ carId: carId(car), lapNumber: n, frame: n * 1000, completedAt: n * 100_000 }));
  const stop: PitStopRecord = { carId: carId(0), lap: 10, pitLaneEntry: 1_010_000, pitLaneExit: 1_060_000, pitLaneTimeMs: 50_000, stationaryTimeMs: 3_000, flag: 'green', penaltyServed: false, frame: 10_600 };
  // car 1 passes the lane with no box span of its own
  const boxless: PitStopRecord = { ...stop, carId: carId(1), frame: 10_650 };
  const spans: Span[] = [{ machine: ACTIVITY, id: 0, carId: carId(0), kind: 'boxStop', start: BOX.from * 100, end: BOX.to * 100, confirmed: true, detail: null, startFrame: BOX.from, endFrame: BOX.to } as Span];
  return { source: { history: history({ laps, pitStops: [stop, boxless], spans: { [ACTIVITY]: spans } }) }, stop, boxless };
}

/** `classes.boxBefore`, which the implement phase gives. */
const boxBeforeOf = (classes: StopClasses): NonNullable<StopClasses['boxBefore']> => {
  const f = classes.boxBefore;
  if (f === undefined) throw new Error('stopClasses gives no boxBefore');
  return f;
};

describe("stopClasses.boxBefore: the box's side of a frame through the readers (C26)", () => {
  beforeEach(() => {
    overlapping.mockClear();
    at.mockClear();
  });

  it("a crossing on the box span's end frame: the box lies before it (the span does not cover its closing frame)", () => {
    const { source: s, stop } = source();
    expect(boxBeforeOf(stopClasses(s, teamOf))(stop, BOX.to)).toBe(true);
  });

  it('a crossing on the frame before the end frame, on the start frame, or before the box: the box does not lie before it', () => {
    const { source: s, stop } = source();
    const boxBefore = boxBeforeOf(stopClasses(s, teamOf));
    expect(boxBefore(stop, BOX.to - 1)).toBe(false);
    expect(boxBefore(stop, BOX.from)).toBe(false);
    expect(boxBefore(stop, BOX.from - 1)).toBe(false);
    expect(boxBefore(stop, BOX.to + 500)).toBe(true);
  });

  it('a stop without a box span of its own: undefined', () => {
    const { source: s, boxless } = source();
    expect(boxBeforeOf(stopClasses(s, teamOf))(boxless, BOX.to)).toBeUndefined();
  });

  it("each answer is the projection module's at the asked frame (spansOverlapping or situationAt from it)", () => {
    const { source: s, stop } = source();
    const boxBefore = boxBeforeOf(stopClasses(s, teamOf));
    for (const frame of [BOX.to, BOX.to - 1]) {
      overlapping.mockClear();
      at.mockClear();
      boxBefore(stop, frame);
      const asked = [...overlapping.mock.calls, ...at.mock.calls].some((call) => call[1] === frame);
      expect(asked, `frame ${frame}`).toBe(true);
    }
  });
});

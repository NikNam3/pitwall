// `tyre-warmup`'s out-lap boundary is `shared/pit-stretch`'s (race model B15FIX; C43; X1 round 2 ruling Q1 b; design
// §8): the counted part of an out-lap starts at the crossing of the segment `pitExitSegmentOf` gives for its stop
// (`{ carId, lap: out-lap − 1 }`, a garage out-lap's lap 0 included), and its share of the lap is `1 − share` of
// `lapSharesBefore` for that segment. The helper is wrapped (its real result, shifted by `SHIFT.by` segments when set),
// so the test sees that tyre-warmup follows the helper rather than a search of its own.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { currentCrossingPositions, currentLaps, type LapRecord, type MiniSectorCrossing } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type SessionSlice } from '@pitwall/engine/readers';
import * as boundary from '../../src/shared/pit-stretch/exit-boundary.ts';
import { membershipSourceOf } from '../../src/shared/slices/membership.ts';
import { TYRE_WARMUP_ESTIMATORS } from '../../src/index.ts';
import { CTX, IDS, pick, warmSession } from './support.ts';

const SHIFT = vi.hoisted(() => ({ by: 0 }));

vi.mock('../../src/shared/pit-stretch/exit-boundary.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof boundary>();
  return {
    ...actual,
    pitExitSegmentOf: (...args: Parameters<typeof actual.pitExitSegmentOf>) => {
      const s = actual.pitExitSegmentOf(...args);
      return s === undefined ? undefined : s + SHIFT.by;
    },
  };
});

/** What a counted lap of the statistic holds of interest here (the statistic's own type is private). */
type MeasuredLap = { setLap: 0 | 1; ms: number; share: number };
type MeasuredSession = { laps: readonly MeasuredLap[] };

const E = (): Estimator<unknown> => pick([...(TYRE_WARMUP_ESTIMATORS as readonly Estimator<unknown>[])], IDS.lap1);

/** The counted part of an out-lap the helper gives: `completedAt −` the boundary crossing's time, and `1 −` its share. */
type Part = { ms: number; share: number };

/** Every out-lap's part as the helper (with `SHIFT`) locates it: its segment, the crossing's time, `1 − lapSharesBefore`. */
function helperParts(slice: DeepReadonly<SessionSlice>): Part[] {
  const source = membershipSourceOf(slice);
  const crossings = slice.projection.crossings as readonly MiniSectorCrossing[];
  const current = currentLaps(slice.projection.laps as readonly LapRecord[]);
  const positions = [...currentCrossingPositions(crossings, 0, crossings.length)];
  const out: Part[] = [];
  for (const l of current) {
    if (!l.outLap) continue;
    const segment = boundary.pitExitSegmentOf(source, { carId: l.carId, lap: l.lapNumber - 1 });
    if (segment === undefined) continue;
    const at = positions.map((p) => crossings[p] as MiniSectorCrossing).find((c) => c.carId === l.carId && c.lap === l.lapNumber && c.segment === segment)?.at;
    const share = boundary.lapSharesBefore(slice.projection.crossings, slice.projection.laps, new Set([segment])).get(segment);
    if (at === undefined || share === undefined) continue;
    out.push({ ms: l.completedAt - at, share: 1 - share });
  }
  return out;
}

/** The statistic's out-lap parts (a set's first lap counted from a boundary: share below 1). */
function measuredParts(slice: DeepReadonly<SessionSlice>): Part[] {
  const stat = E().measure(slice, CTX) as readonly MeasuredSession[];
  return stat.flatMap((s) => s.laps.filter((l) => l.setLap === 0 && l.share < 1).map((l) => ({ ms: l.ms, share: l.share })));
}

/** Every measured part is one the helper gives (ms exact, share to rounding), and there are some. */
function expectFromHelper(slice: DeepReadonly<SessionSlice>): void {
  const measured = measuredParts(slice);
  const expected = helperParts(slice);
  expect(measured.length, 'out-lap parts counted').toBeGreaterThan(0);
  for (const m of measured) {
    const match = expected.find((e) => e.ms === m.ms && Math.abs(e.share - m.share) <= 1e-12);
    expect(match, `part ${m.ms} ms at share ${m.share}: not the helper's (${JSON.stringify(expected.slice(0, 3))} …)`).toBeDefined();
  }
}

const SLICES: readonly DeepReadonly<SessionSlice>[] = [
  // a practice: garage out-laps (lap 1) and out-laps after a stop
  warmSession({ ref: 'eb-p', round: 'r1', kind: 'practice', rng: createRng(61) }),
  // a race: out-laps after a stop only (lap 1 teaches nothing)
  warmSession({ ref: 'eb-r', round: 'r1', kind: 'race', rng: createRng(62) }),
];

describe("tyre-warmup's out-lap boundary is shared/pit-stretch's (B15FIX; C43; ruling Q1 b; design §8)", () => {
  beforeEach(() => {
    SHIFT.by = 0;
  });

  it('each out-lap part counts from the crossing of pitExitSegmentOf’s segment, its share 1 − lapSharesBefore’s', () => {
    for (const slice of SLICES) expectFromHelper(slice);
  });

  it('it follows the helper: with the helper’s boundary one segment later, every part counts from that later crossing and its share', () => {
    SHIFT.by = 1;
    for (const slice of SLICES) expectFromHelper(slice);
  });
});

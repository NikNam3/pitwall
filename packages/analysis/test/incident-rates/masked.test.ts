// D15 (run5 revision §6; `diag.md` §4): big mistakes are counted from F6's classes (`summariseMistakes`), so the
// mistake that raised its own SC is now a big mistake: an SC opening inside a mini-sector with a big loss leaves that
// loss own (F6, `mistakes/masked.test.ts`), and the rate and the size count it; an SC out before the loss still masks
// it. `incident-rates`' F6 readers bump their version (D16: their input changed).
import type { ProfileId } from '@pitwall/domain';
import type { DeepReadonly, Estimator, Observation, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { INCIDENT_RATES_ESTIMATORS } from '../../src/incident-rates/estimators.ts';
import { PACE_MS, SEGMENT_MS } from '../mistakes/race.ts';
import { associationOf, BIG_MISTAKE, BIG_MISTAKE_KEY, BIG_MISTAKE_SIZE, CTX, estimatorOf, raceSlice, ref, RETIREMENT, sigmaRead, SIZE_KEY, SIZE_SPREAD } from './support.ts';

const est = (id: string): Estimator<unknown> => estimatorOf(INCIDENT_RATES_ESTIMATORS, id);
const observed = (e: Estimator<unknown>, slice: DeepReadonly<SessionSlice>): Record<string, Observation> => e.observe(e.measure(slice, CTX), sigmaRead(0.3), CTX).values;

const AI5: ProfileId = 'driver:ai:5';
const AI6: ProfileId = 'driver:ai:6';
const LOSS_MS = 9_000;
/** Car 0's mini-sector 20 of lap 5 starts here (its run starts at 1 s; no delay before it). */
const START = 1_000 + 4 * PACE_MS + 20 * SEGMENT_MS;

/** Car 0 loses 9 s in mini-sector 20 of lap 5; an SC from `from` to 30 s after the loss. */
const race = (from: number): DeepReadonly<SessionSlice> =>
  raceSlice({ cars: [{ car: 0, laps: 10, delays: [{ lap: 5, segment: 20, ms: LOSS_MS }] }, { car: 1, laps: 10 }], association: associationOf([AI5, AI6]), sc: { from, to: START + 30_000 }, uid: `masked-${from}` });

const events = (slice: DeepReadonly<SessionSlice>, p: ProfileId): number => {
  const o = observed(est(BIG_MISTAKE), slice)[ref(p, BIG_MISTAKE_KEY)];
  if (o?.kind !== 'counts') throw new Error(`no counts of ${p}`);
  return o.events;
};

describe('D15: the big mistake that raised its own SC counts (rate and size)', () => {
  it('an SC opening 2 s into car 0’s 9 s loss: one big mistake of its driver, its size the loss; none of car 1’s', () => {
    const slice = race(START + 2_000);
    expect(events(slice, AI5)).toBe(1);
    expect(events(slice, AI6)).toBe(0);
    const size = observed(est(BIG_MISTAKE_SIZE), slice)[ref(AI5, SIZE_KEY)];
    expect(size?.kind === 'normal' ? size.value : Number.NaN).toBeCloseTo(LOSS_MS, 0);
  });

  it('an SC out since before that mini-sector’s start: no big mistake (the car slowed for it)', () => {
    expect(events(race(START - 10 * SEGMENT_MS), AI5)).toBe(0);
  });
});

describe('D16: the F6 readers’ statistic changed with D15: their version is bumped; retirement’s is not touched', () => {
  it('big-mistake, big-mistake-size and big-mistake-size-spread at version 2 or later', () => {
    for (const id of [BIG_MISTAKE, BIG_MISTAKE_SIZE, SIZE_SPREAD]) expect(est(id).version, id).toBeGreaterThanOrEqual(2);
    expect(est(RETIREMENT).version).toBeGreaterThanOrEqual(1);
  });
});

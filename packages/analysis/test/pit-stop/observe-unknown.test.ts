// `pit-stop`'s observations with a read value unknown (simulator switch, task K; C3, C62a, C62b): a run snapshot of
// declared defaults holds `unknown('notApplicable')` for a declared default no source holds, and a key missing from a
// snapshot reads its declared default. In a run's refinement such a read gives no observation of the entries that need
// it (the refined value stays what the snapshot gives without one), never a throw and never a stand-in; the entries
// (and the profiles) that do not need it still observe.
import type { EntryKey, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { PIT_STOP_ESTIMATORS } from '../../src/index.ts';
import { DRIVER_ODDS, DRIVER_STOP_ODDS, JITTER_MS, LEVEL_MS, LEVEL_ODDS, merged, repairValues, STOP_ODDS, TRACK } from './mixture.ts';
import { AI, CTX, doubleStack, raceSlice, ref, RELEASE_GAP, RELEASE_GAP_MS, REPAIR, REPAIR_MS, SEATS, type Stop } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const estimator = (id: string): AnyEstimator => {
  const e = (PIT_STOP_ESTIMATORS as readonly AnyEstimator[]).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  return e;
};

/** A declared default no source holds (C62b): `unknown('notApplicable')`, spreads 0. */
const UNKNOWN: ProfileValue = pv(null, 0);

const VALUES = repairValues();

/** `VALUES` with `profile`'s `key` unknown, or missing altogether (a snapshot without the key). */
const reads = (profile: ProfileId, key: EntryKey): readonly [string, ReadValue][] => [
  ['unknown', (p, k) => (p === profile && k === key ? UNKNOWN : VALUES[p]?.[k])],
  ['missing', (p, k) => (p === profile && k === key ? undefined : VALUES[p]?.[k])],
];

const observe = (id: string, slice: DeepReadonly<SessionSlice>, read: ReadValue): Record<ValueRef, unknown> => {
  const e = estimator(id);
  return e.observe(e.measure(slice, CTX), read, CTX).values;
};

/** AI drivers 1 and 2 (two cars), each with routine stops on laps 2, 4, 6 and a 7 s repair on lap 8. */
const REPAIRS = raceSlice({
  ref: 'k-repair',
  seats: [SEATS[0]!, SEATS[2]!],
  stops: [0, 1].flatMap((slot): Stop[] => [...[2, 4, 6].map((lap) => ({ slot, lap, stationaryMs: 3320 })), { slot, lap: 8, stationaryMs: 3320 + 7000, damage: 'repair' }]),
});

/** AI drivers 1 and 2 (teammates) with routine stops, and one double stack on lap 4 (driver 2 the second car). */
const STACK = (() => {
  const [first, second] = doubleStack({ first: 0, second: 1, lap: 4, firstMs: 3320, afterMs: 800, gapMs: 1200, serviceMs: 3320 });
  const routine = [0, 1].flatMap((slot): Stop[] => [2, 6, 8].map((lap) => ({ slot, lap, stationaryMs: 3320 })));
  return raceSlice({ ref: 'k-stack', seats: SEATS.slice(0, 2), stops: [...routine, first, second] });
})();

describe("repair and release-gap: a read value unknown or missing gives no observation of the role that needs it (C3, C62a)", () => {
  it.each(reads(AI[0], DRIVER_ODDS[0]))("repair: AI driver 1's own odds %s: no observation of driver 1, no throw; driver 2 still observes as before", (_, read) => {
    const plain = observe(REPAIR, REPAIRS, (p, k) => VALUES[p]?.[k]);
    expect(plain[ref(AI[0], REPAIR_MS)]).toBeDefined();
    expect(plain[ref(AI[2], REPAIR_MS)]).toBeDefined();
    expect(() => observe(REPAIR, REPAIRS, read)).not.toThrow();
    const obs = observe(REPAIR, REPAIRS, read);
    expect(obs[ref(AI[0], REPAIR_MS)]).toBeUndefined();
    expect(obs[ref(AI[2], REPAIR_MS)]).toEqual(plain[ref(AI[2], REPAIR_MS)]);
  });

  it.each([...reads(TRACK, LEVEL_MS[2]), ...reads(TRACK, JITTER_MS), ...reads(TRACK, LEVEL_ODDS[0])])("repair: a track value every role's routine stop reads %s: no observation, no throw", (_, read) => {
    expect(() => observe(REPAIR, REPAIRS, read)).not.toThrow();
    expect(observe(REPAIR, REPAIRS, read)).toEqual({});
  });

  it.each([...reads(AI[1], DRIVER_ODDS[1]), ...reads(TRACK, LEVEL_MS[2])])('release-gap: a value the second car\'s routine stop reads %s: no observation, no throw', (_, read) => {
    expect(observe(RELEASE_GAP, STACK, (p, k) => VALUES[p]?.[k])[ref(AI[1], RELEASE_GAP_MS)]).toBeDefined();
    expect(() => observe(RELEASE_GAP, STACK, read)).not.toThrow();
    expect(observe(RELEASE_GAP, STACK, read)[ref(AI[1], RELEASE_GAP_MS)]).toBeUndefined();
  });
});

describe('the odds: a level, the jitter or the odds they read unknown or missing gives no observation (C3, C62a)', () => {
  /** AI drivers 1 and 2 and the person, routine stops at each level. */
  const ODDS_RACE = raceSlice({
    ref: 'k-odds',
    seats: [SEATS[0]!, SEATS[2]!, SEATS[4]!],
    stops: [0, 1, 2].flatMap((slot): Stop[] => [2500, 2900, 3320].map((ms, i) => ({ slot, lap: 2 + 2 * i, stationaryMs: ms }))),
  });
  const readsAll = (values: ProfileValues) => (p: ProfileId, k: EntryKey) => values[p]?.[k];

  it.each([...reads(TRACK, LEVEL_MS[0]), ...reads(TRACK, JITTER_MS)])("stop-odds: the track's level or jitter %s: no observation of the track's odds, no throw", (_, read) => {
    expect(observe(STOP_ODDS, ODDS_RACE, readsAll(VALUES))[ref(TRACK, LEVEL_ODDS[0])]).toBeDefined();
    expect(() => observe(STOP_ODDS, ODDS_RACE, read)).not.toThrow();
    expect(observe(STOP_ODDS, ODDS_RACE, read)).toEqual({});
  });

  it.each([...reads(TRACK, LEVEL_MS[0]), ...reads(TRACK, JITTER_MS), ...reads(TRACK, LEVEL_ODDS[1])])("driver-stop-odds: the track's level, jitter or odds %s: no role observes, no throw", (_, read) => {
    expect(observe(DRIVER_STOP_ODDS, ODDS_RACE, readsAll(VALUES))[ref(AI[0], DRIVER_ODDS[0])]).toBeDefined();
    expect(() => observe(DRIVER_STOP_ODDS, ODDS_RACE, read)).not.toThrow();
    expect(observe(DRIVER_STOP_ODDS, ODDS_RACE, read)).toEqual({});
  });

  it("driver-stop-odds reads no role's own odds: with AI driver 1's odds unknown every role still observes", () => {
    const read = readsAll(merged(VALUES, { [AI[0]]: { [DRIVER_ODDS[0]]: UNKNOWN, [DRIVER_ODDS[1]]: UNKNOWN } }));
    expect(observe(DRIVER_STOP_ODDS, ODDS_RACE, read)).toEqual(observe(DRIVER_STOP_ODDS, ODDS_RACE, readsAll(VALUES)));
  });
});

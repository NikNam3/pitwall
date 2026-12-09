// `pit-stop`'s repair and release-gap estimators (race model Plan 2 E1; design §8, math §2.4, §3.2, §4.3, §8.1; R41,
// R41a, R52, R61, R62, R65; C31, C62a, C86): `repair` (a repair stop's stationary time minus the driver role's routine
// stop time) and `release-gap` (a double stack's second car: its box exit minus its routine stop time minus the first
// car's box exit). Each a driver role's term with its own level (kind 1, R62), pooled through `perSessionPooled`; AI
// drivers and persons alike (R60), a person's stops never moving an AI value.
//
// FIXRUN5 (R87, run5 revision §2.4, §2.5): `pit-stop.stopMs` and `pit-stop.noiseMs` are retired, so `stop-time` and
// `stop-noise` go with their tests (C82: a test of a deleted mechanism is deleted with it); the routine stop time these
// two subtract is the stop mixture (`stop-mixture.test.ts`). Which of the mixture's values they read and their
// observation's variance are open (report Q1): these tests read every mixture value and hold the AI's stops at level 3
// beyond doubt (`repairValues`), so they hold whichever reference is chosen.
import { describe, expect, it } from 'vitest';
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import type { EntryKey, ProfileId, ProfileValue } from '@pitwall/domain';
import { ALL_ENTRIES, PIT_STOP_ESTIMATORS, stopClasses, ZERO_POINTS } from '../../src/index.ts';
import { checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { repairValues } from './mixture.ts';
import { AI, CTX, doubleStack, noDataSlice, num, raceSlice, ref, RELEASE_GAP, RELEASE_GAP_MS, REPAIR, REPAIR_MS, SEATS, simulate, statistics, type Stop } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const estimator = (id: string): AnyEstimator => {
  const e = (PIT_STOP_ESTIMATORS as readonly AnyEstimator[]).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  return e;
};

const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** The estimate over `slices` with `values` read as prior and read values, as `checkEstimator` runs it. */
const estimateOver = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[], values: Readonly<ProfileValues>): ProfileValues => {
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  const read = lookup(values);
  return e.estimate(s, read, read, CTX);
};

/** One session's observations (`observe` over its statistic) with `values` read. */
const observed = (e: AnyEstimator, slice: DeepReadonly<SessionSlice>, values: Readonly<ProfileValues>) => e.observe(e.measure(slice, CTX), lookup(values), CTX).values;

const VALUES = repairValues();
const CASES = [
  { id: REPAIR, key: REPAIR_MS },
  { id: RELEASE_GAP, key: RELEASE_GAP_MS },
] as const;

/** Four routine stops per slot on laps 2, 4, 6, 8: AI drivers at 3320 ms, the person at 2500 ms (± 20 ms). */
const routine = (slots: readonly number[] = [0, 1, 2, 3, 4, 5]): Stop[] =>
  slots.flatMap((slot) => [2, 4, 6, 8].map((lap, k) => ({ slot, lap, stationaryMs: (SEATS[slot]?.human !== undefined ? 2500 : 3320) + [-12, 4, 16, -8][k]! })));

describe('the test races (support.ts) classify as planted (L1 stopClasses)', () => {
  it('a simulated race: twelve routine stops per driver plus the first car of a double stack, one double stack, one repair', () => {
    const slice = simulate(createRng(1)).sessions[0]!;
    const teamOf = (car: number): number | null => {
      const p = slice.association.car[car];
      return p === null || p === undefined ? null : Number(p.slice('car:'.length));
    };
    const classes = stopClasses({ history: slice.projection }, teamOf as never);
    expect(classes.routine).toHaveLength(6 * 12 + 1);
    expect(classes.doubleStacks).toHaveLength(1);
    expect(classes.repair).toHaveLength(1);
    expect(classes.penalty).toHaveLength(0);
    expect(classes.unclassified).toHaveLength(0);
    const [stack] = classes.doubleStacks;
    expect(stack!.secondBoxExit - stack!.firstBoxExit).toBeGreaterThan(1500);
  });
});

describe('repair and release-gap: declarations (C62a; entry-keys §3; design §8)', () => {
  it('one entry each, kind quick', () => {
    for (const { id, key } of CASES) {
      const e = estimator(id);
      expect(e.unit, id).toBe('pit-stop');
      expect(e.entries, id).toEqual([key]);
      expect(e.kind, id).toBe('quick');
      expect(e.isolatedBy.trim().length, id).toBeGreaterThan(0);
    }
  });

  it('parents exactly entry-keys §3: an AI driver the AI driver population, a person driver defaults, both populations roots', () => {
    for (const { id, key } of CASES) {
      expect(estimator(id).parents, id).toEqual({
        [key]: { aiDriver: { profile: 'driver:ai-population', key }, person: { profile: 'driver:defaults', key }, aiPopulation: null, driverDefaults: null },
      });
    }
  });
});

/** A draw's truths restricted to the estimator's own entries (a value of another estimator is not this one's truth). */
const ownTruths = <T extends { truth: Record<string, Record<string, number>>; sessionTruth?: readonly Readonly<Record<string, number>>[] }>(sim: T, e: { entries: readonly string[] }): T => {
  const own = new Set(e.entries);
  const truth = Object.fromEntries(Object.entries(sim.truth).map(([p, byKey]) => [p, Object.fromEntries(Object.entries(byKey).filter(([k]) => own.has(k)))]));
  const sessionTruth = sim.sessionTruth?.map((byRef) => Object.fromEntries(Object.entries(byRef).filter(([r]) => own.has(r.slice(r.indexOf('|') + 1)))));
  return { ...sim, truth, ...(sessionTruth === undefined ? {} : { sessionTruth }) };
};

describe('repair and release-gap: checkEstimator (C86; M1, M8 observe properties)', () => {
  for (const { id } of CASES) {
    it(`${id}: every estimator property (the stop mixture read), recovering repair 5200 and release gap 1500`, () => {
      const e = estimator(id);
      expect(() =>
        checkEstimator(e, {
          gen: statistics(e),
          simulate: (rng) => ownTruths(simulate(rng), e),
          noData: (profile) => e.measure(noDataSlice(profile), CTX),
          values: VALUES,
          entries: ALL_ENTRIES,
          zeroPoints: ZERO_POINTS,
          ctx: CTX,
        }),
      ).not.toThrow();
    }, 600_000);
  }
});

describe("a person's stops never move an AI value (R44, R60: the cut)", () => {
  for (const { id } of CASES) {
    it(`${id}: the person's stops 3 s slower change no AI driver's value and no AI population value`, () => {
      const e = estimator(id);
      const base = estimateOver(e, simulate(createRng(5)).sessions, VALUES);
      const shifted = estimateOver(e, simulate(createRng(5), { personShiftMs: 3000 }).sessions, VALUES);
      for (const p of [...AI, 'driver:ai-population'] as ProfileId[]) {
        const keys = Object.keys(base[p] ?? {});
        expect(keys.length, `${id}: ${p}`).toBeGreaterThan(0);
        for (const k of keys) expect(closeTo(shifted[p]?.[k], base[p]?.[k]), `${id}: ${p} ${k}`).toBe(true);
      }
    }, 120_000);
  }
});

describe('repair (a repair stop teaches repairMs; R41, R62)', () => {
  const routineAi1: Stop[] = [2, 4, 6].map((lap) => ({ slot: 0, lap, stationaryMs: 3320 }));
  const withRepair = raceSlice({ ref: 'repair', seats: [SEATS[0]!], stops: [...routineAi1, { slot: 0, lap: 8, stationaryMs: 3320 + 7000, damage: 'repair' }] });
  const withoutRepair = raceSlice({ ref: 'repair', seats: [SEATS[0]!], stops: routineAi1 });

  it("a repair stop's observation is its stationary time minus the role's routine stop time (every AI stop at level 3, 3320 ms)", () => {
    const obs = observed(estimator(REPAIR), withRepair, VALUES)[ref(AI[0], REPAIR_MS)];
    expect(obs?.kind).toBe('normal');
    if (obs?.kind !== 'normal') return;
    expect(Math.abs(obs.value - 7000)).toBeLessThan(5);
  });

  it("a repair stop teaches repairMs: the driver's value moves toward the 7 s it showed", () => {
    const e = estimator(REPAIR);
    const taught = num(estimateOver(e, [withRepair], VALUES)[AI[0]]?.[REPAIR_MS]);
    const untaught = num(estimateOver(e, [withoutRepair], VALUES)[AI[0]]?.[REPAIR_MS]);
    expect(taught).toBeGreaterThan(untaught);
    expect(taught).toBeLessThanOrEqual(7005);
  });

  it("a session with one repair keeps repairMs's τs at the population's (R62: within the spread of log τ between profiles)", () => {
    const out = estimateOver(estimator(REPAIR), [withRepair], VALUES);
    for (const suffix of ['tauRound', 'tauSession'] as const) {
      const key: EntryKey = `${REPAIR_MS}.${suffix}`;
      const own = num(out[AI[0]]?.[key]);
      const population = num(out['driver:ai-population']?.[key] ?? VALUES['driver:ai-population']?.[key]);
      const spread = num(out['driver:ai-population']?.[`${key}.tauBetween`] ?? VALUES['driver:ai-population']?.[`${key}.tauBetween`]);
      expect(Math.abs(Math.log(own / population)), key).toBeLessThanOrEqual(spread);
    }
  });
});

describe('release-gap (a double stack teaches releaseGapMs; math §2.4, R41)', () => {
  it("the second car's observation: (its box exit − its routine stop time) − the first car's box exit", () => {
    const [first, second] = doubleStack({ first: 0, second: 1, lap: 4, firstMs: 3320, afterMs: 800, gapMs: 1200, serviceMs: 3320 });
    const slice = raceSlice({ ref: 'stack', seats: SEATS.slice(0, 2), stops: [...routine([0, 1]).filter((s) => s.lap !== 4), first, second] });
    const obs = observed(estimator(RELEASE_GAP), slice, VALUES);
    const gap = obs[ref(AI[1], RELEASE_GAP_MS)];
    expect(gap?.kind).toBe('normal');
    if (gap?.kind !== 'normal') return;
    expect(Math.abs(gap.value - 1200)).toBeLessThan(5);
    // the first car waits for nobody: no gap of its own
    expect(obs[ref(AI[0], RELEASE_GAP_MS)]).toBeUndefined();
  });

  it('teammates one after the other (no overlap) teach no release gap', () => {
    const stops: Stop[] = [...routine([0, 1]).filter((s) => s.lap !== 4), { slot: 0, lap: 4, stationaryMs: 3320 }, { slot: 1, lap: 4, arriveMs: 30_000, stationaryMs: 3320 }];
    const obs = observed(estimator(RELEASE_GAP), raceSlice({ ref: 'apart', seats: SEATS.slice(0, 2), stops }), VALUES);
    expect(obs[ref(AI[0], RELEASE_GAP_MS)]).toBeUndefined();
    expect(obs[ref(AI[1], RELEASE_GAP_MS)]).toBeUndefined();
  });
});

describe('repair and release gap are kind 1 with their own levels (R62)', () => {
  it('every estimate gives each driver with data its own round and session τ of its entry', () => {
    const sim = simulate(createRng(3));
    for (const { id, key } of CASES) {
      const out = estimateOver(estimator(id), sim.sessions, VALUES);
      for (const d of [AI[0], AI[1]]) {
        const own: Readonly<Record<EntryKey, ProfileValue>> = out[d] ?? {};
        expect(num(own[`${key}.tauRound`]), `${id}: ${d}`).toBeGreaterThan(0);
        expect(num(own[`${key}.tauSession`]), `${id}: ${d}`).toBeGreaterThan(0);
      }
    }
  }, 120_000);
});

// `pit-stop`'s estimators (race model Plan 2 E1; design §8, math §2.4, §3.2, §4.3, §8.1; R14, R41, R41a, R52, R61, R62,
// R65, R71; C31, C62a, C86): `stop-time` (the game's stationary time of routine stops), `stop-noise` (σ_stop, the spread
// of a session's routine stops around their own robust centre), `repair` (a repair stop's stationary time minus the
// driver's stop time) and `release-gap` (a double stack's second car: its box exit minus its stop time minus the first
// car's box exit). Each a driver role's term with its own level (kind 1, R62), robust or normal per session and pooled
// through `perSessionPooled`; AI drivers and persons alike (R60), a person's stops never moving an AI value.
//
// The chain (ruling change, user 2026-11-24: thin data through the parent, no floor or fixed stand-in): `stop-noise`
// first, reading nothing (a session with one stop gives no observation of it); `stop-time`, `repair` and `release-gap`
// read its learned σ_stop (`pit-stop.noiseMs`): a stop-time observation's variance is σ_stop² / n, its robust cutoff
// from σ_stop; repair's and release-gap's observation spread is σ_stop.
import { describe, expect, it } from 'vitest';
import { chainOrder, createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import type { EntryKey, ProfileId, ProfileValue } from '@pitwall/domain';
import { ALL_ENTRIES, PIT_STOP_ESTIMATORS, stopClasses, ZERO_POINTS } from '../../src/index.ts';
import { checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import {
  AI,
  CTX,
  doubleStack,
  KEYS,
  NOISE_MS,
  noDataSlice,
  num,
  PERSON,
  populationValues,
  raceSlice,
  ref,
  RELEASE_GAP,
  RELEASE_GAP_MS,
  REPAIR,
  REPAIR_MS,
  SEATS,
  simulate,
  statistics,
  STOP_MS,
  STOP_NOISE,
  STOP_TIME,
  type Stop,
} from './support.ts';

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

/** Every estimator with the values its estimate reads: `stop-noise` none; `stop-time` each driver's σ_stop; repair and release gap its σ_stop and stop time. */
const CASES = [
  { id: STOP_NOISE, key: NOISE_MS, values: populationValues() },
  { id: STOP_TIME, key: STOP_MS, values: populationValues({ noise: true }) },
  { id: REPAIR, key: REPAIR_MS, values: populationValues({ stopTimes: true, noise: true }) },
  { id: RELEASE_GAP, key: RELEASE_GAP_MS, values: populationValues({ stopTimes: true, noise: true }) },
] as const;

/** The values `id`'s estimate reads (CASES'). */
const valuesFor = (id: string): ProfileValues => {
  const c = CASES.find((x) => x.id === id);
  if (c === undefined) throw new Error(`no case ${id}`);
  return c.values;
};

/** Four routine stops per slot on laps 2, 4, 6, 8, AI drivers near 3.32 s, the person near 2.5 s. */
const routine = (slots: readonly number[] = [0, 1, 2, 3, 4, 5]): Stop[] =>
  slots.flatMap((slot) => [2, 4, 6, 8].map((lap, k) => ({ slot, lap, stationaryMs: (SEATS[slot]?.human !== undefined ? 2500 : 3320) + [-120, 40, 160, -80][k]! })));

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

describe('pit-stop estimators: declarations (C62a; entry-keys §3; design §8)', () => {
  it('four estimators, one entry each, in chain order stop-noise first, then stop-time', () => {
    expect(PIT_STOP_ESTIMATORS.map((e) => e.id).sort()).toEqual([RELEASE_GAP, REPAIR, STOP_NOISE, STOP_TIME].sort());
    const order = chainOrder(PIT_STOP_ESTIMATORS as readonly AnyEstimator[]).map((e) => e.id);
    expect(order.slice(0, 2)).toEqual([STOP_NOISE, STOP_TIME]);
    for (const { id, key } of CASES) {
      const e = estimator(id);
      expect(e.unit, id).toBe('pit-stop');
      expect(e.entries, id).toEqual([key]);
      expect(e.kind, id).toBe('quick');
      expect(e.version, id).toBe(1);
      expect(e.isolatedBy.trim().length, id).toBeGreaterThan(0);
    }
  });

  it("reads (ruling change 2026-11-24): stop-noise none; stop-time stop-noise's; repair and release-gap stop-noise's and stop-time's; no levelReads (Q1 b)", () => {
    expect(estimator(STOP_NOISE).reads).toEqual([]);
    expect(estimator(STOP_TIME).reads).toEqual([STOP_NOISE]);
    for (const id of [REPAIR, RELEASE_GAP]) expect([...estimator(id).reads].sort(), id).toEqual([STOP_NOISE, STOP_TIME].sort());
    for (const { id } of CASES) expect(estimator(id).levelReads ?? [], id).toEqual([]);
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
  const sessionTruth = sim.sessionTruth?.map((byRef) => Object.fromEntries(Object.entries(byRef).filter(([ref]) => own.has(ref.slice(ref.indexOf('|') + 1)))));
  return { ...sim, truth, ...(sessionTruth === undefined ? {} : { sessionTruth }) };
};

describe('pit-stop estimators: checkEstimator (C86; M1, M8 observe properties)', () => {
  for (const { id, values } of CASES) {
    it(`${id}: every estimator property (its reads' σ_stop and stop time given), recovering AI 3320 ms and person 2500 ms stop times, σ_stop 250, repair 5200, release gap 1500`, () => {
      const e = estimator(id);
      expect(() =>
        checkEstimator(e, {
          gen: statistics(e),
          simulate: (rng) => ownTruths(simulate(rng), e),
          noData: (profile) => e.measure(noDataSlice(profile), CTX),
          values,
          entries: ALL_ENTRIES,
          zeroPoints: ZERO_POINTS,
          ctx: CTX,
        }),
      ).not.toThrow();
    }, 600_000);
  }
});

describe('stop-time (the game\'s stationary time, routine stops only; R41, R52)', () => {
  it('recovers AI 3320 ms and the person\'s 2500 ms: the mean error over five draws of six races', () => {
    const errors = [11, 12, 13, 14, 15].map((seed) => {
      const sim = simulate(createRng(seed));
      const out = estimateOver(estimator(STOP_TIME), sim.sessions, valuesFor(STOP_TIME));
      return { ai: AI.map((d) => Math.abs(num(out[d]?.[STOP_MS]) - 3320)), person: Math.abs(num(out[PERSON]?.[STOP_MS]) - 2500) };
    });
    const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(errors.flatMap((e) => e.ai))).toBeLessThan(60);
    expect(mean(errors.map((e) => e.person))).toBeLessThan(120);
  });

  it('two 116 s outliers among 16.5 s stops move the centre < 0.1 s', () => {
    const e = estimator(STOP_TIME);
    const jitter = [-90, -60, -30, 0, 30, 60, 90];
    const normalStops: Stop[] = Array.from({ length: 14 }, (_, k) => ({ slot: 0, lap: 2 + 2 * k, stationaryMs: 16_500 + jitter[k % jitter.length]! }));
    const outliers: Stop[] = [30, 32].map((lap) => ({ slot: 0, lap, stationaryMs: 116_000 }));
    const seats = [SEATS[0]!];
    const without = observed(e, raceSlice({ ref: 'clean', seats, stops: normalStops }), valuesFor(STOP_TIME));
    const withOutliers = observed(e, raceSlice({ ref: 'outliers', seats, stops: [...normalStops, ...outliers] }), valuesFor(STOP_TIME));
    const a = without[ref(AI[0], STOP_MS)];
    const b = withOutliers[ref(AI[0], STOP_MS)];
    expect(a?.kind).toBe('normal');
    expect(b?.kind).toBe('normal');
    if (a?.kind !== 'normal' || b?.kind !== 'normal') return;
    expect(Math.abs(a.value - 16_500)).toBeLessThan(100);
    expect(Math.abs(b.value - a.value)).toBeLessThan(100);
  });

  it("a penalty-served stop, a repair, a double stack's second car and an unclassified stop never enter stopMs (or σ_stop)", () => {
    const base = routine();
    const [first, second] = doubleStack({ first: 3, second: 2, lap: 12, firstMs: 3320, afterMs: 500, gapMs: 1500, serviceMs: 3320 });
    const extra: Stop[] = [
      { slot: 0, lap: 10, stationaryMs: 13_320, penalty: true }, // AI 1 serves a stop-go
      { slot: 5, lap: 10, stationaryMs: 8_520, damage: 'repair' }, // AI 5 changes its front wing
      { slot: 4, lap: 10, stationaryMs: 9_000, damage: 'unclassified' }, // the person's damage not received (review I7)
      first, // AI 4, the first car of a double stack: routine
      second, // AI 3 waits for AI 4
    ];
    const before = raceSlice({ ref: 'r', seats: SEATS, stops: base, laps: 14 });
    const after = raceSlice({ ref: 'r', seats: SEATS, stops: [...base, ...extra], laps: 14 });
    for (const id of [STOP_TIME, STOP_NOISE]) {
      const e = estimator(id);
      const values = valuesFor(id);
      const key = id === STOP_TIME ? STOP_MS : NOISE_MS;
      const a = observed(e, before, values);
      const b = observed(e, after, values);
      for (const d of [AI[0], AI[4], PERSON, AI[2]]) {
        expect(b[ref(d, key)], `${id}: ${d}`).toBeDefined();
        expect(closeTo(b[ref(d, key)], a[ref(d, key)]), `${id}: ${d}`).toBe(true);
      }
    }
  });

  it('a stop whose damage realism hides is routine: it enters stopMs (R52)', () => {
    const e = estimator(STOP_TIME);
    const seats = [SEATS[0]!];
    const stops: Stop[] = [2, 4, 6].map((lap, k) => ({ slot: 0, lap, stationaryMs: 3220 + 100 * k }));
    const hidden: Stop = { slot: 0, lap: 8, stationaryMs: 3320 + 400, damage: 'hidden' };
    const a = observed(e, raceSlice({ ref: 'r', seats, stops }), valuesFor(STOP_TIME));
    const b = observed(e, raceSlice({ ref: 'r', seats, stops: [...stops, hidden] }), valuesFor(STOP_TIME));
    expect(closeTo(a[ref(AI[0], STOP_MS)], b[ref(AI[0], STOP_MS)])).toBe(false);
  });
});

describe('stop-time reads the learned σ_stop (ruling change 2026-11-24: no floor, no session MAD)', () => {
  const e = (): AnyEstimator => estimator(STOP_TIME);
  const at = (o: ReturnType<typeof observed>, d: ProfileId) => {
    const x = o[ref(d, STOP_MS)];
    if (x?.kind !== 'normal') throw new Error(`${d}: no normal stop-time observation`);
    return x;
  };
  const oneStopEach: Stop[] = [0, 1, 2, 3, 4, 5].map((slot) => ({ slot, lap: 3, stationaryMs: SEATS[slot]?.human !== undefined ? 2500 : 3320 }));

  it('a race with one stop per driver gives each stop-time observation the variance σ_stop² from the read value, not a floor', () => {
    const noiseOf: Record<ProfileId, number> = { [AI[0]]: 250, [AI[1]]: 400, [AI[2]]: 120, [AI[3]]: 300, [PERSON]: 180, [AI[4]]: 90 };
    const slice = raceSlice({ ref: 'one-stop', seats: SEATS, stops: oneStopEach });
    const obs = observed(e(), slice, populationValues({ noiseOf }));
    for (const [d, sigma] of Object.entries(noiseOf)) expect(at(obs, d).variance / sigma ** 2, d).toBeCloseTo(1, 6);
    // the same stops with another learned σ_stop: the variance follows the read value
    const moved = observed(e(), slice, populationValues({ noiseOf: { ...noiseOf, [AI[0]]: 500 } }));
    expect(at(moved, AI[0]).variance / 500 ** 2).toBeCloseTo(1, 6);
  });

  it('n routine stops inside the cutoff: the variance is σ_stop² / n', () => {
    const stops: Stop[] = [2, 4, 6, 8].map((lap, k) => ({ slot: 0, lap, stationaryMs: 3320 + [-60, 20, 50, -10][k]! }));
    const obs = observed(e(), raceSlice({ ref: 'four', seats: [SEATS[0]!], stops }), populationValues({ noiseOf: { [AI[0]]: 250 } }));
    expect(at(obs, AI[0]).variance / (250 ** 2 / 4)).toBeCloseTo(1, 6);
  });

  it("stop-time's outlier cutoff scales with the read σ_stop", () => {
    // ten tight stops (±30 ms: their own MAD about 20 ms) and one 800 ms slower
    const jitter = [-30, -20, -10, 0, 10, 20, 30, -15, 15, 0];
    const stops: Stop[] = [...jitter.map((j, k) => ({ slot: 0, lap: 2 + 2 * k, stationaryMs: 3320 + j })), { slot: 0, lap: 22, stationaryMs: 4120 }];
    const slice = raceSlice({ ref: 'cutoff', seats: [SEATS[0]!], stops });
    const mean = stops.reduce((s, x) => s + x.stationaryMs, 0) / stops.length;
    const centre = (sigma: number): number => at(observed(e(), slice, populationValues({ noiseOf: { [AI[0]]: sigma } })), AI[0]).value;
    // σ_stop 2 s: the 800 ms stop lies well inside the cutoff, so the centre is the plain mean
    const wide = centre(2000);
    expect(Math.abs(wide - mean)).toBeLessThan(0.01);
    // σ_stop 100 ms: the 800 ms stop lies beyond the cutoff, its pull clipped
    const tight = centre(100);
    expect(tight).toBeLessThan(mean - 30);
    expect(tight).toBeGreaterThan(3320);
    // a σ_stop between them gives a centre between them: the cutoff moves with the read value
    const middle = centre(300);
    expect(middle).toBeGreaterThan(tight + 1);
    expect(middle).toBeLessThan(wide - 1);
  });
});

describe('repair and release gap: their observation spread is the read σ_stop (ruling change 2026-11-24)', () => {
  it("repair's observation spread is σ_stop: one repair's variance σ_stop², following the read value", () => {
    const stops: Stop[] = [...[2, 4, 6].map((lap) => ({ slot: 0, lap, stationaryMs: 3320 })), { slot: 0, lap: 8, stationaryMs: 3320 + 7000, damage: 'repair' }];
    const slice = raceSlice({ ref: 'repair-spread', seats: [SEATS[0]!], stops });
    for (const sigma of [250, 400]) {
      const obs = observed(estimator(REPAIR), slice, populationValues({ stopTimes: true, noiseOf: { [AI[0]]: sigma } }))[ref(AI[0], REPAIR_MS)];
      expect(obs?.kind, String(sigma)).toBe('normal');
      if (obs?.kind !== 'normal') return;
      expect(obs.variance / sigma ** 2, String(sigma)).toBeCloseTo(1, 6);
    }
  });

  it("release gap's observation spread is σ_stop: one double stack's variance σ_stop², following the read value", () => {
    const [first, second] = doubleStack({ first: 0, second: 1, lap: 4, firstMs: 3320, afterMs: 800, gapMs: 1200, serviceMs: 3320 });
    const slice = raceSlice({ ref: 'gap-spread', seats: SEATS.slice(0, 2), stops: [...routine([0, 1]).filter((s) => s.lap !== 4), first, second] });
    for (const sigma of [250, 400]) {
      const obs = observed(estimator(RELEASE_GAP), slice, populationValues({ stopTimes: true, noiseOf: { [AI[0]]: 300, [AI[1]]: sigma } }))[ref(AI[1], RELEASE_GAP_MS)];
      expect(obs?.kind, String(sigma)).toBe('normal');
      if (obs?.kind !== 'normal') return;
      expect(obs.variance / sigma ** 2, String(sigma)).toBeCloseTo(1, 6);
    }
  });
});

describe('stop-noise reads nothing: a session with one stop gives no observation of σ_stop (ruling change 2026-11-24)', () => {
  it('one routine stop per driver: no stop-noise observation', () => {
    const stops: Stop[] = [0, 1, 2, 3, 4, 5].map((slot) => ({ slot, lap: 3, stationaryMs: SEATS[slot]?.human !== undefined ? 2500 : 3320 }));
    expect(Object.keys(observed(estimator(STOP_NOISE), raceSlice({ ref: 'one-stop', seats: SEATS, stops }), valuesFor(STOP_NOISE)))).toEqual([]);
  });
});

describe("a person's stops never move an AI value (R44, R60: the cut)", () => {
  for (const { id, values } of CASES) {
    it(`${id}: the person's stops 3 s slower change no AI driver's value and no AI population value`, () => {
      const e = estimator(id);
      const base = estimateOver(e, simulate(createRng(5)).sessions, values);
      const shifted = estimateOver(e, simulate(createRng(5), { personShiftMs: 3000 }).sessions, values);
      for (const p of [...AI, 'driver:ai-population'] as ProfileId[]) {
        const keys = Object.keys(base[p] ?? {});
        expect(keys.length, `${id}: ${p}`).toBeGreaterThan(0);
        for (const k of keys) expect(closeTo(shifted[p]?.[k], base[p]?.[k]), `${id}: ${p} ${k}`).toBe(true);
      }
      if (id === STOP_TIME) expect(num(shifted[PERSON]?.[STOP_MS])).toBeGreaterThan(num(base[PERSON]?.[STOP_MS]));
    }, 120_000);
  }
});

describe('repair (a repair stop teaches repairMs; R41, R62)', () => {
  const values = valuesFor(REPAIR);
  const routineAi1: Stop[] = [2, 4, 6].map((lap) => ({ slot: 0, lap, stationaryMs: 3320 }));
  const withRepair = raceSlice({ ref: 'repair', seats: [SEATS[0]!], stops: [...routineAi1, { slot: 0, lap: 8, stationaryMs: 3320 + 7000, damage: 'repair' }] });
  const withoutRepair = raceSlice({ ref: 'repair', seats: [SEATS[0]!], stops: routineAi1 });

  it("a repair stop's observation is its stationary time minus the driver's stop time", () => {
    const obs = observed(estimator(REPAIR), withRepair, values)[ref(AI[0], REPAIR_MS)];
    expect(obs?.kind).toBe('normal');
    if (obs?.kind !== 'normal') return;
    expect(Math.abs(obs.value - 7000)).toBeLessThan(1);
    expect(obs.sensitivities[ref(AI[0], STOP_MS)]).toBeCloseTo(-1, 9);
  });

  it('a repair stop teaches repairMs: the driver\'s value moves toward the 7 s it showed', () => {
    const e = estimator(REPAIR);
    const taught = num(estimateOver(e, [withRepair], values)[AI[0]]?.[REPAIR_MS]);
    const untaught = num(estimateOver(e, [withoutRepair], values)[AI[0]]?.[REPAIR_MS]);
    expect(taught).toBeGreaterThan(untaught);
    expect(taught).toBeLessThanOrEqual(7000);
  });

  it("a session with one repair keeps repairMs's τs at the population's (R62: within the spread of log τ between profiles)", () => {
    const out = estimateOver(estimator(REPAIR), [withRepair], values);
    for (const suffix of ['tauRound', 'tauSession'] as const) {
      const key: EntryKey = `${REPAIR_MS}.${suffix}`;
      const own = num(out[AI[0]]?.[key]);
      const population = num(out['driver:ai-population']?.[key] ?? values['driver:ai-population']?.[key]);
      const spread = num(out['driver:ai-population']?.[`${key}.tauBetween`] ?? values['driver:ai-population']?.[`${key}.tauBetween`]);
      expect(Math.abs(Math.log(own / population)), key).toBeLessThanOrEqual(spread);
    }
  });
});

describe('release-gap (a double stack teaches releaseGapMs; math §2.4, R41)', () => {
  it("the second car's observation: (its box exit − its stop time) − the first car's box exit", () => {
    const [first, second] = doubleStack({ first: 0, second: 1, lap: 4, firstMs: 3320, afterMs: 800, gapMs: 1200, serviceMs: 3320 });
    const slice = raceSlice({ ref: 'stack', seats: SEATS.slice(0, 2), stops: [...routine([0, 1]).filter((s) => s.lap !== 4), first, second] });
    const obs = observed(estimator(RELEASE_GAP), slice, valuesFor(RELEASE_GAP));
    const gap = obs[ref(AI[1], RELEASE_GAP_MS)];
    expect(gap?.kind).toBe('normal');
    if (gap?.kind !== 'normal') return;
    expect(Math.abs(gap.value - 1200)).toBeLessThan(1);
    expect(gap.sensitivities[ref(AI[1], STOP_MS)]).toBeCloseTo(-1, 9);
    // the first car waits for nobody: no gap of its own
    expect(obs[ref(AI[0], RELEASE_GAP_MS)]).toBeUndefined();
  });

  it('teammates one after the other (no overlap) teach no release gap', () => {
    const stops: Stop[] = [...routine([0, 1]).filter((s) => s.lap !== 4), { slot: 0, lap: 4, stationaryMs: 3320 }, { slot: 1, lap: 4, arriveMs: 30_000, stationaryMs: 3320 }];
    const obs = observed(estimator(RELEASE_GAP), raceSlice({ ref: 'apart', seats: SEATS.slice(0, 2), stops }), valuesFor(RELEASE_GAP));
    expect(obs[ref(AI[0], RELEASE_GAP_MS)]).toBeUndefined();
    expect(obs[ref(AI[1], RELEASE_GAP_MS)]).toBeUndefined();
  });
});

describe('the four entries are kind 1 with their own levels (R62)', () => {
  it('every estimate gives each driver with data its own round and session τ of its entry', () => {
    const sim = simulate(createRng(3));
    for (const { id, key, values } of CASES) {
      const out = estimateOver(estimator(id), sim.sessions, values);
      for (const d of [AI[0], AI[1]]) {
        const own: Readonly<Record<EntryKey, ProfileValue>> = out[d] ?? {};
        expect(num(own[`${key}.tauRound`]), `${id}: ${d}`).toBeGreaterThan(0);
        expect(num(own[`${key}.tauSession`]), `${id}: ${d}`).toBeGreaterThan(0);
      }
      expect(KEYS).toContain(key);
    }
  }, 120_000);
});

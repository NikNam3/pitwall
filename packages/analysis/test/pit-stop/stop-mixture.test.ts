// R87 (run5 revision §2.4, §2.5; math §2.4, §8.2; entry keys "Added by the run5 revision", "Retired"; C62a, C86): a
// stop's stationary time is a mixture of three discrete levels of the track (`pit-stop.levelMs.<i>`, ordered, with a
// jitter `pit-stop.levelJitterMs`), the level drawn by the track's log-odds against level 3 (`pit-stop.levelOdds.<i>`,
// the race's shift its session level), plus the driver role's odds relative to the track's
// (`pit-stop.driverLevelOdds.<i>`, AI parent the zero points ai-stop-odds-<i>-0, a person's driver defaults'). The
// estimators: `pit-stop.stop-levels` (a block: one mixture fit over every routine AI stop), `pit-stop.stop-odds` (the
// track's odds, AI stage), `pit-stop.driver-stop-odds` (both stages, reading the track's odds as a session value), both
// odds estimators emitting `categorical` observations (lane CHAIN refines them jointly). `pit-stop.stopMs` and
// `pit-stop.noiseMs` are retired with their generated τs. Recovery of planted levels and odds (this file's own numbers,
// never research values, user 2026-11-24); label order by the ordering, from distinct starts.
import { describe, expect, it } from 'vitest';
import type { EntryDeclaration, EntryKey, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import { chainOrder, createRng, type CategoricalObservation, type DeepReadonly, type Estimator, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { ALL_ENTRIES, PIT_STOP_ESTIMATORS, PIT_STOP_NEUTRAL, ZERO_POINTS } from '../../src/index.ts';
import { checkEstimator } from '../../../engine/test/support/estimator-properties.ts';
import {
  declaredPopulations,
  DRIVER_ODDS,
  DRIVER_STOP_ODDS,
  driverOddsValues,
  flatPosterior,
  JITTER_MS,
  jointOf,
  LEVEL_MS,
  LEVEL_ODDS,
  levelValues,
  merged,
  MIXTURE_KEYS,
  mixtureNoData,
  mixtureRace,
  mixtureStatistics,
  mixtureValuesFor,
  PLANTED,
  probabilitiesOf,
  RETIRED,
  simulateMixture,
  STOP_LEVELS,
  STOP_ODDS,
  TRACK,
  trackOddsValues,
} from './mixture.ts';
import { AI, CTX, doubleStack, num, PERSON, raceSlice, ref, SEATS, type Stop } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const estimator = (id: string): AnyEstimator => {
  const e = (PIT_STOP_ESTIMATORS as readonly AnyEstimator[]).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  return e;
};

const entry = (key: EntryKey): EntryDeclaration => {
  const d = ALL_ENTRIES.find((e) => e.key === key);
  if (d === undefined) throw new Error(`no entry ${key}`);
  return d;
};

const declared = (key: EntryKey): { value: number; spread: number } => {
  const d = entry(key);
  if (!('value' in d.declared) || !d.declared.value.known) throw new Error(`${key}: no declared number`);
  return { value: d.declared.value.value, spread: d.declared.spread };
};

const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const statOf = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[]): unknown => slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);

const estimateOver = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[], values: Readonly<ProfileValues>): ProfileValues => {
  const read = lookup(values);
  return e.estimate(statOf(e, slices), read, read, CTX);
};

const observed = (e: AnyEstimator, slice: DeepReadonly<SessionSlice>, values: Readonly<ProfileValues>): Record<ValueRef, Observation> => e.observe(e.measure(slice, CTX), lookup(values), CTX).values;

const categorical = (o: Observation | undefined, what: string): CategoricalObservation => {
  expect(o?.kind, what).toBe('categorical');
  if (o?.kind !== 'categorical') throw new Error(`${what}: not categorical`);
  return o;
};

/** The zero point whose key is `key` (one per key: ai-stop-odds-1-0, ai-stop-odds-2-0). */
const zeroPointOf = (key: EntryKey): string => {
  const zp = ZERO_POINTS.find((z) => z.key === key);
  if (zp === undefined) throw new Error(`no zero point of ${key}`);
  return zp.id;
};

describe('R87 declarations (entry keys "Added by the run5 revision"; C62a)', () => {
  it('every mixture key is a `pit-stop` kind-1 entry that teaches races', () => {
    for (const key of MIXTURE_KEYS) {
      const d = entry(key);
      expect(d.owner, key).toBe('pit-stop');
      expect(d.kind, key).toBe(1);
      expect(d.teaches, key).toEqual(['race']);
    }
  });

  it('levels: track entries (each), ms, [1500, 6000], declared in level order 2500 < 2900 < 3330, each ± 300', () => {
    const values = LEVEL_MS.map((k) => declared(k));
    for (const key of LEVEL_MS) {
      const d = entry(key);
      expect([d.type, d.scope, d.unit, d.range], key).toEqual(['track', 'each', 'ms', [1500, 6000]]);
    }
    expect(values.map((v) => v.value)).toEqual([2500, 2900, 3330]);
    expect(values.map((v) => v.spread)).toEqual([300, 300, 300]);
  });

  it('jitter: a track entry (each), ms, [0, 500], 20 ± 20', () => {
    const d = entry(JITTER_MS);
    expect([d.type, d.scope, d.unit, d.range]).toEqual(['track', 'each', 'ms', [0, 500]]);
    expect(declared(JITTER_MS)).toEqual({ value: 20, spread: 20 });
  });

  it("the track's odds: track entries (each), logOdds, [−6, 6], −1.58 and −1.33, each ± 1", () => {
    for (const key of LEVEL_ODDS) {
      const d = entry(key);
      expect([d.type, d.scope, d.unit, d.range], key).toEqual(['track', 'each', 'logOdds', [-6, 6]]);
    }
    expect(LEVEL_ODDS.map((k) => declared(k))).toEqual([
      { value: -1.58, spread: 1 },
      { value: -1.33, spread: 1 },
    ]);
  });

  it("a driver role's odds: driver entries (each, both frames), logOdds, [−6, 6], 0 ± 3 (range / 4)", () => {
    for (const key of DRIVER_ODDS) {
      const d = entry(key);
      expect([d.type, d.scope, d.frames, d.unit, d.range], key).toEqual(['driver', 'each', 'both', 'logOdds', [-6, 6]]);
      expect(declared(key), key).toEqual({ value: 0, spread: 3 });
    }
  });

  it('the neutral starts of the levels are distinct and in level order (from-neutral check: distinct starts)', () => {
    const starts = LEVEL_MS.map((k) => {
      const n = PIT_STOP_NEUTRAL[k];
      if (n === undefined || !('value' in n)) throw new Error(`${k}: no neutral start`);
      return n.value;
    });
    expect(starts[0]).toBeLessThan(starts[1] as number);
    expect(starts[1]).toBeLessThan(starts[2] as number);
  });

  it('pit-stop.stopMs and pit-stop.noiseMs are retired, with every generated key of theirs (run5 revision §2.5)', () => {
    for (const r of RETIRED) {
      const left = ALL_ENTRIES.filter((e) => e.key === r || e.key.startsWith(`${r}.`) || e.key.startsWith(`${r}#`)).map((e) => e.key);
      expect(left, r).toEqual([]);
    }
    expect(Object.keys(PIT_STOP_NEUTRAL).filter((k) => RETIRED.some((r) => k === r || k.startsWith(`${r}.`)))).toEqual([]);
  });
});

describe('R87 estimators: ids, reads, chain order, parents (C62a; R40, R44, R88)', () => {
  it('the unit: stop-levels, stop-odds, driver-stop-odds, repair, release-gap (stop-time and stop-noise gone)', () => {
    expect(PIT_STOP_ESTIMATORS.map((e) => e.id).sort()).toEqual([DRIVER_STOP_ODDS, 'pit-stop.release-gap', 'pit-stop.repair', STOP_LEVELS, STOP_ODDS].sort());
  });

  it('stop-levels is one block of the three levels and the jitter, its reason stated; it reads nothing', () => {
    const e = estimator(STOP_LEVELS);
    expect(e.entries).toEqual(expect.arrayContaining([...LEVEL_MS, JITTER_MS]));
    expect((e.blockBecause ?? '').trim().length).toBeGreaterThan(0);
    expect(e.reads).toEqual([]);
    expect(e.isolatedBy.trim().length).toBeGreaterThan(0);
  });

  it("stop-odds holds the track's odds, reads the levels and subtracts the driver roles' odds (R44)", () => {
    const e = estimator(STOP_ODDS);
    expect(e.entries).toEqual(expect.arrayContaining([...LEVEL_ODDS]));
    expect(e.reads).toEqual([STOP_LEVELS]);
    expect(e.subtracts ?? []).toEqual(expect.arrayContaining([...DRIVER_ODDS]));
  });

  it("driver-stop-odds holds a driver role's odds, reads the levels and the track's odds, the latter as a session value (levelReads, R88)", () => {
    const e = estimator(DRIVER_STOP_ODDS);
    expect(e.entries).toEqual(expect.arrayContaining([...DRIVER_ODDS]));
    expect([...e.reads].sort()).toEqual([STOP_LEVELS, STOP_ODDS].sort());
    expect(e.levelReads ?? []).toEqual([STOP_ODDS]);
  });

  it('chain order: stop-levels, then stop-odds, then driver-stop-odds', () => {
    const order = chainOrder(PIT_STOP_ESTIMATORS as readonly AnyEstimator[]).map((e) => e.id);
    expect(order.indexOf(STOP_LEVELS)).toBeLessThan(order.indexOf(STOP_ODDS));
    expect(order.indexOf(STOP_ODDS)).toBeLessThan(order.indexOf(DRIVER_STOP_ODDS));
  });

  it('parents (entry keys): a track value its population\'s same key; an AI driver\'s odds its zero point, a person\'s driver defaults\'', () => {
    for (const key of [...LEVEL_MS, JITTER_MS]) expect(estimator(STOP_LEVELS).parents[key], key).toEqual({ track: { profile: 'track:population', key }, trackPopulation: null });
    for (const key of LEVEL_ODDS) expect(estimator(STOP_ODDS).parents[key], key).toEqual({ track: { profile: 'track:population', key }, trackPopulation: null });
    for (const key of DRIVER_ODDS) {
      expect(estimator(DRIVER_STOP_ODDS).parents[key], key).toEqual({ aiDriver: { zeroPoint: zeroPointOf(key) }, person: { profile: 'driver:defaults', key }, aiPopulation: null, driverDefaults: null });
    }
  });

  it("repair and release-gap read no retired estimator, and bump their version (D16: their input changed)", () => {
    for (const id of ['pit-stop.repair', 'pit-stop.release-gap']) {
      const e = estimator(id);
      expect(e.reads, id).not.toContain('pit-stop.stop-time');
      expect(e.reads, id).not.toContain('pit-stop.stop-noise');
      expect(e.version, id).toBeGreaterThanOrEqual(2);
    }
  });
});

/** Two AI cars and the person on track 3: AI 1 stops at each level once, AI 2 at 2700 (between levels 1 and 2) and twice at 3330. */
const SMALL_SEATS = [SEATS[0]!, SEATS[1]!, SEATS[4]!];
const AI_STOPS: Stop[] = [
  { slot: 0, lap: 2, stationaryMs: 2500 },
  { slot: 0, lap: 4, stationaryMs: 2900 },
  { slot: 0, lap: 6, stationaryMs: 3330 },
  { slot: 1, lap: 2, stationaryMs: 2700 },
  { slot: 1, lap: 4, stationaryMs: 3330 },
  { slot: 1, lap: 6, stationaryMs: 3330 },
];
const PERSON_STOPS: Stop[] = [2, 4, 6].map((lap) => ({ slot: 2, lap, stationaryMs: 2500 }));
const READ_LEVELS = [2500, 2900, 3330];
const READ_JITTER = 20;
const AI_ODDS: Readonly<Record<ProfileId, readonly number[]>> = { [AI[0]]: [0.4, -0.2], [AI[1]]: [0, 0], [PERSON]: [2, 1] };
const READ_TRACK_ODDS = [-1.0, -0.5];
const SMALL_VALUES = merged(declaredPopulations(), levelValues(TRACK, READ_LEVELS, READ_JITTER), driverOddsValues(AI_ODDS), trackOddsValues(READ_TRACK_ODDS));

/** Pairs each expected event (its posterior and offsets) with one row of the observation, by value; returns the row indices. */
const matchEvents = (o: CategoricalObservation, expected: readonly { posterior: number[]; offsets: number[] }[]): number[] => {
  const free = new Set(o.posteriors.map((_, i) => i));
  return expected.map((x, n) => {
    const i = [...free].find((k) => x.posterior.every((p, l) => Math.abs((o.posteriors[k]?.[l] ?? Number.NaN) - p) < 1e-9) && x.offsets.every((f, j) => Math.abs((o.offsets[k]?.[j] ?? Number.NaN) - f) < 1e-9));
    expect(i, `event ${n}: posterior ${x.posterior.join(', ')}, offsets ${x.offsets.join(', ')}`).toBeDefined();
    free.delete(i as number);
    return i as number;
  });
};

describe("stop-odds: one categorical observation of the track's odds per race (R87; CategoricalObservation)", () => {
  const slice = raceSlice({ ref: 'cat', seats: SMALL_SEATS, stops: [...AI_STOPS, ...PERSON_STOPS], track: TRACK });
  // evaluated in each test, so a missing estimator fails each test on its own
  const obsOf = (): Record<ValueRef, Observation> => observed(estimator(STOP_ODDS), slice, SMALL_VALUES);

  it('keyed under both odds of the track, the same object; three levels; joint in level order', () => {
    const obs = obsOf();
    const [r1, r2] = jointOf(TRACK, LEVEL_ODDS);
    const o = categorical(obs[r1!], r1!);
    expect(obs[r2!]).toBe(o);
    expect(o.levels).toBe(3);
    expect(o.joint).toEqual(jointOf(TRACK, LEVEL_ODDS));
  });

  it("one event per routine AI stop (the person's stops never enter the track's fit), each its flat-prior posterior at the read levels and jitter, its offsets the stopping role's odds", () => {
    const obs = obsOf();
    const o = categorical(obs[ref(TRACK, LEVEL_ODDS[0])], 'track odds');
    expect(o.posteriors).toHaveLength(AI_STOPS.length);
    for (const row of o.posteriors) expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    const driverOf = (slot: number): ProfileId => SMALL_SEATS[slot]!.ai as ProfileId;
    matchEvents(o, AI_STOPS.map((s) => ({ posterior: flatPosterior(s.stationaryMs, READ_LEVELS, READ_JITTER), offsets: [...(AI_ODDS[driverOf(s.slot)] as number[])] })));
  });

  it('a stop at a level time is that level beyond doubt; 2700 ms lies between levels 1 and 2', () => {
    const obs = obsOf();
    const o = categorical(obs[ref(TRACK, LEVEL_ODDS[0])], 'track odds');
    const firsts = o.posteriors.map((row) => row[0] as number);
    expect(firsts.filter((p) => p > 0.999)).toHaveLength(1);
    const between = o.posteriors.find((row) => (row[0] as number) > 0.01 && (row[1] as number) > 0.01);
    expect(between).toBeDefined();
  });

  it('its sensitivities: each read level and the jitter, one per event and level, the secants of the posteriors (math §8.1)', () => {
    const obs = obsOf();
    const o = categorical(obs[ref(TRACK, LEVEL_ODDS[0])], 'track odds');
    const idx = matchEvents(o, AI_STOPS.map((s) => ({ posterior: flatPosterior(s.stationaryMs, READ_LEVELS, READ_JITTER), offsets: [...(AI_ODDS[(SMALL_SEATS[s.slot]!.ai as ProfileId)] as number[])] })));
    for (const key of [...LEVEL_MS, JITTER_MS]) {
      const s = o.sensitivities[ref(TRACK, key)];
      expect(s, key).toBeDefined();
      expect(s?.length, key).toBe(o.posteriors.length);
      for (const row of s ?? []) expect(row.length, key).toBe(3);
    }
    // the 2700 ms stop (AI 2's first): its posterior's change with level 2's time, against a central difference
    const k = AI_STOPS.findIndex((s) => s.stationaryMs === 2700);
    const h = 1e-3;
    const up = flatPosterior(2700, [2500, 2900 + h, 3330], READ_JITTER);
    const down = flatPosterior(2700, [2500, 2900 - h, 3330], READ_JITTER);
    const sens = o.sensitivities[ref(TRACK, LEVEL_MS[1])]?.[idx[k]!] ?? [];
    for (let l = 0; l < 3; l++) expect(Math.abs((sens[l] ?? Number.NaN) - ((up[l] as number) - (down[l] as number)) / (2 * h)), `level ${l + 1}`).toBeLessThan(1e-4);
  });

  it('a race with only human-driven stops gives no observation of the track\'s odds (AI stage on AI frames)', () => {
    const human = observed(estimator(STOP_ODDS), raceSlice({ ref: 'human-only', seats: [SEATS[4]!], stops: PERSON_STOPS.map((s) => ({ ...s, slot: 0 })), track: TRACK }), SMALL_VALUES);
    expect(human[ref(TRACK, LEVEL_ODDS[0])]).toBeUndefined();
  });
});

describe("driver-stop-odds: one categorical observation per driver role, against the track's session odds (R87, R88)", () => {
  const slice = raceSlice({ ref: 'cat-d', seats: SMALL_SEATS, stops: [...AI_STOPS, ...PERSON_STOPS], track: TRACK });
  const obsOf = (): Record<ValueRef, Observation> => observed(estimator(DRIVER_STOP_ODDS), slice, SMALL_VALUES);

  it("each role's observation keyed under both of its odds (the same object), its events its own routine stops, the person's included", () => {
    const obs = obsOf();
    const stopsOf = (slot: number) => [...AI_STOPS, ...PERSON_STOPS].filter((s) => s.slot === slot);
    for (const [slot, driver] of [
      [0, AI[0]],
      [1, AI[1]],
      [2, PERSON],
    ] as const) {
      const [r1, r2] = jointOf(driver, DRIVER_ODDS);
      const o = categorical(obs[r1!], driver);
      expect(obs[r2!], driver).toBe(o);
      expect(o.levels).toBe(3);
      expect(o.joint).toEqual(jointOf(driver, DRIVER_ODDS));
      expect(o.posteriors, driver).toHaveLength(stopsOf(slot).length);
      // offsets: what the values outside the role's odds add, the track's odds as read (their session value, R88)
      matchEvents(o, stopsOf(slot).map((s) => ({ posterior: flatPosterior(s.stationaryMs, READ_LEVELS, READ_JITTER), offsets: [...READ_TRACK_ODDS] })));
    }
  });

  it("non-routine stops teach no odds: a served penalty, a repair, a double stack's second car", () => {
    const [first, second] = doubleStack({ first: 0, second: 1, lap: 10, firstMs: 3330, afterMs: 500, gapMs: 1500, serviceMs: 3330 });
    const extra: Stop[] = [{ slot: 0, lap: 8, stationaryMs: 13_330, penalty: true }, { slot: 1, lap: 8, stationaryMs: 8_500, damage: 'repair' }, first, second];
    const withExtra = observed(estimator(DRIVER_STOP_ODDS), raceSlice({ ref: 'cat-d', seats: SMALL_SEATS, stops: [...AI_STOPS, ...PERSON_STOPS, ...extra], laps: 12, track: TRACK }), SMALL_VALUES);
    // AI 1's only extra routine stop is the first car of the double stack
    expect(categorical(withExtra[ref(AI[0], DRIVER_ODDS[0])], 'AI 1').posteriors).toHaveLength(4);
    expect(categorical(withExtra[ref(AI[1], DRIVER_ODDS[0])], 'AI 2').posteriors).toHaveLength(3);
  });
});

describe('stop-levels: recovery of planted levels and jitter, label order by the ordering (R87)', () => {
  const draw = (seed: number, levelMs: readonly number[]) =>
    Array.from({ length: 6 }, (_, i) => mixtureRace(createRng(seed * 31 + i), `lv-${seed}-${i}`, { oddsOf: () => [0, 0], levelMs, trackOdds: [-0.3, -0.3] }).slice);

  for (const levelMs of [PLANTED.levelMs, [2300, 2750, 3550]] as const) {
    it(`levels ${levelMs.join(' / ')} ms come back in level order from the declared (distinct) starts, the jitter too`, () => {
      const out = estimateOver(estimator(STOP_LEVELS), draw(7, levelMs), mixtureValuesFor(STOP_LEVELS));
      const got = LEVEL_MS.map((k) => num(out[TRACK]?.[k]));
      expect(got[0]).toBeLessThan(got[1] as number);
      expect(got[1]).toBeLessThan(got[2] as number);
      got.forEach((g, i) => expect(Math.abs(g - (levelMs[i] as number)), LEVEL_MS[i]).toBeLessThan(15));
      expect(Math.abs(num(out[TRACK]?.[JITTER_MS]) - PLANTED.jitterMs)).toBeLessThan(10);
    });
  }

  it("a person's stops never move the track's levels (human stops do not enter the track fit; the cut)", () => {
    const slices = draw(9, PLANTED.levelMs);
    const withPerson = slices.map((s, i) =>
      mixtureRace(createRng(9 * 31 + i), `lv-9-${i}`, { oddsOf: () => [0, 0], levelMs: PLANTED.levelMs, trackOdds: [-0.3, -0.3], extra: [2, 4, 6].map((lap) => ({ slot: 4, lap: lap + 30, stationaryMs: 2200 })) }).slice,
    );
    const a = estimateOver(estimator(STOP_LEVELS), slices, mixtureValuesFor(STOP_LEVELS));
    const b = estimateOver(estimator(STOP_LEVELS), withPerson, mixtureValuesFor(STOP_LEVELS));
    for (const key of [...LEVEL_MS, JITTER_MS]) expect(num(b[TRACK]?.[key]), key).toBeCloseTo(num(a[TRACK]?.[key]), 6);
  });
});

describe("stop-odds and driver-stop-odds: recovery of planted odds (R87)", () => {
  it("the track's odds come back from six races (planted −1.2 / −0.9, each race shifted ± 0.3)", () => {
    const sim = simulateMixture(STOP_ODDS)(createRng(21));
    const out = estimateOver(estimator(STOP_ODDS), sim.sessions, sim.values ?? {});
    LEVEL_ODDS.forEach((k, i) => expect(Math.abs(num(out[TRACK]?.[k]) - (PLANTED.odds[i] as number)), k).toBeLessThan(0.6));
  });

  it('a person whose every stop sits at level 1 learns it: level 1 is its likely level, far above an AI driver\'s', () => {
    const slices = Array.from({ length: 3 }, (_, i) =>
      mixtureRace(createRng(40 + i), `p1-${i}`, { oddsOf: (slot) => (slot === 4 ? [8, -8] : [0, 0]) }).slice,
    );
    const out = estimateOver(estimator(DRIVER_STOP_ODDS), slices, mixtureValuesFor(DRIVER_STOP_ODDS));
    const pOf = (d: ProfileId): number => probabilitiesOf(PLANTED.odds.map((t, j) => t + num(out[d]?.[DRIVER_ODDS[j]!])))[0] as number;
    expect(pOf(PERSON)).toBeGreaterThan(0.8);
    expect(pOf(PERSON)).toBeGreaterThan(pOf(AI[0]) + 0.4);
  });

  it("AI drivers planted at the track's odds (their zero points) stay near 0", () => {
    const slices = Array.from({ length: 4 }, (_, i) => mixtureRace(createRng(60 + i), `ai0-${i}`, { oddsOf: () => [0, 0] }).slice);
    const out = estimateOver(estimator(DRIVER_STOP_ODDS), slices, mixtureValuesFor(DRIVER_STOP_ODDS));
    for (const d of AI) for (const k of DRIVER_ODDS) expect(Math.abs(num(out[d]?.[k])), `${d} ${k}`).toBeLessThan(0.8);
  });

  it("a person's stops never move the track's odds (AI stage) nor any AI driver's", () => {
    const base = Array.from({ length: 3 }, (_, i) => mixtureRace(createRng(70 + i), `cut-${i}`, { oddsOf: () => [0, 0] }).slice);
    const shifted = Array.from({ length: 3 }, (_, i) => mixtureRace(createRng(70 + i), `cut-${i}`, { oddsOf: (slot) => (slot === 4 ? [-5, 5] : [0, 0]) }).slice);
    for (const id of [STOP_ODDS, DRIVER_STOP_ODDS]) {
      // the same random stream: only the person's levels differ
      const a = estimateOver(estimator(id), base, mixtureValuesFor(id));
      const b = estimateOver(estimator(id), shifted, mixtureValuesFor(id));
      const profiles = id === STOP_ODDS ? [TRACK, 'track:population'] : [...AI, 'driver:ai-population'];
      for (const p of profiles) for (const [k, v] of Object.entries(a[p] ?? {})) expect(num(b[p]?.[k] as ProfileValue), `${id}: ${p} ${k}`).toBeCloseTo(num(v), 6);
    }
  });
});

describe('the mixture estimators: checkEstimator (C86: combine associative, incremental = from scratch, subtract undoes combine, no data → parent ± spread, recovery)', () => {
  for (const id of [STOP_LEVELS, STOP_ODDS, DRIVER_STOP_ODDS]) {
    it(`${id}: every estimator property, recovering the planted values`, () => {
      const e = estimator(id);
      expect(() =>
        checkEstimator(e, {
          gen: mixtureStatistics(e),
          simulate: simulateMixture(id),
          noData: (profile) => e.measure(mixtureNoData(profile), CTX),
          values: mixtureValuesFor(id),
          entries: ALL_ENTRIES,
          zeroPoints: ZERO_POINTS,
          ctx: CTX,
          draws: 60,
        }),
      ).not.toThrow();
    }, 600_000);
  }
});

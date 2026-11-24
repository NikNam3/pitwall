// `wear-factors`' estimators (race model Plan 2 E12; math §2.2, §3.2, §4.2, §6.1, §8.1; design §8 "wear"; entry keys
// §1–§3; R31, R36, R42, R44, R46, R49, R57, R60, R61, R65, R68; C31, C62a, C86): the tyre factor (the AI field's wear
// in the mean of the four corners against 70 / usableLife over every track), the track's overall correction (the field
// on one track against the tyre factor), its correction per slick compound (the field's wear level, kind 1) and the
// driver's factor (a driver role's level against the leave-one-out field of its session and compound, R36: from wear
// data, never from a lap-time slope). Each held to `checkEstimator` and to its row's own tests.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type EntryKey, type ParentRef, type ProfileId, type ProfileKind, type ValueRef } from '@pitwall/domain';
import { chainOrder, createRng, type DeepReadonly, type Estimator, type ProfileValues, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import { ALL_ENTRIES, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import { WEAR_FACTORS_ESTIMATORS } from '../../src/wear-factors/index.ts';
import { checkEstimator, closeTo, type Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { learned } from '../shared/refine/support.ts';
import {
  aiCars,
  BETWEEN,
  CTX,
  DRIVER_TAU,
  dropCar,
  equalOf,
  FIELD_TAU,
  gauss,
  IDS,
  K,
  merged,
  namingOnly,
  NOISE,
  NOISE_TAU,
  num,
  plant,
  populationValues,
  readOf,
  ref,
  SLICKS,
  wearSession,
  type PlantCar,
  type SessionCar,
} from './support.ts';

type AnyEstimator = Estimator<unknown>;

/** The unit's estimator `id`; a missing one fails the test that needs it. */
const est = (id: string): AnyEstimator => {
  const e = WEAR_FACTORS_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`wear-factors defines no estimator ${id} (E12)`);
  return e;
};

/** Measures every slice and combines the statistics in order. */
const folded = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[]): unknown => slices.map((s) => e.measure(s, CTX)).reduce((a, s) => e.combine(a, s), e.empty);
/** `estimate` over `slices`, prior and read both `values` (C86: the prior is the declared parent). */
const estimateOver = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues): ProfileValues => {
  const read = readOf(values);
  return e.estimate(folded(e, slices), read, read, CTX);
};
/** The value of `profile`'s `key` in an estimate. */
const at = (out: ProfileValues, profile: ProfileId, key: EntryKey) => {
  const v = out[profile]?.[key];
  if (v === undefined) throw new Error(`the estimate holds no ${profile}|${key}`);
  return v;
};

// ---------------------------------------------------------------------------------------------------------------------
// The world the draws read: the tyre factor per compound, each track's corrections, each driver's factor

/** A fixed tyre factor per slick compound (the AI field's wear against the game's rate, about 0.64; research 26 §2). */
const F_FIXED: Readonly<Record<number, number>> = { 16: 0.62, 17: 0.63, 18: 0.66, 19: 0.68, 20: 0.7, 21: 0.72, 22: 0.6 };

/**
 * The values a draw reads: the populations, the tyre factors, each track's corrections and each driver's factor and lap
 * noise (`noise`, the draw's planted scatter; E12 Q1 (a): every wear observation's variance reads it), as learned
 * (small spreads).
 */
const worldValues = (o: {
  tyre?: Readonly<Record<number, number>>;
  overall?: Readonly<Record<number, number>>;
  perCompound?: Readonly<Record<number, Readonly<Record<number, number>>>>;
  drivers?: Readonly<Record<ProfileId, number>>;
  noise: number | Readonly<Record<ProfileId, number>>;
}): ProfileValues =>
  merged(
    populationValues(),
    Object.fromEntries(Object.entries(o.tyre ?? {}).map(([c, f]) => [`tyre:${c}`, { [K.tyre]: learned(f, 0.003) }])),
    Object.fromEntries(Object.entries(o.overall ?? {}).map(([t, x]) => [`track:${t}`, { [K.overall]: learned(x, 0.003) }])),
    Object.fromEntries(Object.entries(o.perCompound ?? {}).map(([t, byC]) => [`track:${t}`, Object.fromEntries(Object.entries(byC).map(([c, x]) => [K.compound(Number(c)), learned(x, 0.003)]))])),
    Object.fromEntries(
      Object.entries(o.drivers ?? {}).map(([p, d]) => [p, { [K.driver]: learned(d, 0.003), [K.lapNoise]: learned(typeof o.noise === 'number' ? o.noise : (o.noise[p] ?? NOISE.ai), 0.001) }]),
    ),
  );

/** Every AI driver of `cars` at factor 1 (the AI field). */
const atOne = (cars: readonly PlantCar[]): Record<ProfileId, number> => Object.fromEntries(cars.map((c) => [c.driver, 1]));

/** Arbitrary statistics as `measure` makes them: small sessions of AI cars (and a person), on two tracks and three slicks, at two race lengths. */
const genOf = (e: AnyEstimator): fc.Arbitrary<unknown> =>
  fc
    .record({
      uid: fc.uuid(),
      track: fc.constantFrom(3, 5),
      compounds: fc.constantFrom([16], [16, 18], [18, 20]),
      ratios: fc.array(fc.array(fc.double({ min: 0.3, max: 2, noNaN: true }), { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 3 }),
      human: fc.boolean(),
      kind: fc.constantFrom('race' as const, 'practice' as const),
      raceLength: fc.constantFrom('full' as const, 'short' as const),
    })
    .map((o) =>
      e.measure(
        wearSession({
          uid: o.uid,
          weekend: `w-${o.uid.slice(0, 4)}`,
          kind: o.kind,
          track: o.track,
          raceLength: o.raceLength,
          cars: o.ratios.map(
            (ratios, slot): SessionCar => ({
              slot,
              role: o.human && slot === 0 ? 'human' : 'ai',
              driver: o.human && slot === 0 ? 'driver:person:gen' : `driver:ai:${100 + slot}`,
              compound: o.compounds[slot % o.compounds.length] ?? 16,
              ratios,
            }),
          ),
        }),
        CTX,
      ),
    );

/** A draw's unique session prefix. */
const prefixOf = (rng: Rng, what: string): string => `${what}-${rng.int(0, 1_000_000_000)}`;

// ---------------------------------------------------------------------------------------------------------------------
// The draws of each estimator (the row's "recover" values)

const TYRE_COMPOUNDS = [16, 18, 20] as const;

/** The tyre factor: the AI field (every driver at 1, every correction 1) on two tracks, each compound's factor around 0.64. */
const simulateTyre = (rng: Rng): Simulated => {
  const F = Object.fromEntries(TYRE_COMPOUNDS.map((c) => [c, 0.64 * Math.exp(BETWEEN.tyre * gauss(rng))]));
  const cars = aiCars(9, (s) => TYRE_COMPOUNDS[s % 3] ?? 16);
  const p = plant(rng, { prefix: prefixOf(rng, 'tyre'), tracks: [3, 5], rounds: 3, cars, laps: 4, lapSd: 0.04, factor: (c) => F[c] ?? 1, correction: () => 1, driver: () => 1 });
  return {
    truth: Object.fromEntries(TYRE_COMPOUNDS.map((c) => [`tyre:${c}`, { [K.tyre]: F[c] ?? 1 }])),
    sessions: p.sessions,
    values: worldValues({ drivers: atOne(cars), noise: 0.04 }),
  };
};

const TC_TRACKS = [3, 5, 9] as const;

/** The track's overall correction: three tracks, each at its own correction around 1 on every compound, the tyre factors read. */
const simulateOverall = (rng: Rng): Simulated => {
  const O = Object.fromEntries(TC_TRACKS.map((t) => [t, Math.exp(BETWEEN.overall * gauss(rng))]));
  const cars = aiCars(6, (s) => TYRE_COMPOUNDS[s % 3] ?? 16);
  const p = plant(rng, { prefix: prefixOf(rng, 'overall'), tracks: TC_TRACKS, rounds: 2, cars, laps: 4, lapSd: 0.04, factor: (c) => F_FIXED[c] ?? 1, correction: (t) => O[t] ?? 1, driver: () => 1 });
  return {
    truth: Object.fromEntries(TC_TRACKS.map((t) => [`track:${t}`, { [K.overall]: O[t] ?? 1 }])),
    sessions: p.sessions,
    values: worldValues({ tyre: F_FIXED, drivers: atOne(cars), noise: 0.04 }),
  };
};

/** The track's correction of compound `c`: two tracks, its value around the track's overall correction, the field's level moving by round and session. */
const simulateCompound =
  (c: number) =>
  (rng: Rng): Simulated => {
    const tracks = [3, 5] as const;
    const O = Object.fromEntries(tracks.map((t) => [t, Math.exp(BETWEEN.overall * gauss(rng))]));
    const k = Object.fromEntries(tracks.map((t) => [t, (O[t] ?? 1) * Math.exp(BETWEEN.compound * gauss(rng))]));
    const cars = aiCars(6, () => c);
    const p = plant(rng, { prefix: prefixOf(rng, `tc${c}`), tracks, rounds: 6, cars, laps: 4, lapSd: 0.04, factor: () => F_FIXED[c] ?? 1, correction: (t) => k[t] ?? 1, driver: () => 1, fieldTau: FIELD_TAU });
    return {
      truth: Object.fromEntries(tracks.map((t) => [`track:${t}`, { [K.compound(c)]: k[t] ?? 1 }])),
      sessions: p.sessions,
      sessionTruth: p.field,
      values: merged(worldValues({ tyre: F_FIXED, overall: O, drivers: atOne(cars), noise: 0.04 }), { 'track:9999': { [K.overall]: learned(1.1, 0.02) } }),
    };
  };

const PERSON = 'driver:person:p1';
const AI_N = 14;

/** The driver's factor: 14 AI drivers (around 1, ai-wear-1) and one person (around driver defaults) on one track and compound, the field's and each role's levels moving. */
const simulateDriver = (rng: Rng): Simulated => {
  const cars: PlantCar[] = [...aiCars(AI_N, () => 16), { slot: AI_N, role: 'human', driver: PERSON, compound: 16 }];
  const logs = Array.from({ length: AI_N }, () => BETWEEN.ai * gauss(rng));
  const mean = logs.reduce((a, x) => a + x, 0) / AI_N;
  const d: Record<ProfileId, number> = Object.fromEntries(cars.filter((c) => c.role === 'ai').map((c, i) => [c.driver, Math.exp((logs[i] ?? 0) - mean)]));
  d[PERSON] = 1.25 * Math.exp(BETWEEN.person * gauss(rng));
  const p = plant(rng, {
    prefix: prefixOf(rng, 'driver'),
    tracks: [3],
    rounds: 6,
    cars,
    laps: 6,
    lapSd: 0.03,
    factor: () => F_FIXED[16] ?? 1,
    correction: () => 1.05,
    driver: (x) => d[x] ?? 1,
    fieldTau: FIELD_TAU,
    driverTau: DRIVER_TAU,
  });
  return {
    truth: Object.fromEntries(Object.entries(d).map(([x, v]) => [x, { [K.driver]: v }])),
    sessions: p.sessions,
    sessionTruth: p.drivers,
    values: worldValues({ tyre: F_FIXED, overall: { 3: 1 }, perCompound: { 3: { 16: 1.05 } }, drivers: d, noise: 0.03 }),
  };
};

const NOISE_PERSON = 'driver:person:n1';

/**
 * The lap noise (E12 Q1 (a)): 8 AI drivers (around the AI population's 0.03) and one person (around driver defaults'
 * 0.05), on two compounds, each driver's own log scatter of a lap's wear around its session's centre planted with its
 * round and session levels; the factors and levels move too, which the scatter around the centre never sees.
 */
const simulateLapNoise = (rng: Rng): Simulated => {
  const cars: PlantCar[] = [...aiCars(8, (s) => (s % 2 === 0 ? 16 : 18)), { slot: 8, role: 'human', driver: NOISE_PERSON, compound: 16 }];
  const sd: Record<ProfileId, number> = Object.fromEntries(cars.map((c) => [c.driver, Math.max(0.005, (c.role === 'ai' ? NOISE.ai : NOISE.person) + NOISE.between * gauss(rng))]));
  const d: Record<ProfileId, number> = Object.fromEntries(cars.map((c) => [c.driver, Math.exp((c.role === 'ai' ? BETWEEN.ai : BETWEEN.person) * gauss(rng))]));
  const p = plant(rng, {
    prefix: prefixOf(rng, 'noise'),
    tracks: [3, 5],
    rounds: 3,
    cars,
    laps: 6,
    lapSd: NOISE.ai,
    noise: (x) => sd[x] ?? NOISE.ai,
    noiseTau: NOISE_TAU,
    factor: (c) => F_FIXED[c] ?? 1,
    correction: () => 1.05,
    driver: (x) => d[x] ?? 1,
    fieldTau: FIELD_TAU,
    driverTau: DRIVER_TAU,
  });
  return {
    truth: Object.fromEntries(Object.entries(sd).map(([x, v]) => [x, { [K.lapNoise]: v }])),
    sessions: p.sessions,
    sessionTruth: p.noise,
    // the lap noise reads nothing: the populations only (its parents and between spreads)
    values: populationValues(),
  };
};

// ---------------------------------------------------------------------------------------------------------------------
// The entry-keys document's parents (§3)

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const DOC = readFileSync(join(ROOT, 'docs', 'superpowers', 'specs', '2026-11-22-race-model-entry-keys.md'), 'utf8');

/** §3's parents of `key` by kind, as the document's syntax gives them (`null`, `zeroPoint <id>`, `<profile> · <key>`, `same` = the key). */
const docParents = (key: EntryKey): Partial<Record<ProfileKind, ParentRef>> => {
  const start = DOC.indexOf('\n## 3. ');
  const end = DOC.indexOf('\n## ', start + 1);
  const row = DOC.slice(start, end === -1 ? undefined : end)
    .split('\n')
    .find((line) => line.startsWith(`| \`${key}\` |`));
  if (row === undefined) throw new Error(`entry keys §3 has no row for ${key}`);
  const cell = row.split(' | ')[1] ?? '';
  return Object.fromEntries(
    cell
      .replace(/\s*\|\s*$/, '')
      .split('; ')
      .map((part) => {
        const [kind, text = ''] = part.split(' = ');
        if (text === 'null') return [kind, null];
        const zero = /^zeroPoint (\S+)$/.exec(text);
        if (zero !== null) return [kind, { zeroPoint: zero[1] }];
        const m = /^(\S+) · (\S+)$/.exec(text);
        if (m === null) throw new Error(`${key}: not a parent: ${text}`);
        return [kind, { profile: m[1], key: m[2] === 'same' ? key : m[2] }];
      }),
  ) as Partial<Record<ProfileKind, ParentRef>>;
};

/** The catalogue's own (not generated, not per-setting) keys of estimator `id`. */
const ownKeys = (id: string): EntryKey[] => ALL_ENTRIES.filter((d) => d.estimator === id && !/\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/.test(d.key) && !d.key.includes('#')).map((d) => d.key);

const ALL_IDS = [IDS.lapNoise, IDS.tyre, IDS.overall, ...SLICKS.map(IDS.compound), IDS.driver];

/** `ids` as a sorted list (reads are a set: their order is not the row's). */
const sorted = (ids: Iterable<string>): string[] => [...ids].sort();

// ---------------------------------------------------------------------------------------------------------------------

describe('the estimators (entry keys §1, §3; design §8; R31)', () => {
  it('one estimator per entry: the lap noise, the tyre factor, the overall correction, the seven slick corrections, the driver factor; none for the inter and the wet (deferred, R31, R57)', () => {
    expect(WEAR_FACTORS_ESTIMATORS.map((e) => e.id).sort()).toEqual([...ALL_IDS].sort());
    expect(WEAR_FACTORS_ESTIMATORS.some((e) => e.entries.includes(K.compound(7)) || e.entries.includes(K.compound(8)))).toBe(false);
  });

  it('each holds its catalogue entry, is the unit\'s, version 1, and states its isolating measurement', () => {
    for (const id of ALL_IDS) {
      const e = est(id);
      expect(e.unit, id).toBe('wear-factors');
      expect(e.version, id).toBe(1);
      expect([...e.entries], id).toEqual(ownKeys(id));
      expect(e.isolatedBy.trim().length, id).toBeGreaterThan(0);
    }
  });

  it("reads: the lap noise none (first in the chain, E12 Q1 (a)); the tyre factor the lap noise; the overall correction the tyre factor and the lap noise; each compound's correction the overall one and the lap noise; the driver the tyre factor, the corrections and the lap noise; no levelReads (the table's row)", () => {
    expect([...est(IDS.lapNoise).reads]).toEqual([]);
    expect(sorted(est(IDS.tyre).reads)).toEqual(sorted([IDS.lapNoise]));
    expect(sorted(est(IDS.overall).reads)).toEqual(sorted([IDS.tyre, IDS.lapNoise]));
    for (const c of SLICKS) expect(sorted(est(IDS.compound(c)).reads), String(c)).toEqual(sorted([IDS.overall, IDS.lapNoise]));
    const driver = new Set(est(IDS.driver).reads);
    expect(driver.has(IDS.tyre)).toBe(true);
    expect(driver.has(IDS.lapNoise)).toBe(true);
    for (const c of SLICKS) expect(driver.has(IDS.compound(c)), String(c)).toBe(true);
    for (const r of driver) expect(ALL_IDS).toContain(r);
    for (const id of ALL_IDS) expect(est(id).levelReads ?? [], id).toEqual([]);
    expect(() => chainOrder(WEAR_FACTORS_ESTIMATORS)).not.toThrow();
    expect(chainOrder(WEAR_FACTORS_ESTIMATORS)[0]?.id).toBe(IDS.lapNoise);
  });

  it('parents exactly entry keys §3 (contract change 4)', () => {
    for (const id of ALL_IDS) {
      const e = est(id);
      for (const key of e.entries) expect(e.parents[key], key).toEqual(docParents(key));
    }
  });

  it("AI parent ai-wear-1: an AI driver's factor shrinks toward 1, a person's toward driver defaults (math §6.1)", () => {
    expect(est(IDS.driver).parents[K.driver]).toEqual({ aiDriver: { zeroPoint: 'ai-wear-1' }, person: { profile: 'driver:defaults', key: K.driver }, aiPopulation: null, driverDefaults: null });
    const out = est(IDS.driver).estimate(est(IDS.driver).measure(namingOnly('driver:ai:777'), CTX), readOf(populationValues()), readOf(populationValues()), CTX);
    expect(num(at(out, 'driver:ai:777', K.driver))).toBeCloseTo(1, 12);
    expect(at(out, 'driver:ai:777', K.driver).total).toBeCloseTo(BETWEEN.ai, 12);
  });

  it('every per-setting entry has its data-only group estimate (R68; review M1)', () => {
    for (const id of ALL_IDS) expect(typeof est(id).estimateGroup, id).toBe('function');
  });
});

describe('checkEstimator (C86; M8 observe properties)', () => {
  const base = { entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, ctx: CTX, draws: 100 };

  it('wear-factors.lap-noise: planted scatter recovered (each driver and each session), no data → parent ± spread', () => {
    const e = est(IDS.lapNoise);
    checkEstimator(e, { ...base, gen: genOf(e), simulate: simulateLapNoise, noData: (p) => e.measure(namingOnly(p), CTX), values: simulateLapNoise(createRng(1)).values ?? {} });
  }, 300_000);

  it('wear-factors.tyre', () => {
    const e = est(IDS.tyre);
    checkEstimator(e, { ...base, gen: genOf(e), simulate: simulateTyre, noData: (p) => e.measure(namingOnly(p), CTX), values: simulateTyre(createRng(1)).values ?? {} });
  }, 300_000);

  it('wear-factors.track-correction', () => {
    const e = est(IDS.overall);
    checkEstimator(e, { ...base, gen: genOf(e), simulate: simulateOverall, noData: (p) => e.measure(namingOnly(p), CTX), values: simulateOverall(createRng(1)).values ?? {} });
  }, 300_000);

  for (const c of SLICKS) {
    it(`wear-factors.track-correction-${c}`, () => {
      const e = est(IDS.compound(c));
      const simulate = simulateCompound(c);
      checkEstimator(e, { ...base, gen: genOf(e), simulate, noData: (p) => e.measure(namingOnly(p), CTX), values: simulate(createRng(1)).values ?? {} });
    }, 300_000);
  }

  it('wear-factors.driver', () => {
    const e = est(IDS.driver);
    checkEstimator(e, { ...base, gen: genOf(e), simulate: simulateDriver, noData: (p) => e.measure(namingOnly(p), CTX), values: simulateDriver(createRng(1)).values ?? {} });
  }, 300_000);
});

describe('the tyre factor (math §2.2; research 26 §2)', () => {
  const cars = aiCars(9, (s) => TYRE_COMPOUNDS[s % 3] ?? 16);
  const at064 = (shape: 'even' | 'uneven', seed = 3) =>
    plant(createRng(seed), { prefix: `f064-${shape}`, tracks: [3, 5, 9], rounds: 3, cars, laps: 5, lapSd: 0.03, factor: () => 0.64, correction: () => 1, driver: () => 1, shape }).sessions;
  const values = worldValues({ drivers: atOne(cars), noise: 0.03 });

  it('recover 0.64: the AI field at 0.64 × the game rate on every track gives each compound 0.64', () => {
    const out = estimateOver(est(IDS.tyre), at064('even'), values);
    for (const c of TYRE_COMPOUNDS) {
      const v = at(out, `tyre:${c}`, K.tyre);
      expect(Math.abs(num(v) - 0.64), String(c)).toBeLessThan(0.02);
      expect(Math.abs(num(v) - 0.64), String(c)).toBeLessThanOrEqual(2 * v.total);
    }
  });

  it('mean of four corners only: the worst corner at 1.34 × the mean (research 22\'s 0.86) changes nothing; the factor stays 0.64', () => {
    const even = estimateOver(est(IDS.tyre), at064('even'), values);
    const uneven = estimateOver(est(IDS.tyre), at064('uneven'), values);
    for (const c of TYRE_COMPOUNDS) {
      expect(num(at(uneven, `tyre:${c}`, K.tyre)), String(c)).toBeCloseTo(num(at(even, `tyre:${c}`, K.tyre)), 9);
      expect(Math.abs(num(at(uneven, `tyre:${c}`, K.tyre)) - 0.64), String(c)).toBeLessThan(0.02);
    }
  });

  it('slick values count only dry laps (R19, R23): a session in light rain at 1.5 × changes nothing', () => {
    const dry = at064('even');
    const rain = wearSession({ uid: 'rain', weekend: 'rain-w', track: 3, rain: true, cars: cars.map((c) => ({ ...c, ratios: [1.5 * 0.64, 1.5 * 0.64, 1.5 * 0.64] })) });
    const without = estimateOver(est(IDS.tyre), dry, values);
    const withRain = estimateOver(est(IDS.tyre), [...dry, rain], values);
    for (const c of TYRE_COMPOUNDS) expect(closeTo(at(withRain, `tyre:${c}`, K.tyre), at(without, `tyre:${c}`, K.tyre)), String(c)).toBe(true);
  });

  it("a rival's wear that realism hides is skipped, never read around (C8)", () => {
    const dry = at064('even');
    const hidden = wearSession({
      uid: 'hidden',
      weekend: 'hidden-w',
      track: 3,
      cars: [...cars.map((c) => ({ ...c, ratios: [0.64, 0.64, 0.64] })), { slot: 9, role: 'ai', driver: 'driver:ai:109', compound: 16, ratios: [2, 2, 2], hidden: true }],
    });
    const visible = wearSession({ uid: 'hidden', weekend: 'hidden-w', track: 3, cars: cars.map((c) => ({ ...c, ratios: [0.64, 0.64, 0.64] })) });
    const a = estimateOver(est(IDS.tyre), [...dry, hidden], values);
    const b = estimateOver(est(IDS.tyre), [...dry, visible], values);
    for (const c of TYRE_COMPOUNDS) expect(closeTo(at(a, `tyre:${c}`, K.tyre), at(b, `tyre:${c}`, K.tyre)), String(c)).toBe(true);
  });

  it('the inter and the wet never move (R31, R57): inter laps leave tyre:7 at its declared default', () => {
    const inter = aiCars(6, () => 7);
    const sessions = plant(createRng(5), { prefix: 'inter', tracks: [3], rounds: 3, cars: inter, laps: 4, lapSd: 0.03, factor: () => 1.1, correction: () => 1, driver: () => 1 }).sessions;
    const out = estimateOver(est(IDS.tyre), sessions, worldValues({ drivers: atOne(inter), noise: 0.03 }));
    const v = out['tyre:7']?.[K.tyre];
    if (v !== undefined) {
      expect(num(v)).toBe(0.64);
      expect(v.total).toBe(0.4);
    }
  });
});

describe('the field and the drivers (R36, R42, R46, R49; math §3.2)', () => {
  const ai = aiCars(8, () => 16);
  const person: PlantCar = { slot: 8, role: 'human', driver: PERSON, compound: 16 };
  const VALUES = worldValues({ tyre: F_FIXED, overall: { 3: 1 }, perCompound: { 3: { 16: 1.05 } }, drivers: { ...atOne(ai), [PERSON]: 1.25 }, noise: 0.03 });

  it("a session's field-wide wear swing goes to the compound's field level, not to every driver's", () => {
    // every car wears 1.10 × its learned prediction: the field's level moves, each driver stays at its learned value
    const swing = 1.1;
    const cars: SessionCar[] = ai.map((c, i) => ({ ...c, ratios: Array.from({ length: 6 }, (_, n) => (F_FIXED[16] ?? 1) * 1.05 * swing * (1 + 0.004 * (((i + n) % 3) - 1))) }));
    const slice = wearSession({ uid: 'swing', weekend: 'swing-w', track: 3, cars });
    const field = est(IDS.compound(16));
    const fieldObs = field.observe(field.measure(slice, CTX), readOf(VALUES), CTX).values[ref('track:3', K.compound(16))];
    expect(fieldObs?.kind).toBe('normal');
    if (fieldObs?.kind === 'normal') expect(Math.abs(fieldObs.value / (1.05 * swing) - 1)).toBeLessThan(0.01);
    const driver = est(IDS.driver);
    const obs = driver.observe(driver.measure(slice, CTX), readOf(VALUES), CTX).values;
    for (const c of ai) {
      const o = obs[ref(c.driver, K.driver)];
      expect(o?.kind, c.driver).toBe('normal');
      if (o?.kind === 'normal') expect(Math.abs(o.value - 1), c.driver).toBeLessThan(0.01);
    }
  });

  it("the field's level observation subtracts every learned value the wear formula holds for the lap, the drivers' factors too (R44)", () => {
    // every AI driver learned at 1.08 (allowed: ai-wear-1 is a parent, not a mean constraint); the laps wear exactly what
    // the learned values predict, so the field's own session value is the track's correction 1.05, not 1.05 × 1.08
    const values = worldValues({ tyre: F_FIXED, overall: { 3: 1 }, perCompound: { 3: { 16: 1.05 } }, drivers: Object.fromEntries(ai.map((c) => [c.driver, 1.08])), noise: 0.03 });
    const cars: SessionCar[] = ai.map((c, i) => ({ ...c, ratios: Array.from({ length: 6 }, (_, n) => (F_FIXED[16] ?? 1) * 1.05 * 1.08 * (1 + 0.004 * (((i + n) % 3) - 1))) }));
    const field = est(IDS.compound(16));
    const o = field.observe(field.measure(wearSession({ uid: 'sub', weekend: 'sub-w', track: 3, cars }), CTX), readOf(values), CTX).values[ref('track:3', K.compound(16))];
    expect(o?.kind).toBe('normal');
    if (o?.kind === 'normal') expect(Math.abs(o.value / 1.05 - 1)).toBeLessThan(0.01);
  });

  it('the driver against the field of its own session and compound: a swing of the compound-18 field moves no driver, on 18 or on 16 (R36)', () => {
    const mixed = aiCars(8, (s) => (s < 4 ? 16 : 18));
    const values = worldValues({ tyre: F_FIXED, overall: { 3: 1 }, perCompound: { 3: { 16: 1.05, 18: 1.05 } }, drivers: atOne(mixed), noise: 0.03 });
    // the cars on 18 wear 1.2 × their learned prediction, those on 16 exactly it
    const cars: SessionCar[] = mixed.map((c, i) => ({
      ...c,
      ratios: Array.from({ length: 6 }, (_, n) => (F_FIXED[c.compound] ?? 1) * 1.05 * (c.compound === 18 ? 1.2 : 1) * (1 + 0.004 * (((i + n) % 3) - 1))),
    }));
    const driver = est(IDS.driver);
    const obs = driver.observe(driver.measure(wearSession({ uid: 'mix', weekend: 'mix-w', track: 3, cars }), CTX), readOf(values), CTX).values;
    for (const c of mixed) {
      const o = obs[ref(c.driver, K.driver)];
      expect(o?.kind, c.driver).toBe('normal');
      if (o?.kind === 'normal') expect(Math.abs(o.value - 1), c.driver).toBeLessThan(0.01);
    }
  });

  it('a car with no learned values in the view leaves the field reference (R49): the other drivers observe as without it', () => {
    const cars: SessionCar[] = ai.map((c, i) => ({ ...c, ratios: Array.from({ length: 6 }, (_, n) => (F_FIXED[16] ?? 1) * 1.05 * (i === 5 ? 2 : 1) * (1 + 0.01 * (((i + 2 * n) % 5) - 2))) }));
    const slice = wearSession({ uid: 'r49', weekend: 'r49-w', track: 3, cars });
    const { [ai[5]?.driver ?? '']: _gone, ...rest } = VALUES;
    const driver = est(IDS.driver);
    const withCar = driver.observe(driver.measure(slice, CTX), readOf(rest), CTX).values;
    const without = driver.observe(driver.measure(dropCar(slice, 5), CTX), readOf(rest), CTX).values;
    for (const c of ai.filter((x) => x.slot !== 5)) expect(closeTo(withCar[ref(c.driver, K.driver)], without[ref(c.driver, K.driver)]), c.driver).toBe(true);
  });

  it("a person's wear moves no AI value (the cut; R46: the AI stage's field holds AI laps only)", () => {
    const rounds = (cars: readonly PlantCar[]) =>
      plant(createRng(11), { prefix: 'cut', tracks: [3], rounds: 4, cars, laps: 6, lapSd: 0.03, factor: () => F_FIXED[16] ?? 1, correction: () => 1.05, driver: (x) => (x === PERSON ? 1.4 : 1), fieldTau: FIELD_TAU }).sessions;
    const withPerson = rounds([...ai, person]);
    // the same AI laps without the person's
    const aiOnly = withPerson.map((s) => dropCar(s, person.slot));
    const driver = est(IDS.driver);
    const a = estimateOver(driver, aiOnly, VALUES);
    const b = estimateOver(driver, withPerson, VALUES);
    for (const c of ai) expect(closeTo(at(b, c.driver, K.driver), at(a, c.driver, K.driver)), c.driver).toBe(true);
    for (const [k, v] of Object.entries(a['driver:ai-population'] ?? {})) expect(closeTo(b['driver:ai-population']?.[k], v), `driver:ai-population|${k}`).toBe(true);
    expect(num(at(b, PERSON, K.driver))).toBeGreaterThan(1.25);
  });

  it("a person's wear against the field: the person's factor is learned from wear data against the leave-one-out field (R36, R42)", () => {
    const sessions = plant(createRng(13), { prefix: 'p14', tracks: [3], rounds: 6, cars: [...ai, person], laps: 6, lapSd: 0.03, factor: () => F_FIXED[16] ?? 1, correction: () => 1.05, driver: (x) => (x === PERSON ? 1.4 : 1), fieldTau: FIELD_TAU }).sessions;
    const v = at(estimateOver(est(IDS.driver), sessions, VALUES), PERSON, K.driver);
    expect(Math.abs(num(v) - 1.4)).toBeLessThan(0.05);
  });

  it('the group estimate is data-only (R68; review M1): moving the parent moves no value', () => {
    const sessions = plant(createRng(17), { prefix: 'grp', tracks: [3], rounds: 2, cars: [...ai, person], laps: 4, lapSd: 0.03, factor: () => F_FIXED[16] ?? 1, correction: () => 1.05, driver: (x) => (x === PERSON ? 1.4 : 1) }).sessions;
    const moved = merged(VALUES, { 'driver:defaults': { [K.driver]: learned(0.8, 0.05) }, 'tyre:population': { [K.tyre]: learned(0.9, 0.1) } });
    for (const id of [IDS.driver, IDS.tyre]) {
      const e = est(id);
      const s = folded(e, sessions);
      const group = e.estimateGroup;
      expect(group, id).toBeDefined();
      if (group === undefined) continue;
      const taus: Record<ValueRef, { round: number; session: number }> = {};
      const a = group(s, readOf(VALUES), taus, CTX);
      const b = group(s, readOf(moved), taus, CTX);
      expect(closeTo(a.values, b.values), id).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The lap noise (E12 Q1 (a), user 2026-11-24; R62): a driver's learned log scatter of one lap's wear around its prediction

/** A normal observation's value and variance; anything else fails. */
const normalOf = (o: unknown): { value: number; variance: number } => {
  const n = o as { kind?: string; value?: number; variance?: number } | undefined;
  if (n?.kind !== 'normal' || n.value === undefined || n.variance === undefined) throw new Error(`not a normal observation: ${JSON.stringify(o)}`);
  return { value: n.value, variance: n.variance };
};

/** `e`'s observations of `slice` against `values`. */
const observeOf = (e: AnyEstimator, slice: DeepReadonly<SessionSlice>, values: ProfileValues) => e.observe(e.measure(slice, CTX), readOf(values), CTX).values;

/** Laps whose log wear scatters by exactly ±`sd` around the car's own centre `centre(slot)` (alternating, so the scatter is `sd` for an even count). */
const scattered = (cars: readonly PlantCar[], n: number, sd: (slot: number) => number, centre: (slot: number) => number = () => (F_FIXED[16] ?? 1) * 1.05): SessionCar[] =>
  cars.map((c) => ({ ...c, ratios: Array.from({ length: n }, (_, i) => centre(c.slot) * Math.exp((i % 2 === 0 ? 1 : -1) * sd(c.slot))) }));

describe("the lap noise: one lap's log wear around its own session's centre for that driver and compound (E12 Q1 (a))", () => {
  const ai = aiCars(6, () => 16);

  it('a session with one such lap per driver gives no observation; two laps give one', () => {
    const noise = est(IDS.lapNoise);
    const one = observeOf(noise, wearSession({ uid: 'n1', weekend: 'n1-w', track: 3, cars: scattered(ai, 1, () => 0.03) }), populationValues());
    for (const c of ai) expect(one[ref(c.driver, K.lapNoise)], c.driver).toBeUndefined();
    const two = observeOf(noise, wearSession({ uid: 'n2', weekend: 'n2-w', track: 3, cars: scattered(ai, 2, () => 0.03) }), populationValues());
    for (const c of ai) expect(normalOf(two[ref(c.driver, K.lapNoise)]).value, c.driver).toBeGreaterThan(0);
  });

  it("a planted scatter comes back: many laps at a driver's ±σ observe σ", () => {
    const noise = est(IDS.lapNoise);
    const sds = [0.01, 0.02, 0.03, 0.04, 0.06, 0.08];
    const obs = observeOf(noise, wearSession({ uid: 'n40', weekend: 'n40-w', track: 3, cars: scattered(ai, 40, (s) => sds[s] ?? 0.03) }), populationValues());
    for (const c of ai) expect(normalOf(obs[ref(c.driver, K.lapNoise)]).value / (sds[c.slot] ?? 0.03), c.driver).toBeCloseTo(1, 1);
  });

  it("the scatter is around the driver's own centre: a driver wearing 1.4 × its prediction, or another driver's wider scatter, leaves its noise as it is", () => {
    const noise = est(IDS.lapNoise);
    const base = observeOf(noise, wearSession({ uid: 'c0', weekend: 'c-w', track: 3, cars: scattered(ai, 8, () => 0.03) }), populationValues());
    const offset = observeOf(noise, wearSession({ uid: 'c1', weekend: 'c-w', track: 3, cars: scattered(ai, 8, () => 0.03, (s) => (F_FIXED[16] ?? 1) * 1.05 * (s === 0 ? 1.4 : 1)) }), populationValues());
    const wider = observeOf(noise, wearSession({ uid: 'c2', weekend: 'c-w', track: 3, cars: scattered(ai, 8, (s) => (s === 1 ? 0.12 : 0.03)) }), populationValues());
    const d0 = ref(ai[0]?.driver ?? '', K.lapNoise);
    expect(normalOf(offset[d0]).value).toBeCloseTo(normalOf(base[d0]).value, 9);
    expect(normalOf(wider[d0]).value).toBeCloseTo(normalOf(base[d0]).value, 9);
  });

  it("no data → its parent ± its spread: an AI driver's noise is the AI population's, a person's driver defaults' (R63)", () => {
    for (const [profile, parent] of [
      ['driver:ai:777', NOISE.ai],
      ['driver:person:new', NOISE.person],
    ] as const) {
      const noise = est(IDS.lapNoise);
      const out = noise.estimate(noise.measure(namingOnly(profile), CTX), readOf(populationValues()), readOf(populationValues()), CTX);
      const v = at(out, profile, K.lapNoise);
      expect(num(v), profile).toBeCloseTo(parent, 9);
      expect(v.total, profile).toBeGreaterThanOrEqual(NOISE.between - 1e-12);
    }
  });
});

describe("every wear observation's variance reads the learned lap noise, never the session's own spread (E12 Q1 (a))", () => {
  const ai = aiCars(8, () => 16);
  const drivers = ai.map((c) => c.driver);
  const world = (sd: number | Readonly<Record<ProfileId, number>>) => worldValues({ tyre: F_FIXED, overall: { 3: 1 }, perCompound: { 3: { 16: 1.05 } }, drivers: atOne(ai), noise: sd });
  const session = (sd: number, uid = 'v') => wearSession({ uid, weekend: `${uid}-w`, track: 3, cars: scattered(ai, 6, () => sd) });
  const D0 = ref(drivers[0] ?? '', K.driver);
  const FIELD = ref('track:3', K.compound(16));

  it("wide vs narrow learned noise changes a driver observation's spread, not its value", () => {
    const driver = est(IDS.driver);
    const narrow = normalOf(observeOf(driver, session(0.03), world(0.02))[D0]);
    const wide = normalOf(observeOf(driver, session(0.03), world(0.08))[D0]);
    expect(wide.value).toBeCloseTo(narrow.value, 9);
    expect(narrow.variance).toBeGreaterThan(0);
    expect(wide.variance / narrow.variance).toBeGreaterThan(8);
  });

  it("only this driver's noise wide: its observation widens, its own noise counting more than any other one driver's", () => {
    const driver = est(IDS.driver);
    const base = normalOf(observeOf(driver, session(0.03), world(0.03))[D0]);
    const own = normalOf(observeOf(driver, session(0.03), world({ ...Object.fromEntries(drivers.map((d) => [d, 0.03])), [drivers[0] ?? '']: 0.09 }))[D0]);
    const other = normalOf(observeOf(driver, session(0.03), world({ ...Object.fromEntries(drivers.map((d) => [d, 0.03])), [drivers[1] ?? '']: 0.09 }))[D0]);
    expect(own.variance).toBeGreaterThan(base.variance);
    expect(own.variance - base.variance).toBeGreaterThan(other.variance - base.variance);
  });

  it("the field's level: wider read noise widens its observation (σ²/n combined over the field's drivers)", () => {
    const field = est(IDS.compound(16));
    const narrow = normalOf(observeOf(field, session(0.03), world(0.02))[FIELD]);
    const wide = normalOf(observeOf(field, session(0.03), world(0.08))[FIELD]);
    expect(wide.value).toBeCloseTo(narrow.value, 9);
    expect(wide.variance / narrow.variance).toBeGreaterThan(8);
  });

  it("the session's own scatter sets no spread: laps scattered 4 × wider, the same read noise, give the same variance (driver and field)", () => {
    for (const [id, r] of [
      [IDS.driver, D0],
      [IDS.compound(16), FIELD],
    ] as const) {
      const e = est(id);
      const tight = normalOf(observeOf(e, session(0.01, 'tight'), world(0.03))[r]);
      const loose = normalOf(observeOf(e, session(0.04, 'loose'), world(0.03))[r]);
      expect(loose.variance / tight.variance, id).toBeCloseTo(1, 9);
    }
  });

  it('the tyre factor and the overall correction: a wider read noise widens their estimate', () => {
    const sessions = plant(createRng(23), { prefix: 'kind2', tracks: [3, 5], rounds: 2, cars: ai, laps: 4, lapSd: 0.03, factor: (c) => F_FIXED[c] ?? 1, correction: () => 1, driver: () => 1 }).sessions;
    const values = (sd: number) => worldValues({ tyre: F_FIXED, drivers: atOne(ai), noise: sd });
    const narrow = estimateOver(est(IDS.tyre), sessions, values(0.01));
    const wide = estimateOver(est(IDS.tyre), sessions, values(0.1));
    expect(at(wide, 'tyre:16', K.tyre).total).toBeGreaterThan(at(narrow, 'tyre:16', K.tyre).total);
    const o1 = estimateOver(est(IDS.overall), sessions, values(0.01));
    const o2 = estimateOver(est(IDS.overall), sessions, values(0.1));
    expect(at(o2, 'track:3', K.overall).total).toBeGreaterThan(at(o1, 'track:3', K.overall).total);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Equal car performance (E12 Q2 (c), user 2026-11-24 Q8): equal-car sessions teach no wear entry

describe('an equal-car session changes no wear value (E12 Q2 (c))', () => {
  const DRAWS: readonly (readonly [string, (rng: Rng) => Simulated])[] = [
    [IDS.lapNoise, simulateLapNoise],
    [IDS.tyre, simulateTyre],
    [IDS.overall, simulateOverall],
    ...SLICKS.map((c) => [IDS.compound(c), simulateCompound(c)] as const),
    [IDS.driver, simulateDriver],
  ];

  for (const [id, simulate] of DRAWS) {
    it(`${id}: adding equal-car sessions (another draw's laps) moves no value of the estimate, and they observe nothing`, () => {
      const e = est(id);
      const draw = simulate(createRng(31));
      const other = simulate(createRng(37));
      const equal = other.sessions.slice(0, 3).map((s, i) => equalOf(s, `equal-${id}-${i}`));
      const values = draw.values ?? {};
      const without = estimateOver(e, draw.sessions, values);
      const withEqual = estimateOver(e, [...draw.sessions, ...equal], values);
      expect(closeTo(withEqual, without), id).toBe(true);
      for (const s of equal) expect(Object.keys(observeOf(e, s, values)), id).toEqual([]);
    }, 120_000);
  }
});

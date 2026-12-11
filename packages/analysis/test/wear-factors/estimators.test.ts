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
import { chainOrder, createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import { pv } from '../../../engine/test/support/profile-values.ts';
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
  fieldNoiseValues,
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
    // R84: the field's lap noise NOISE.ai on every track, each driver's factor its planted scatter ÷ that
    fieldNoiseValues(NOISE.ai),
    // D8: each track's correction τs per compound (field-swing's), at the field's planted levels
    swingValues(FIELD_TAU),
    Object.fromEntries(
      Object.entries(o.drivers ?? {}).map(([p, d]) => [
        p,
        { [K.driver]: learned(d, 0.003), [K.driverLapNoise]: learned((typeof o.noise === 'number' ? o.noise : (o.noise[p] ?? NOISE.ai)) / NOISE.ai, 0.001 / NOISE.ai) },
      ]),
    ),
  );

/** Every track a test plants (track:0…99) with its correction τs per slick compound (D8: field-swing's entries). */
const swingValues = (tau: { round: number; session: number }): ProfileValues =>
  Object.fromEntries(
    Array.from({ length: 100 }, (_, t) => [
      `track:${t}`,
      Object.fromEntries(SLICKS.flatMap((c) => [
        [K.compoundTauRound(c), learned(tau.round, 0)],
        [K.compoundTauSession(c), learned(tau.session, 0)],
      ])),
    ]),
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

const NOISE_TRACKS = [3, 5] as const;

/**
 * The lap noise as R84 holds it: on each of two tracks the field's own lap noise (around the track population's 0.03),
 * 8 AI drivers whose factors against it have a mean log of 0 (the AI field is the reference) and one person (around
 * driver defaults' 0.05 / 0.03), on two compounds; each driver's log scatter of a lap's wear around its session's
 * centre = the track's field × its factor, with its round and session levels; the wear factors and levels move too,
 * which the scatter around the centre never sees.
 */
const noiseWorld = (rng: Rng) => {
  const cars: PlantCar[] = [...aiCars(8, (s) => (s % 2 === 0 ? 16 : 18)), { slot: 8, role: 'human', driver: NOISE_PERSON, compound: 16 }];
  const logs = cars.filter((c) => c.role === 'ai').map(() => (NOISE.between / NOISE.ai) * gauss(rng));
  const mean = logs.reduce((a, x) => a + x, 0) / logs.length;
  const factor: Record<ProfileId, number> = Object.fromEntries(
    cars.map((c, i) => [c.driver, c.role === 'ai' ? Math.exp((logs[i] ?? 0) - mean) : (NOISE.person / NOISE.ai) * Math.exp(0.15 * gauss(rng))]),
  );
  const field: Record<number, number> = Object.fromEntries(NOISE_TRACKS.map((t) => [t, NOISE.ai * Math.exp(0.2 * gauss(rng))]));
  const d: Record<ProfileId, number> = Object.fromEntries(cars.map((c) => [c.driver, Math.exp((c.role === 'ai' ? BETWEEN.ai : BETWEEN.person) * gauss(rng))]));
  const prefix = prefixOf(rng, 'noise');
  const planted = NOISE_TRACKS.map((t) =>
    plant(rng, {
      prefix: `${prefix}-${t}`,
      tracks: [t],
      rounds: 3,
      cars,
      laps: 6,
      lapSd: NOISE.ai,
      noise: (x) => (field[t] ?? NOISE.ai) * (factor[x] ?? 1),
      noiseTau: NOISE_TAU,
      factor: (c) => F_FIXED[c] ?? 1,
      correction: () => 1.05,
      driver: (x) => d[x] ?? 1,
      fieldTau: FIELD_TAU,
      driverTau: DRIVER_TAU,
    }),
  );
  // a driver's session value against the field it reads (the track's learned field, `field`), not the session's own
  const driverSessions = planted.flatMap((p, i) => {
    const t = NOISE_TRACKS[i] ?? 3;
    return p.noise.map((byRef, s) => {
      const own = p.fieldNoise[s]?.[ref(`track:${t}`, K.fieldLapNoise)] ?? Number.NaN;
      return Object.fromEntries(Object.entries(byRef).map(([r, x]) => [r, (x * own) / (field[t] ?? NOISE.ai)]));
    });
  });
  return { factor, field, sessions: planted.flatMap((p) => p.sessions), fieldSessions: planted.flatMap((p) => p.fieldNoise), driverSessions };
};

/** The field's lap noise: recovered per track from its AI drivers' scatters (a person's never enter); it reads nothing. */
const simulateFieldLapNoise = (rng: Rng): Simulated => {
  const w = noiseWorld(rng);
  return {
    truth: Object.fromEntries(NOISE_TRACKS.map((t) => [`track:${t}`, { [K.fieldLapNoise]: w.field[t] ?? NOISE.ai }])),
    sessions: w.sessions,
    sessionTruth: w.fieldSessions,
    // the field reads nothing: the populations only (its parents and between spreads)
    values: populationValues(),
  };
};

/** A driver's factor against the field: each driver's factor recovered, reading each track's field. */
const simulateDriverLapNoise = (rng: Rng): Simulated => {
  const w = noiseWorld(rng);
  return {
    truth: Object.fromEntries(Object.entries(w.factor).map(([x, v]) => [x, { [K.driverLapNoise]: v }])),
    sessions: w.sessions,
    sessionTruth: w.driverSessions,
    values: merged(populationValues(), Object.fromEntries(NOISE_TRACKS.map((t) => [`track:${t}`, { [K.fieldLapNoise]: learned(w.field[t] ?? NOISE.ai, 0.001) }]))),
  };
};

const SWING_COMPOUNDS = [16, 18] as const;
/** D8: each track's planted race-to-race τs of the field's wear (in logs), one track swinging twice the other's. */
const SWING_TAU: Readonly<Record<number, { round: number; session: number }>> = { 3: { round: 0.04, session: 0.06 }, 5: { round: 0.02, session: 0.03 } };

/** Field-swing's draw (D8): on each track the field's wear against the game's rate moves by round and session by that track's planted τs. */
const swingSessions = (rng: Rng, tau: Readonly<Record<number, { round: number; session: number }>>, rounds = 12, laps = 4): DeepReadonly<SessionSlice>[] => {
  const cars = aiCars(8, (s) => SWING_COMPOUNDS[s % 2] ?? 16);
  const prefix = prefixOf(rng, 'swing');
  return Object.entries(tau).flatMap(([t, ft]) =>
    plant(rng, { prefix: `${prefix}-${t}`, tracks: [Number(t)], rounds, cars, laps, lapSd: 0.03, factor: (c) => F_FIXED[c] ?? 1, correction: () => 1.05, driver: () => 1, fieldTau: ft }).sessions,
  );
};

const simulateSwing = (rng: Rng): Simulated => ({
  truth: Object.fromEntries(
    Object.entries(SWING_TAU).map(([t, ft]) => [`track:${t}`, Object.fromEntries(SWING_COMPOUNDS.flatMap((c) => [[K.compoundTauRound(c), ft.round], [K.compoundTauSession(c), ft.session]]))]),
  ),
  sessions: swingSessions(rng, SWING_TAU),
  // field-swing reads nothing (first in the chain): the populations only (its parents and between spreads)
  values: populationValues(),
});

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

/** The noise pair (R84): the field's lap noise, then each driver's factor against it. */
const NOISE_IDS = [IDS.fieldLapNoise, IDS.driverLapNoise];
/** The wear estimators whose measure or input changes in run5 (D8: the race weighting; R84: the noise read). */
const WEAR_IDS = [IDS.tyre, IDS.overall, ...SLICKS.map(IDS.compound), IDS.driver];
const ALL_IDS = [IDS.fieldSwing, ...NOISE_IDS, ...WEAR_IDS];

/** `ids` as a sorted list (reads are a set: their order is not the row's). */
const sorted = (ids: Iterable<string>): string[] => [...ids].sort();

/** D8: field-swing's own keys, each slick compound's round and session τ of the track's correction. */
const SWING_KEYS = SLICKS.flatMap((c) => [K.compoundTauRound(c), K.compoundTauSession(c)]);

// ---------------------------------------------------------------------------------------------------------------------

describe('the estimators (entry keys §1, §3; design §8; R31; run5 R84, D8, D16)', () => {
  it('the field swing, the field lap noise, the driver lap-noise factor, the tyre factor, the overall correction, the seven slick corrections, the driver factor; none for the inter and the wet (deferred, R31, R57)', () => {
    expect(WEAR_FACTORS_ESTIMATORS.map((e) => e.id).sort()).toEqual([...ALL_IDS].sort());
    expect(WEAR_FACTORS_ESTIMATORS.some((e) => e.entries.includes(K.compound(7)) || e.entries.includes(K.compound(8)))).toBe(false);
  });

  it("each holds its catalogue entry, is the unit's and states its isolating measurement; every changed estimator bumps its version (D16)", () => {
    for (const id of [...NOISE_IDS, ...WEAR_IDS]) {
      const e = est(id);
      expect(e.unit, id).toBe('wear-factors');
      expect([...e.entries], id).toEqual(ownKeys(id));
      expect(e.isolatedBy.trim().length, id).toBeGreaterThan(0);
    }
    for (const id of WEAR_IDS) expect(est(id).version, id).toBeGreaterThanOrEqual(2);
    for (const id of [IDS.fieldSwing, ...NOISE_IDS]) expect(est(id).version, id).toBeGreaterThanOrEqual(1);
  });

  it("D8: field-swing owns every slick compound's trackCorrection.<c>.tauRound and .tauSession (moved from track-correction-<c>)", () => {
    const e = est(IDS.fieldSwing);
    expect(e.unit).toBe('wear-factors');
    expect(e.isolatedBy.trim().length).toBeGreaterThan(0);
    expect(sorted(e.entries)).toEqual(sorted(SWING_KEYS));
    for (const key of SWING_KEYS) {
      const d = ALL_ENTRIES.find((x) => x.key === key);
      expect(d?.estimator, key).toBe(IDS.fieldSwing);
      expect(d?.type, key).toBe('track');
    }
    for (const c of SLICKS) {
      expect(est(IDS.compound(c)).entries, String(c)).not.toContain(K.compoundTauRound(c));
      expect(est(IDS.compound(c)).entries, String(c)).not.toContain(K.compoundTauSession(c));
    }
  });

  it("reads: field-swing none and first in the chain (D8); the field lap noise none; the driver factor the field's session value (levelReads, R84); the tyre factor, the overall and each compound's correction the noise pair and the field swing (D8: each race weighted by 1/(v + τ²)); the driver the tyre factor, the corrections and the noise pair", () => {
    expect([...est(IDS.fieldSwing).reads]).toEqual([]);
    expect([...est(IDS.fieldLapNoise).reads]).toEqual([]);
    expect([...est(IDS.driverLapNoise).reads]).toEqual([IDS.fieldLapNoise]);
    expect([...(est(IDS.driverLapNoise).levelReads ?? [])]).toEqual([IDS.fieldLapNoise]);
    expect(sorted(est(IDS.tyre).reads)).toEqual(sorted([...NOISE_IDS, IDS.fieldSwing]));
    expect(sorted(est(IDS.overall).reads)).toEqual(sorted([IDS.tyre, ...NOISE_IDS, IDS.fieldSwing]));
    for (const c of SLICKS) expect(sorted(est(IDS.compound(c)).reads), String(c)).toEqual(sorted([IDS.overall, ...NOISE_IDS, IDS.fieldSwing]));
    const driver = new Set(est(IDS.driver).reads);
    expect(driver.has(IDS.tyre)).toBe(true);
    for (const id of NOISE_IDS) expect(driver.has(id), id).toBe(true);
    for (const c of SLICKS) expect(driver.has(IDS.compound(c)), String(c)).toBe(true);
    for (const r of driver) expect(ALL_IDS).toContain(r);
    for (const id of [IDS.fieldSwing, IDS.fieldLapNoise, ...WEAR_IDS]) expect(est(id).levelReads ?? [], id).toEqual([]);
    expect(() => chainOrder(WEAR_FACTORS_ESTIMATORS)).not.toThrow();
    const order = chainOrder(WEAR_FACTORS_ESTIMATORS).map((e) => e.id);
    expect(order[0]).toBe(IDS.fieldSwing);
    expect(order.indexOf(IDS.fieldLapNoise)).toBeLessThan(order.indexOf(IDS.driverLapNoise));
    for (const id of WEAR_IDS) expect(order.indexOf(IDS.driverLapNoise), id).toBeLessThan(order.indexOf(id));
  });

  it('parents exactly entry keys §3 (contract change 4)', () => {
    for (const id of [...NOISE_IDS, ...WEAR_IDS]) {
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
    for (const id of WEAR_IDS) expect(typeof est(id).estimateGroup, id).toBe('function');
  });
});

describe('checkEstimator (C86; M8 observe properties)', () => {
  const base = { entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, ctx: CTX, draws: 100 };

  it('wear-factors.field-lap-noise: each track\'s planted field scatter recovered (each track and each session), no data → parent ± spread', () => {
    const e = est(IDS.fieldLapNoise);
    checkEstimator(e, { ...base, gen: genOf(e), simulate: simulateFieldLapNoise, noData: (p) => e.measure(namingOnly(p), CTX), values: simulateFieldLapNoise(createRng(1)).values ?? {} });
  }, 300_000);

  it("wear-factors.driver-lap-noise: each driver's planted factor recovered (each driver and each session), no data → parent ± spread", () => {
    const e = est(IDS.driverLapNoise);
    checkEstimator(e, { ...base, gen: genOf(e), simulate: simulateDriverLapNoise, noData: (p) => e.measure(namingOnly(p), CTX), values: simulateDriverLapNoise(createRng(1)).values ?? {} });
  }, 300_000);

  it('wear-factors.field-swing: planted race-to-race τs recovered, no data → parent ± spread (D8)', () => {
    const e = est(IDS.fieldSwing);
    checkEstimator(e, { ...base, gen: genOf(e), simulate: simulateSwing, noData: (p) => e.measure(namingOnly(p), CTX), values: simulateSwing(createRng(1)).values ?? {} });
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

  // simulator switch, task K (C3, C62a, C62b): a run snapshot of declared defaults holds unknown where no source holds a
  // declared default, and a key missing from it reads its declared default; observe then gives no observation of what
  // needs the value, never a throw or a stand-in
  it.each([
    ['unknown', pv(null, 0)],
    ['missing', undefined],
  ] as const)("a value the observations read %s in the run snapshot: no observation of what needs it, no throw; the other drivers still observe", (_, v) => {
    const cars: SessionCar[] = ai.map((c, i) => ({ ...c, ratios: Array.from({ length: 6 }, (_, n) => (F_FIXED[16] ?? 1) * 1.05 * (1 + 0.004 * (((i + n) % 3) - 1))) }));
    const slice = wearSession({ uid: 'k-unknown', weekend: 'k-unknown-w', track: 3, cars });
    const over = (profile: ProfileId, key: EntryKey): ReadValue => (p, k, s) => (p === profile && k === key ? v : readOf(VALUES)(p, k, s));
    // the compound's tyre factor: the field's correction of compound 16 has no lap to observe
    const field = est(IDS.compound(16));
    expect(field.observe(field.measure(slice, CTX), readOf(VALUES), CTX).values[ref('track:3', K.compound(16))]).toBeDefined();
    expect(() => field.observe(field.measure(slice, CTX), over('tyre:16', K.tyre), CTX)).not.toThrow();
    expect(field.observe(field.measure(slice, CTX), over('tyre:16', K.tyre), CTX).values[ref('track:3', K.compound(16))]).toBeUndefined();
    // one driver's own factor: no observation of that driver; every other driver still observes
    const driver = est(IDS.driver);
    const gone = ai[0]!.driver;
    expect(() => driver.observe(driver.measure(slice, CTX), over(gone, K.driver), CTX)).not.toThrow();
    const obs = driver.observe(driver.measure(slice, CTX), over(gone, K.driver), CTX).values;
    expect(obs[ref(gone, K.driver)]).toBeUndefined();
    for (const c of ai.slice(1)) expect(obs[ref(c.driver, K.driver)], c.driver).toBeDefined();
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

describe("the driver's lap-noise factor: one lap's log wear around its own session's centre for that driver and compound, against the field it reads (E12 Q1 (a); R84)", () => {
  const ai = aiCars(6, () => 16);
  /** The field the driver estimator reads on track:3 (the populations + NOISE.ai on every track). */
  const VALUES = merged(populationValues(), fieldNoiseValues(NOISE.ai));
  const D_REF = (d: ProfileId): ValueRef => ref(d, K.driverLapNoise);

  it('a session with one such lap per driver gives no observation; two laps give one', () => {
    const noise = est(IDS.driverLapNoise);
    const one = observeOf(noise, wearSession({ uid: 'n1', weekend: 'n1-w', track: 3, cars: scattered(ai, 1, () => 0.03) }), VALUES);
    for (const c of ai) expect(one[D_REF(c.driver)], c.driver).toBeUndefined();
    const two = observeOf(noise, wearSession({ uid: 'n2', weekend: 'n2-w', track: 3, cars: scattered(ai, 2, () => 0.03) }), VALUES);
    for (const c of ai) expect(normalOf(two[D_REF(c.driver)]).value, c.driver).toBeGreaterThan(0);
  });

  it("a planted scatter comes back as a factor: many laps at a driver's ±σ observe σ ÷ the field read", () => {
    const noise = est(IDS.driverLapNoise);
    const sds = [0.01, 0.02, 0.03, 0.04, 0.06, 0.08];
    const obs = observeOf(noise, wearSession({ uid: 'n40', weekend: 'n40-w', track: 3, cars: scattered(ai, 40, (s) => sds[s] ?? 0.03) }), VALUES);
    for (const c of ai) expect((normalOf(obs[D_REF(c.driver)]).value * NOISE.ai) / (sds[c.slot] ?? 0.03), c.driver).toBeCloseTo(1, 1);
  });

  it("the scatter is around the driver's own centre: a driver wearing 1.4 × its prediction, or another driver's wider scatter, leaves its factor as it is", () => {
    const noise = est(IDS.driverLapNoise);
    const base = observeOf(noise, wearSession({ uid: 'c0', weekend: 'c-w', track: 3, cars: scattered(ai, 8, () => 0.03) }), VALUES);
    const offset = observeOf(noise, wearSession({ uid: 'c1', weekend: 'c-w', track: 3, cars: scattered(ai, 8, () => 0.03, (s) => (F_FIXED[16] ?? 1) * 1.05 * (s === 0 ? 1.4 : 1)) }), VALUES);
    const wider = observeOf(noise, wearSession({ uid: 'c2', weekend: 'c-w', track: 3, cars: scattered(ai, 8, (s) => (s === 1 ? 0.12 : 0.03)) }), VALUES);
    const d0 = D_REF(ai[0]?.driver ?? '');
    expect(normalOf(offset[d0]).value).toBeCloseTo(normalOf(base[d0]).value, 9);
    expect(normalOf(wider[d0]).value).toBeCloseTo(normalOf(base[d0]).value, 9);
  });

  it('the factor is against the field read: twice the read field halves every observation', () => {
    const noise = est(IDS.driverLapNoise);
    const slice = wearSession({ uid: 'h0', weekend: 'h-w', track: 3, cars: scattered(ai, 8, () => 0.03) });
    const a = observeOf(noise, slice, VALUES);
    const b = observeOf(noise, slice, merged(VALUES, fieldNoiseValues(2 * NOISE.ai)));
    for (const c of ai) expect(normalOf(b[D_REF(c.driver)]).value / normalOf(a[D_REF(c.driver)]).value, c.driver).toBeCloseTo(0.5, 9);
  });

  it("no data → its parent ± its spread: an AI driver's factor is its zero point 1, a person's driver defaults' (R63, R84)", () => {
    for (const [profile, parent] of [
      ['driver:ai:777', 1],
      ['driver:person:new', NOISE.person / NOISE.ai],
    ] as const) {
      const noise = est(IDS.driverLapNoise);
      const out = noise.estimate(noise.measure(namingOnly(profile), CTX), readOf(VALUES), readOf(VALUES), CTX);
      const v = at(out, profile, K.driverLapNoise);
      expect(num(v), profile).toBeCloseTo(parent, 9);
      expect(v.total, profile).toBeGreaterThanOrEqual(NOISE.between / NOISE.ai - 1e-12);
    }
  });
});

describe("the field's lap noise: the AI roles' scatters pooled per track, in logs (R84)", () => {
  const ai = aiCars(6, () => 16);
  const person: PlantCar = { slot: 6, role: 'human', driver: NOISE_PERSON, compound: 16 };
  const FIELD = ref('track:3', K.fieldLapNoise);
  const sds = [0.01, 0.02, 0.03, 0.04, 0.06, 0.08];

  it("the field's observation is the lap-count-weighted mean of the AI roles' log scatters (equal laps here: their geometric mean)", () => {
    const obs = observeOf(est(IDS.fieldLapNoise), wearSession({ uid: 'f40', weekend: 'f40-w', track: 3, cars: scattered(ai, 40, (s) => sds[s] ?? 0.03) }), populationValues());
    const geometric = Math.exp(sds.reduce((a, x) => a + Math.log(x), 0) / sds.length);
    expect(normalOf(obs[FIELD]).value / geometric).toBeCloseTo(1, 1);
  });

  it('a role with more laps weighs more: doubling one role\'s laps moves the pooled log toward its scatter', () => {
    const even = scattered(ai, 20, (s) => sds[s] ?? 0.03);
    const more = even.map((c) => (c.slot === 5 ? scattered([c], 40, () => sds[5] ?? 0.08)[0] ?? c : c));
    const a = normalOf(observeOf(est(IDS.fieldLapNoise), wearSession({ uid: 'w0', weekend: 'w-w', track: 3, cars: even }), populationValues())[FIELD]).value;
    const b = normalOf(observeOf(est(IDS.fieldLapNoise), wearSession({ uid: 'w1', weekend: 'w-w', track: 3, cars: more }), populationValues())[FIELD]).value;
    expect(b).toBeGreaterThan(a);
  });

  it("a person's laps never enter the field (AI roles only): the person's laps 10 × as scattered leave the field's observation", () => {
    const a = observeOf(est(IDS.fieldLapNoise), wearSession({ uid: 'p0', weekend: 'p-w', track: 3, cars: scattered([...ai, person], 8, (s) => (s === 6 ? 0.03 : (sds[s] ?? 0.03))) }), populationValues());
    const b = observeOf(est(IDS.fieldLapNoise), wearSession({ uid: 'p1', weekend: 'p-w', track: 3, cars: scattered([...ai, person], 8, (s) => (s === 6 ? 0.3 : (sds[s] ?? 0.03))) }), populationValues());
    expect(normalOf(b[FIELD]).value).toBeCloseTo(normalOf(a[FIELD]).value, 9);
  });

  it("no data → its parent ± its spread: a track's field is the track population's (R63)", () => {
    const e = est(IDS.fieldLapNoise);
    const out = e.estimate(e.measure(namingOnly('track:77'), CTX), readOf(populationValues()), readOf(populationValues()), CTX);
    const v = at(out, 'track:77', K.fieldLapNoise);
    expect(num(v)).toBeCloseTo(NOISE.ai, 9);
    expect(v.total).toBeGreaterThanOrEqual(NOISE.between - 1e-12);
  });
});

describe("field-swing (D8): each track's race-to-race τ of the field's wear against the game's rate, per compound", () => {
  const tau = (out: ProfileValues, t: number, c: number) => ({ round: num(at(out, `track:${t}`, K.compoundTauRound(c))), session: num(at(out, `track:${t}`, K.compoundTauSession(c))) });

  it('the planted τs come back within a factor of 2, the swinging track above the steady one', () => {
    const out = estimateOver(est(IDS.fieldSwing), swingSessions(createRng(41), SWING_TAU, 16), populationValues());
    for (const c of SWING_COMPOUNDS) {
      for (const t of [3, 5]) {
        const x = tau(out, t, c);
        const planted = SWING_TAU[t] ?? { round: 0, session: 0 };
        const total = Math.hypot(x.round, x.session);
        const truth = Math.hypot(planted.round, planted.session);
        expect(Math.abs(Math.log(total / truth)), `${t}/${c}`).toBeLessThan(Math.log(2));
      }
      expect(Math.hypot(tau(out, 3, c).round, tau(out, 3, c).session), String(c)).toBeGreaterThan(Math.hypot(tau(out, 5, c).round, tau(out, 5, c).session));
    }
  });

  it('a field that never moves between races gives τs far below a swinging one', () => {
    const steady = estimateOver(est(IDS.fieldSwing), swingSessions(createRng(43), { 3: { round: 0, session: 0 } }, 16), populationValues());
    const swinging = estimateOver(est(IDS.fieldSwing), swingSessions(createRng(43), { 3: { round: 0.06, session: 0.09 } }, 16), populationValues());
    const total = (o: ProfileValues) => Math.hypot(tau(o, 3, 16).round, tau(o, 3, 16).session);
    expect(total(steady)).toBeLessThan(total(swinging) / 3);
  });

  it("more laps per race never shrink τ: the race-to-race scatter, not the lap count, sets it", () => {
    const four = estimateOver(est(IDS.fieldSwing), swingSessions(createRng(47), SWING_TAU, 16, 4), populationValues());
    const twelve = estimateOver(est(IDS.fieldSwing), swingSessions(createRng(47), SWING_TAU, 16, 12), populationValues());
    const total = (o: ProfileValues) => Math.hypot(tau(o, 3, 16).round, tau(o, 3, 16).session);
    expect(Math.abs(Math.log(total(twelve) / total(four)))).toBeLessThan(Math.log(1.5));
  });
});

describe('D8: the tyre factor, the overall and each compound correction weight each race by 1/(v + τ²): their spreads count races, not laps', () => {
  const cars = aiCars(9, (s) => TYRE_COMPOUNDS[s % 3] ?? 16);
  const draw = (laps: number) =>
    plant(createRng(53), { prefix: `d8-${laps}`, tracks: [3, 5], rounds: 3, cars, laps, lapSd: 0.03, factor: (c) => F_FIXED[c] ?? 1, correction: () => 1.05, driver: () => 1, fieldTau: FIELD_TAU }).sessions;
  const values = (tau: { round: number; session: number }) => merged(worldValues({ tyre: F_FIXED, overall: { 3: 1, 5: 1 }, perCompound: { 3: { 16: 1.05 }, 5: { 16: 1.05 } }, drivers: atOne(cars), noise: 0.03 }), swingValues(tau));
  const ROWS: readonly (readonly [string, ProfileId, EntryKey])[] = [
    [IDS.tyre, 'tyre:16', K.tyre],
    [IDS.overall, 'track:3', K.overall],
    [IDS.compound(16), 'track:3', K.compound(16)],
  ];

  for (const [id, profile, key] of ROWS) {
    it(`${id}: with the field's τ read, 4 × the laps per race leave the spread nearly as it is (the race-to-race swing dominates)`, () => {
      const few = at(estimateOver(est(id), draw(4), values(FIELD_TAU)), profile, key).total;
      const many = at(estimateOver(est(id), draw(16), values(FIELD_TAU)), profile, key).total;
      expect(many / few).toBeGreaterThan(0.8);
    });

    it(`${id}: a larger τ read widens the spread`, () => {
      const narrow = at(estimateOver(est(id), draw(4), values({ round: 0.005, session: 0.005 })), profile, key).total;
      const wide = at(estimateOver(est(id), draw(4), values({ round: 0.06, session: 0.1 })), profile, key).total;
      expect(wide).toBeGreaterThan(1.5 * narrow);
    });
  }
});

describe('D9: df from the sessions the value rests on (sessions, not laps)', () => {
  const DRAWS: readonly (readonly [string, (rng: Rng) => Simulated])[] = [
    [IDS.tyre, simulateTyre],
    [IDS.overall, simulateOverall],
    [IDS.compound(16), simulateCompound(16)],
    [IDS.driver, simulateDriver],
    [IDS.fieldLapNoise, simulateFieldLapNoise],
    [IDS.driverLapNoise, simulateDriverLapNoise],
  ];

  for (const [id, simulate] of DRAWS) {
    it(`${id}: every learned value with sessions has df ≥ 1 and at most its sessions' count`, () => {
      const draw = simulate(createRng(59));
      const out = estimateOver(est(id), draw.sessions, draw.values ?? {});
      let n = 0;
      for (const [p, byKey] of Object.entries(out)) {
        for (const [k, v] of Object.entries(byKey)) {
          if (v.source.kind !== 'learned' || v.source.noData === true || v.source.sessions.length === 0 || !v.value.known) continue;
          n += 1;
          expect(v.df, `${p}|${k}`).toBeGreaterThanOrEqual(1);
          expect(v.df, `${p}|${k}`).toBeLessThanOrEqual(v.source.sessions.length);
        }
      }
      expect(n, id).toBeGreaterThan(0);
    });
  }

  it('the tyre factor: 4 × the laps per session leave df as it is', () => {
    const cars = aiCars(9, (s) => TYRE_COMPOUNDS[s % 3] ?? 16);
    const df = (laps: number) =>
      at(estimateOver(est(IDS.tyre), plant(createRng(61), { prefix: `df-${laps}`, tracks: [3, 5], rounds: 3, cars, laps, lapSd: 0.03, factor: (c) => F_FIXED[c] ?? 1, correction: () => 1, driver: () => 1 }).sessions, worldValues({ drivers: atOne(cars), noise: 0.03 })), 'tyre:16', K.tyre).df;
    expect(df(4)).toBeGreaterThanOrEqual(1);
    expect(df(16)).toBe(df(4));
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
    [IDS.fieldSwing, simulateSwing],
    [IDS.fieldLapNoise, simulateFieldLapNoise],
    [IDS.driverLapNoise, simulateDriverLapNoise],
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

// `driver-pace`'s estimator `driver-pace.offset` (race model Plan 2 E11; math §2.1, §3.1, §3.2, §5.2; design §2, §4, §8;
// entry keys §3; R17, R31, R42, R44, R46, R49, R57, R58, R60, R61, R63, R65; C62a, C86): every driver's one push pace, a
// kind-1 driver-role term, every driver alike (R60): its laps' residual against the field reference (the other cars'
// laps in a race-clock window, each against its full learned prediction, the other drivers at their prior; R42, R46,
// R49) minus its car's offset, push sessions only, outside warm-up windows; AI drivers in the AI stage (the reference
// AI-driven laps only), persons after it with every AI-stage value fixed (the cut, R44). An AI driver's parent is its
// rating default `β · (ratings.pace − r_ref)` at the learned β it reads (R89), a person's driver defaults' value. Through `checkEstimator` (its
// observe properties included), then the row's own tests.
import { describe, expect, it } from 'vitest';
import type { ProfileId, ProfileValue } from '@pitwall/domain';
import { createRng, defineEstimator, type DeepReadonly, type Estimator, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { ALL_ENTRIES, DRIVER_PACE_ESTIMATORS, ZERO_POINTS } from '../../src/index.ts';
import {
  AI_DRIVERS,
  AI_POPULATION,
  aiDriverOf,
  BETA,
  CTX,
  defaultOf,
  docParents,
  DRIVER_DEFAULTS,
  driverSession,
  driverValues,
  genSession,
  handover,
  ID,
  KEY,
  merged,
  NEW_RATED_AI,
  noDataSlice,
  num,
  personOf,
  plantedOffsets,
  R_REF,
  rainFrom,
  RATING,
  RATING_GUESS,
  ratingOf,
  READS,
  refOf,
  simulateDrivers,
  statistics,
  SUBTRACTS,
  TAU_BETWEEN,
  TAU_ROUND,
  TAU_SESSION,
  UNRATED_AI,
} from './support.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';

const SLOW = 300_000;

type AnyEstimator = Estimator<unknown>;

const E = (): AnyEstimator => {
  const e = (DRIVER_PACE_ESTIMATORS as readonly AnyEstimator[]).find((x) => x.id === ID);
  if (e === undefined) throw new Error(`no estimator ${ID} in DRIVER_PACE_ESTIMATORS`);
  return e;
};

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const VALUES = driverValues();

/** The estimate over `slices` (measured, combined in order), reading `values` as prior and read values. */
const estimateOf = (slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues = VALUES): ProfileValues => {
  const e = E();
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(values), lookup(values), CTX);
};

/** One session's observations (`observe`), reading `values`. */
const observeOf = (slice: DeepReadonly<SessionSlice>, values: ProfileValues = VALUES): Record<string, Observation> => {
  const e = E();
  return e.observe(e.measure(slice, CTX), lookup(values), CTX).values;
};

const normalValue = (o: Observation | undefined): number => {
  if (o === undefined || o.kind !== 'normal') throw new Error('no normal observation');
  return o.value;
};

const valueIn = (out: ProfileValues, driver: ProfileId): number => num(out[driver]?.[KEY]);

/** Every value of every AI driver profile and the AI population in `a` equals `b`'s within `rel` relative (+ 1e-7 absolute): the AI stage did not move. */
const sameAiStage = (a: ProfileValues, b: ProfileValues, rel = 2e-3): void => {
  const profiles = Object.keys(b).filter((p) => p.startsWith('driver:ai'));
  expect(profiles.length).toBeGreaterThan(0);
  for (const p of profiles) {
    for (const [k, v] of Object.entries(b[p] ?? {})) {
      const x = a[p]?.[k];
      expect(x, `${p} ${k}`).toBeDefined();
      const [vx, vb] = [num(x), num(v)];
      expect(Math.abs(vx - vb), `${p} ${k}: ${vx} vs ${vb}`).toBeLessThanOrEqual(rel * Math.max(Math.abs(vx), Math.abs(vb)) + 1e-7);
      expect(Math.abs((x as ProfileValue).total - v.total), `${p} ${k} total`).toBeLessThanOrEqual(rel * Math.max((x as ProfileValue).total, v.total) + 1e-7);
    }
  }
};

/** Three push sessions of one round (seed `seed`) at car offsets `offsets`, the drivers at their parents plus `dev`. */
const pushes = (seed: number, o: Partial<Parameters<typeof driverSession>[0]> = {}): DeepReadonly<SessionSlice>[] => {
  const rng = createRng(seed);
  const offsets = o.offsets ?? {};
  return [
    driverSession({ ref: `p1-${seed}`, round: 'r1', kind: 'practice', index: 0, rng, level: 0.002, ...o, offsets }),
    driverSession({ ref: `p2-${seed}`, round: 'r1', kind: 'practice', index: 1, rng, level: -0.001, ...o, offsets }),
    driverSession({ ref: `q-${seed}`, round: 'r1', kind: 'qualifying', index: 2, rng, level: 0.003, ...o, offsets }),
  ];
};

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace estimator: the declaration (P0 catalogue; entry keys §1, §3; design §8)', () => {
  it('holds driver-pace.offset: unit driver-pace, version bumped (D16), quick, isolatedBy stated, entries the catalogue’s', () => {
    expect((DRIVER_PACE_ESTIMATORS as readonly AnyEstimator[]).map((e) => e.id)).toContain(ID);
    const e = E();
    expect(e.unit).toBe('driver-pace');
    // ported (FIXRUN5 CHAIN): D16, the unit's statistics' input changed (D3, R88)
    expect(e.version).toBeGreaterThan(1);
    expect(e.kind).toBe('quick');
    expect(e.isolatedBy.trim()).not.toBe('');
    const catalogue = ALL_ENTRIES.filter((d) => d.estimator === ID && !d.key.includes('#')).map((d) => d.key);
    expect([...e.entries].sort()).toEqual([...catalogue].sort());
    expect(e.entries).toEqual(expect.arrayContaining([KEY, TAU_ROUND, TAU_SESSION, TAU_BETWEEN]));
    expect(e.entries).not.toContain(RATING_GUESS);
    expect(() => defineEstimator('driver-pace', e)).not.toThrow();
  });

  it('parents exactly entry-keys §3: an AI driver toward its rating default, a person toward driver defaults’ value, both populations roots', () => {
    const e = E();
    expect(e.parents[KEY]).toEqual({ aiDriver: { rating: true }, person: { profile: DRIVER_DEFAULTS, key: KEY }, aiPopulation: null, driverDefaults: null });
    const doc = docParents(ID);
    for (const k of e.entries) expect(e.parents[k], k).toEqual(doc[k]);
  });

  it('reads car-pace.offset, tyre-pace.*, track-evolution.fuel-evolution and the learned β (the row; R89); no levelReads; subtracts T, race mode and the difficulty term (R44), β no longer (read, not subtracted)', () => {
    const e = E();
    expect([...e.reads].sort()).toEqual([...READS].sort());
    expect(e.levelReads ?? []).toEqual([]);
    expect(e.subtracts ?? []).toEqual(expect.arrayContaining([...SUBTRACTS]));
    expect(e.subtracts ?? []).not.toContain(RATING_GUESS);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace estimator: checkEstimator (C86; M8 observe properties)', () => {
  it(
    'passes checkEstimator, recovering every driver’s planted push pace (AI drivers and persons) and each session’s θ_s; a new rated AI driver at its rating default, a new person at driver defaults’ value',
    () => {
      const e = E();
      checkEstimator(e, {
        gen: statistics(e, genSession),
        simulate: simulateDrivers,
        noData: (profile) => e.measure(noDataSlice(profile), CTX),
        values: VALUES,
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        rating: RATING,
        newProfiles: { aiDriver: [NEW_RATED_AI, UNRATED_AI] }, // the unrated one widened by ratings.paceSd × β_guess (RATSD; math §4)
        draws: 100,
        runs: 30,
      });
    },
    SLOW,
  );
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace estimator: the cut (R44, R60; Review focus 2)', () => {
  it('a handover’s human laps never move the AI value: slot 4’s person after lap 4, at its own pace or 3 s slower, leaves every AI value as it was; the person learns from those laps', () => {
    const person = 'driver:person:h4';
    const values = merged(VALUES, driverValues({ persons: [person] }));
    const at = (extra: number) => pushes(51, { extraMs: (slot, lap) => (slot === 4 && lap > 4 ? extra : 0) }).map((s) => handover(s, 4, 4, person));
    const usual = estimateOf(at(0), values);
    const slow = estimateOf(at(3000), values);
    sameAiStage(slow, usual);
    expect(valueIn(slow, person) - valueIn(usual, person)).toBeGreaterThan(0.02);
    // slot 4's AI driver keeps a value from its own laps 1–4
    expect(slow[aiDriverOf(4)]?.[KEY]).toBeDefined();
  });

  it('a person’s bad day beside an AI teammate moves no AI value: slot 6 a person 3 s slower in one session, slot 7 (its teammate) AI', () => {
    const human = [6];
    const usual = estimateOf(pushes(52, { human }));
    const bad = estimateOf(pushes(52, { human, extraMs: (slot) => (slot === 6 ? 3000 : 0) }));
    sameAiStage(bad, usual);
    expect(valueIn(bad, personOf(6)) - valueIn(usual, personOf(6))).toBeGreaterThan(0.02);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace estimator: against the field reference, net of the car and every learned value (R17, R42, R44, R46, R49)', () => {
  it('a teammate’s slow day does not move the other car’s session value (R17): slot 7 1 % slower moves slot 6’s observation no more than any other car’s (the reference’s leave-one-out share)', () => {
    const slice = (slow: number) => driverSession({ ref: 'r17', rng: createRng(61), offsets: {}, dev: (s) => (s === 7 ? slow : 0) });
    const before = observeOf(slice(0));
    const after = observeOf(slice(0.01));
    const at = (o: Record<string, Observation>, slot: number) => normalValue(o[refOf(aiDriverOf(slot), KEY)]);
    const d6 = at(after, 6) - at(before, 6);
    const d0 = at(after, 0) - at(before, 0);
    expect(Math.abs(d6)).toBeLessThanOrEqual(0.01 / 10);
    expect(Math.abs(d6 - d0)).toBeLessThanOrEqual(2e-4);
    expect(Math.abs(at(after, 7) - at(before, 7) - 0.01)).toBeLessThanOrEqual(0.002);
  });

  it('net of its car: team 2’s car 0.6 % faster in the laps and in the snapshot leaves its drivers’ values as with a car at 0', () => {
    const fast = estimateOf(pushes(62, { offsets: { 'car:2': -0.006 } }), driverValues({ cars: { 'car:2': -0.006 } }));
    const zero = estimateOf(pushes(62));
    for (const slot of [4, 5]) expect(Math.abs(valueIn(fast, aiDriverOf(slot)) - valueIn(zero, aiDriverOf(slot))), `slot ${slot}`).toBeLessThanOrEqual(2e-4);
  });

  it('the car offset is subtracted as read, never learned: the estimate holds driver values only', () => {
    const out = estimateOf(pushes(63, { offsets: plantedOffsets(createRng(64)) }));
    for (const [profile, byKey] of Object.entries(out)) {
      expect(profile.startsWith('driver:'), profile).toBe(true);
      for (const k of Object.keys(byKey)) expect(k.startsWith('driver-pace.offset'), `${profile} ${k}`).toBe(true);
    }
  });

  it('a field level common to every car (E) moves no driver value', () => {
    const flat = estimateOf([driverSession({ ref: 'e0', rng: createRng(65), offsets: {}, level: 0, dev: (s) => (s === 0 ? 0.004 : 0) })]);
    const high = estimateOf([driverSession({ ref: 'e1', rng: createRng(65), offsets: {}, level: 0.01, dev: (s) => (s === 0 ? 0.004 : 0) })]);
    for (const d of AI_DRIVERS.slice(0, 20)) expect(Math.abs(valueIn(high, d) - valueIn(flat, d)), d).toBeLessThanOrEqual(0.02 * Math.abs(valueIn(flat, d)) + 2e-5);
  });

  it('a lap from the first rain on teaches nothing (Review focus 5; R31, R57): slot 0 3 % slower from lap 5 under rain moves no value; dry, the same laps move it', () => {
    const slice = (extra: number, rain: boolean) => {
      const s = driverSession({ ref: 'rain', rng: createRng(66), offsets: {}, extraMs: (slot, lap) => (slot === 0 && lap >= 5 ? extra : 0) });
      return rain ? rainFrom(s, 5) : s;
    };
    const wet = estimateOf([slice(2700, true)]);
    const wetUsual = estimateOf([slice(0, true)]);
    for (const d of AI_DRIVERS.slice(0, 20)) expect(Math.abs(valueIn(wet, d) - valueIn(wetUsual, d)), d).toBeLessThanOrEqual(1e-5);
    const o = refOf(aiDriverOf(0), KEY);
    expect(Math.abs(normalValue(observeOf(slice(2700, true))[o]) - normalValue(observeOf(slice(0, true))[o]))).toBeLessThanOrEqual(1e-5);
    expect(valueIn(estimateOf([slice(2700, false)]), aiDriverOf(0)) - valueIn(estimateOf([slice(0, false)]), aiDriverOf(0))).toBeGreaterThan(0.004);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace estimator: which sessions teach (R44, R58; design §4)', () => {
  const base = pushes(71, { human: [6] });
  /** Every driver 3 % off its pace: what a session that taught anything would pull toward. */
  const wild = (s: number): number => (s % 2 === 0 ? 0.03 : -0.03);

  it('races never teach the offset: a race added leaves every value as it was', () => {
    const race = driverSession({ ref: 'race', kind: 'race', rng: createRng(72), offsets: {}, human: [6], dev: wild });
    expect(closeTo(estimateOf([...base, race]), estimateOf(base))).toBe(true);
  });

  it('a practice alone and a qualifying alone each teach it (push sessions)', () => {
    for (const kind of ['practice', 'qualifying'] as const) {
      const out = estimateOf([driverSession({ ref: `alone-${kind}`, kind, rng: createRng(73), offsets: {}, dev: (s) => (s === 0 ? 0.008 : 0) })]);
      expect(valueIn(out, aiDriverOf(0)) - defaultOf(ratingOf(aiDriverOf(0))), kind).toBeGreaterThan(0.003);
    }
  });

  it('an equal-car practice teaches driver values (design §4: driver values only), the equalised car common to all: its drivers’ deviations come back, never the snapshot’s car offsets', () => {
    const offsets = plantedOffsets(createRng(74));
    const cars = driverValues({ cars: offsets });
    // equal cars: every car the same in the laps, whatever the snapshot's car offsets
    const equal = [0, 1, 2].map((i) => driverSession({ ref: `equal-${i}`, rng: createRng(75 + i), index: i, offsets: {}, equalCars: true, dev: (s) => (s === 0 ? 0.006 : s === 1 ? -0.006 : 0) }));
    const out = estimateOf(equal, cars);
    expect(valueIn(out, aiDriverOf(0)) - defaultOf(ratingOf(aiDriverOf(0)))).toBeGreaterThan(0.003);
    expect(valueIn(out, aiDriverOf(1)) - defaultOf(ratingOf(aiDriverOf(1)))).toBeLessThan(-0.003);
    // a driver of a car the snapshot rates fast is not read as slow: its value tracks its own laps only
    const same = estimateOf(equal, driverValues());
    for (const slot of [2, 3, 8, 9]) expect(Math.abs(valueIn(out, aiDriverOf(slot)) - valueIn(same, aiDriverOf(slot))), `slot ${slot}`).toBeLessThanOrEqual(2e-4);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace estimator: parents and thin data (R60, R61, R63, R65; design §2)', () => {
  it('a person with 2 sessions keeps a wide spread: at least its population’s round τ, and far wider than its laps’ own scatter', () => {
    const two = pushes(81, { human: [6] }).slice(0, 2);
    const out = estimateOf(two);
    const v = out[personOf(6)]?.[KEY] as ProfileValue;
    expect(v).toBeDefined();
    const tauW = num(out[DRIVER_DEFAULTS]?.[TAU_ROUND] ?? VALUES[DRIVER_DEFAULTS]?.[TAU_ROUND]);
    expect(v.total).toBeGreaterThanOrEqual(0.5 * tauW);
    // 16 laps of 150 ms noise on a 90 s lap: their own scatter alone ≈ 0.0004 of a lap
    expect(v.total).toBeGreaterThan(3 * (150 / 90_000 / Math.sqrt(16)));
  });

  it('an AI driver missing from the ratings file sits at the AI population mean with the widened τ (design §2): its parent value, wider than the population’s spread with the between spread', () => {
    const out = estimateOf([...pushes(82), noDataSlice(UNRATED_AI)]);
    const v = out[UNRATED_AI]?.[KEY] as ProfileValue;
    expect(v).toBeDefined();
    const pop = (out[AI_POPULATION]?.[KEY] ?? VALUES[AI_POPULATION]?.[KEY]) as ProfileValue;
    expect(num(v)).toBeCloseTo(num(pop), 12);
    const tb = num(out[AI_POPULATION]?.[TAU_BETWEEN] ?? VALUES[AI_POPULATION]?.[TAU_BETWEEN]);
    expect(v.total).toBeGreaterThan(Math.hypot(tb, pop.total) * (1 + 1e-6));
    // its level τs are the AI population's (R61)
    for (const k of [TAU_ROUND, TAU_SESSION]) {
      const own = out[UNRATED_AI]?.[k];
      if (own !== undefined) expect(num(own), k).toBeCloseTo(num(out[AI_POPULATION]?.[k] ?? VALUES[AI_POPULATION]?.[k]), 12);
    }
  });

  it('an AI driver’s learned pace moves away from its rating default with its own push laps; the offset estimator holds no ratingGuess (β is driver-pace.rating-guess’s, R89)', () => {
    const dev = (s: number): number => (s === 0 ? 0.006 : s === 1 ? -0.006 : 0);
    const sessions = [...pushes(83, { dev }), ...pushes(84, { dev, round: 'r2' })];
    const out = estimateOf(sessions);
    const d0 = defaultOf(ratingOf(aiDriverOf(0)));
    const v = out[aiDriverOf(0)]?.[KEY] as ProfileValue;
    expect(num(v) - d0).toBeGreaterThan(0.003);
    expect(Math.abs(num(v) - (d0 + 0.006))).toBeLessThanOrEqual(2 * v.total);
    for (const [profile, byKey] of Object.entries(out)) expect(Object.keys(byKey), profile).not.toContain(RATING_GUESS);
  });

  it('β is read (the learned value, R89), never fitted by the offset: a β twice the declared one, in the laps and the snapshot alike, gives every AI driver the same deviation from its default', () => {
    const dev = (s: number): number => (s === 0 ? 0.004 : 0);
    const declared = estimateOf(pushes(85, { dev }));
    const doubled = estimateOf(pushes(85, { dev, beta: 2 * BETA }), driverValues({ beta: 2 * BETA }));
    for (const d of AI_DRIVERS.slice(0, 20)) {
      const r = ratingOf(d);
      // 2e-5: laps are whole ms and the lap scale is the session's median lap (E7 Q2 a)
      expect(Math.abs(valueIn(doubled, d) - defaultOf(r, 2 * BETA) - (valueIn(declared, d) - defaultOf(r))), d).toBeLessThanOrEqual(2e-5);
    }
  });

  it('an AI driver and a person with the same laps against the same car get the same value from the same parent (R60): every slot AI at r_ref, or every slot a person', () => {
    const slots = Array.from({ length: 20 }, (_, s) => s);
    const dev = (s: number): number => 0.0005 * (s - 9.5);
    const atRef = (): number => R_REF;
    const persons = slots.map(personOf);
    // the same parent: 0 ± the same between spread (driver defaults' value exactly 0, the rating default at r_ref 0)
    const values = merged(driverValues({ rating: atRef, persons }), { [DRIVER_DEFAULTS]: { [KEY]: pv(0, 0) } });
    const ai = estimateOf(pushes(86, { dev, rating: atRef }), values);
    const human = estimateOf(pushes(86, { dev, rating: atRef, human: slots }), values);
    for (const s of slots) {
      const a = ai[aiDriverOf(s)]?.[KEY];
      const h = human[personOf(s)]?.[KEY];
      expect(a, `slot ${s} AI`).toBeDefined();
      expect(h, `slot ${s} person`).toBeDefined();
      expect(Math.abs(num(a) - num(h)), `slot ${s}`).toBeLessThanOrEqual(1e-9);
      expect(Math.abs((a as ProfileValue).total - (h as ProfileValue).total), `slot ${s} total`).toBeLessThanOrEqual(1e-9);
    }
  });
});

// The draws `checkEstimator` runs on `wear-factors`' estimators (E12; R84, D8) and the world they read: the tyre factor,
// the overall correction, each slick's correction, the driver factor, the field's and the driver's lap noise and the
// field's swing, each with the values it reads. `estimators.test.ts` and the observe budget (`observe.budget.test.ts`)
// both draw from here (Task Y: the test file's own copy is gone; the draws are the same code in the same order, so the
// budget times the same first draw).
import type { ProfileId } from '@pitwall/domain';
import type { DeepReadonly, ProfileValues, Rng, SessionSlice } from '@pitwall/engine/readers';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { learned } from '../shared/refine/support.ts';
import { aiCars, BETWEEN, DRIVER_TAU, FIELD_TAU, fieldNoiseValues, gauss, K, merged, NOISE, NOISE_TAU, plant, populationValues, ref, SLICKS, type PlantCar } from './support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The world the draws read: the tyre factor per compound, each track's corrections, each driver's factor

/** A fixed tyre factor per slick compound (the AI field's wear against the game's rate, about 0.64; research 26 §2). */
export const F_FIXED: Readonly<Record<number, number>> = { 16: 0.62, 17: 0.63, 18: 0.66, 19: 0.68, 20: 0.7, 21: 0.72, 22: 0.6 };

/** Every track a test plants (track:0…99) with its correction τs per slick compound (D8: field-swing's entries). */
export const swingValues = (tau: { round: number; session: number }): ProfileValues =>
  Object.fromEntries(
    Array.from({ length: 100 }, (_, t) => [
      `track:${t}`,
      Object.fromEntries(SLICKS.flatMap((c) => [
        [K.compoundTauRound(c), learned(tau.round, 0)],
        [K.compoundTauSession(c), learned(tau.session, 0)],
      ])),
    ]),
  );

/**
 * The values a draw reads: the populations, the tyre factors, each track's corrections and each driver's factor and lap
 * noise (`noise`, the draw's planted scatter; E12 Q1 (a): every wear observation's variance reads it), as learned
 * (small spreads).
 */
export const worldValues = (o: {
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

/** Every AI driver of `cars` at factor 1 (the AI field). */
export const atOne = (cars: readonly PlantCar[]): Record<ProfileId, number> => Object.fromEntries(cars.map((c) => [c.driver, 1]));

/** A draw's unique session prefix. */
const prefixOf = (rng: Rng, what: string): string => `${what}-${rng.int(0, 1_000_000_000)}`;

// ---------------------------------------------------------------------------------------------------------------------
// The draws of each estimator (the row's "recover" values)

export const TYRE_COMPOUNDS = [16, 18, 20] as const;

/** The tyre factor: the AI field (every driver at 1, every correction 1) on two tracks, each compound's factor around 0.64. */
export const simulateTyre = (rng: Rng): Simulated => {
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
export const simulateOverall = (rng: Rng): Simulated => {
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
export const simulateCompound =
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

/** The person of the driver draw. */
export const PERSON = 'driver:person:p1';
const AI_N = 14;

/** The driver's factor: 14 AI drivers (around 1, ai-wear-1) and one person (around driver defaults) on one track and compound, the field's and each role's levels moving. */
export const simulateDriver = (rng: Rng): Simulated => {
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

/** The person of the lap-noise draws. */
export const NOISE_PERSON = 'driver:person:n1';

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
export const simulateFieldLapNoise = (rng: Rng): Simulated => {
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
export const simulateDriverLapNoise = (rng: Rng): Simulated => {
  const w = noiseWorld(rng);
  return {
    truth: Object.fromEntries(Object.entries(w.factor).map(([x, v]) => [x, { [K.driverLapNoise]: v }])),
    sessions: w.sessions,
    sessionTruth: w.driverSessions,
    values: merged(populationValues(), Object.fromEntries(NOISE_TRACKS.map((t) => [`track:${t}`, { [K.fieldLapNoise]: learned(w.field[t] ?? NOISE.ai, 0.001) }]))),
  };
};

export const SWING_COMPOUNDS = [16, 18] as const;
/** D8: each track's planted race-to-race τs of the field's wear (in logs), one track swinging twice the other's. */
export const SWING_TAU: Readonly<Record<number, { round: number; session: number }>> = { 3: { round: 0.04, session: 0.06 }, 5: { round: 0.02, session: 0.03 } };

/** Field-swing's draw (D8): on each track the field's wear against the game's rate moves by round and session by that track's planted τs. */
export const swingSessions = (rng: Rng, tau: Readonly<Record<number, { round: number; session: number }>>, rounds = 12, laps = 4): DeepReadonly<SessionSlice>[] => {
  const cars = aiCars(8, (s) => SWING_COMPOUNDS[s % 2] ?? 16);
  const prefix = prefixOf(rng, 'swing');
  return Object.entries(tau).flatMap(([t, ft]) =>
    plant(rng, { prefix: `${prefix}-${t}`, tracks: [Number(t)], rounds, cars, laps, lapSd: 0.03, factor: (c) => F_FIXED[c] ?? 1, correction: () => 1.05, driver: () => 1, fieldTau: ft }).sessions,
  );
};

export const simulateSwing = (rng: Rng): Simulated => ({
  truth: Object.fromEntries(
    Object.entries(SWING_TAU).map(([t, ft]) => [`track:${t}`, Object.fromEntries(SWING_COMPOUNDS.flatMap((c) => [[K.compoundTauRound(c), ft.round], [K.compoundTauSession(c), ft.session]]))]),
  ),
  sessions: swingSessions(rng, SWING_TAU),
  // field-swing reads nothing (first in the chain): the populations only (its parents and between spreads)
  values: populationValues(),
});

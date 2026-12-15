// The draws `checkEstimator` runs on `wear-factors`' estimators that read values (E12; R84, D8), as
// `estimators.test.ts` builds them: the tyre factor, the overall correction, each slick's correction, the driver factor
// and the driver lap-noise factor, each with the values it reads. A copy of that file's generators (it keeps its own:
// the observe budget, `observe.budget.test.ts`, must time the same first draw without changing it).
import type { ProfileId } from '@pitwall/domain';
import type { ProfileValues, Rng } from '@pitwall/engine/readers';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { learned } from '../shared/refine/support.ts';
import { aiCars, BETWEEN, DRIVER_TAU, FIELD_TAU, fieldNoiseValues, gauss, K, merged, NOISE, NOISE_TAU, plant, populationValues, ref, SLICKS, type PlantCar } from './support.ts';

/** A fixed tyre factor per slick compound (the AI field's wear against the game's rate, about 0.64; research 26 §2). */
const F_FIXED: Readonly<Record<number, number>> = { 16: 0.62, 17: 0.63, 18: 0.66, 19: 0.68, 20: 0.7, 21: 0.72, 22: 0.6 };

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

/** The values a draw reads: the populations, the tyre factors, each track's corrections and each driver's factor and lap noise. */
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
    fieldNoiseValues(NOISE.ai),
    swingValues(FIELD_TAU),
    Object.fromEntries(
      Object.entries(o.drivers ?? {}).map(([p, d]) => [
        p,
        { [K.driver]: learned(d, 0.003), [K.driverLapNoise]: learned((typeof o.noise === 'number' ? o.noise : (o.noise[p] ?? NOISE.ai)) / NOISE.ai, 0.001 / NOISE.ai) },
      ]),
    ),
  );

/** Every AI driver of `cars` at factor 1 (the AI field). */
const atOne = (cars: readonly PlantCar[]): Record<ProfileId, number> => Object.fromEntries(cars.map((c) => [c.driver, 1]));

/** A draw's unique session prefix. */
const prefixOf = (rng: Rng, what: string): string => `${what}-${rng.int(0, 1_000_000_000)}`;

const TYRE_COMPOUNDS = [16, 18, 20] as const;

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

const PERSON = 'driver:person:p1';
const AI_N = 14;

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

const NOISE_PERSON = 'driver:person:n1';
const NOISE_TRACKS = [3, 5] as const;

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
  const driverSessions = planted.flatMap((p, i) => {
    const t = NOISE_TRACKS[i] ?? 3;
    return p.noise.map((byRef, s) => {
      const own = p.fieldNoise[s]?.[ref(`track:${t}`, K.fieldLapNoise)] ?? Number.NaN;
      return Object.fromEntries(Object.entries(byRef).map(([r, x]) => [r, (x * own) / (field[t] ?? NOISE.ai)]));
    });
  });
  return { factor, field, sessions: planted.flatMap((p) => p.sessions), driverSessions };
};

export const simulateDriverLapNoise = (rng: Rng): Simulated => {
  const w = noiseWorld(rng);
  return {
    truth: Object.fromEntries(Object.entries(w.factor).map(([x, v]) => [x, { [K.driverLapNoise]: v }])),
    sessions: w.sessions,
    sessionTruth: w.driverSessions,
    values: merged(populationValues(), Object.fromEntries(NOISE_TRACKS.map((t) => [`track:${t}`, { [K.fieldLapNoise]: learned(w.field[t] ?? NOISE.ai, 0.001) }]))),
  };
};

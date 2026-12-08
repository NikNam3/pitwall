// Shared by `wear-factors`' estimator and refinement tests (race model Plan 2 E12; math §2.2, §3.2, §4.2; design §8;
// R31, R36, R42, R46, R49, R57, R61, R68): sessions of wear laps as the projection holds them (the four corners' wear at
// the lap's start and end, the fitted set's usable life, car-driver spans, a stint per car, the weather), and planted
// draws of the factors: wear per lap = 70 / usableLife × tyre factor × the track's correction of the compound × the
// driver's factor × the field's and the driver role's round and session levels (in logs) × lap noise, the lap noise a
// driver's own log scatter (`wear-factors.lapNoise`, E12 Q1 (a)) with its round and session levels.
import {
  actualCompoundFromCode,
  carDriverSpans,
  carId,
  known,
  LEARN_HYPER_DEFAULTS,
  unknown,
  visualCompoundFromCode,
  type Association,
  type Corners,
  type EntryKey,
  type FrameNumber,
  type Known,
  type LapRecord,
  type Percent,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionUid,
  type Span,
  type StintRecord,
  type ValueRef,
  type WeatherRecord,
} from '@pitwall/domain';
import type { DeepReadonly, EstimatorCtx, ProfileValues, ReadValue, Rng, SessionSlice } from '@pitwall/engine/readers';
import { history, lap } from '../../../../test-support/builders/index.ts';
import { sliceOf, type SliceInput } from '../../src/shared/slices/index.ts';
import { learned } from '../shared/refine/support.ts';

/** The estimators' context in these tests: no config (each unit's defaults), the learning hyperparameters (ν 4). */
export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** The slick compounds an estimator learns (game ids; 7 and 8 are deferred, R31). */
export const SLICKS = [16, 17, 18, 19, 20, 21, 22] as const;

/** A usable life per compound (laps), as TyreSets states it on one track at one race length. */
export const USABLE_LIFE: Readonly<Record<number, number>> = { 16: 18, 17: 22, 18: 28, 19: 34, 20: 40, 21: 46, 22: 14, 7: 30, 8: 30 };

/** The game's own wear rate of `compound` in % per lap, in the mean of the four corners (math §2.2: 70 / usableLife). */
export const gameRate = (compound: number): number => 70 / (USABLE_LIFE[compound] ?? 30);

/** One standard normal draw (Box–Muller). */
export const gauss = (rng: Rng): number => {
  const u = Math.max(rng.next(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng.next());
};

/** A value reference `<profile>|<key>`. */
export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** The keys of the unit. */
export const K = {
  tyre: 'wear-factors.tyre',
  overall: 'wear-factors.trackCorrection',
  compound: (c: number): EntryKey => `wear-factors.trackCorrection.${c}`,
  driver: 'wear-factors.driver',
  /** R84: the field's lap noise (track each, a log scatter) and a driver role's factor against it (driver each). */
  fieldLapNoise: 'wear-factors.fieldLapNoise',
  driverLapNoise: 'wear-factors.driverLapNoiseFactor',
  /** D8: the race-to-race spreads of a track's correction per compound, owned by `field-swing`. */
  compoundTauRound: (c: number): EntryKey => `wear-factors.trackCorrection.${c}.tauRound`,
  compoundTauSession: (c: number): EntryKey => `wear-factors.trackCorrection.${c}.tauSession`,
} as const;

/** The retired key (run5 revision §2.5) and its estimator. */
export const RETIRED_NOISE = { key: 'wear-factors.lapNoise', estimator: 'wear-factors.lap-noise' } as const;

/** The estimator ids of the unit (entry-keys §1; the per-compound split of F8: one measurement isolates each). */
export const IDS = {
  tyre: 'wear-factors.tyre',
  overall: 'wear-factors.track-correction',
  compound: (c: number): string => `wear-factors.track-correction-${c}`,
  driver: 'wear-factors.driver',
  fieldLapNoise: 'wear-factors.field-lap-noise',
  driverLapNoise: 'wear-factors.driver-lap-noise',
  fieldSwing: 'wear-factors.field-swing',
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// Laps and sessions

const TEMPLATE = lap();
const LAP_MS = 90_000;

/** How the lap's wear spreads over the corners: evenly, or with the front left the worst corner (1.34 × the mean). */
export type CornerShape = 'even' | 'uneven';
const SHAPES: Readonly<Record<CornerShape, Corners<number>>> = {
  even: { fl: 1, fr: 1, rl: 1, rr: 1 },
  // mean 1; the worst corner 1.34 × the mean (research 22's 0.86 worst corner against research 26's 0.64 mean)
  uneven: { fl: 1.34, fr: 1, rl: 0.86, rr: 0.8 },
};

/** Every corner at `pct` (the lap's start). */
const cornersOf = (pct: number, at: number, hidden: boolean): Corners<Known<Percent>> => {
  const one = (): Known<Percent> => (hidden ? unknown('realism') : known(pct as Percent, at));
  return { fl: one(), fr: one(), rl: one(), rr: one() };
};

/** Each corner at `start` plus its share of the lap's wear `rate` (the four corners' mean gains `rate`). */
const endCorners = (start: number, rate: number, shape: CornerShape, at: number, hidden: boolean): Corners<Known<Percent>> => {
  const s = SHAPES[shape];
  const one = (m: number): Known<Percent> => (hidden ? unknown('realism') : known((start + rate * m) as Percent, at));
  return { fl: one(s.fl), fr: one(s.fr), rl: one(s.rl), rr: one(s.rr) };
};

/** One car of a session: its slot, its driver role and the role's profile, its compound and the wear ratio of each lap against the game's rate. */
export type SessionCar = {
  slot: number;
  role: 'ai' | 'human';
  driver: ProfileId;
  compound: number;
  /** Per lap (lap 1 first) the lap's wear against the game's rate, in the mean of the four corners. */
  ratios: readonly number[];
  /** Realism hides this car's wear and sets (C8). */
  hidden?: boolean;
};

/** A wear lap of `car`'s lap `n` (1-based): it starts at `(n − 1) × 90 s`, completes on frame `100 n + slot`. */
const wearLap = (car: SessionCar, n: number, ratio: number, shape: CornerShape): LapRecord => {
  const completedAt = n * LAP_MS + car.slot * 10;
  const rate = gameRate(car.compound) * ratio;
  const startPct = (n - 1) * gameRate(car.compound) * 0.7;
  const compound = actualCompoundFromCode(car.compound);
  const visual = visualCompoundFromCode(car.compound);
  return {
    ...TEMPLATE,
    carId: carId(car.slot),
    lapNumber: n,
    lapTimeMs: LAP_MS,
    completedAt,
    frame: (100 * n + car.slot) as FrameNumber,
    actualCompound: compound,
    visualCompound: visual,
    tyreAgeAtStart: n - 1,
    wearAtStartPct: cornersOf(startPct, completedAt - LAP_MS, car.hidden === true),
    wearAtEndPct: endCorners(startPct, rate, shape, completedAt, car.hidden === true),
    tyreSets:
      car.hidden === true
        ? unknown('realism')
        : known(
            [
              {
                actualCompound: compound,
                visualCompound: visual,
                wearPct: startPct + rate,
                available: true,
                fitted: true,
                recommendedSession: 0,
                lifeSpanLaps: (USABLE_LIFE[car.compound] ?? 30) + 6,
                usableLifeLaps: USABLE_LIFE[car.compound] ?? 30,
                lapDeltaMs: 0,
              },
            ],
            completedAt,
          ),
  };
};

/** A closed car-driver span of slot `slot`, driven by `role` over every frame of the session. */
const roleSpan = (slot: number, role: 'ai' | 'human'): Span => ({
  machine: carDriverSpans.machine,
  id: 0,
  carId: carId(slot),
  kind: role,
  start: 0,
  end: 10_000_000,
  confirmed: true,
  detail: undefined,
  startFrame: 0 as FrameNumber,
  endFrame: 1_000_000 as FrameNumber,
});

/** The weather at the session's first frame: clear, or light rain (no lap of the session is dry, R19). */
export const weatherOf = (rain: boolean): WeatherRecord[] => [{ frame: 0 as FrameNumber, at: 0, weather: known(rain ? 'lightRain' : 'clear', 0), trackTempC: known(30, 0), airTempC: known(22, 0) }];

/** The laps, stints, weather and car-driver spans of `cars` (one stint each, from lap 1). */
export const projectionOf = (cars: readonly SessionCar[], o: { shape?: CornerShape; rain?: boolean } = {}) => {
  const laps = cars.flatMap((c) => c.ratios.map((r, i) => wearLap(c, i + 1, r, o.shape ?? 'even')));
  const stints: StintRecord[] = cars.map((c) => ({
    carId: carId(c.slot),
    firstLap: 1,
    lastLap: c.ratios.length,
    actualCompound: actualCompoundFromCode(c.compound),
    visualCompound: visualCompoundFromCode(c.compound),
    tyreAgeAtFitting: 0,
    frame: (100 * c.ratios.length + c.slot) as FrameNumber,
  }));
  return { laps, stints, weather: weatherOf(o.rain === true), spans: { [carDriverSpans.machine]: cars.map((c) => roleSpan(c.slot, c.role)) } };
};

/** The association of `cars` on track `track`: cars by slot, each compound's tyre profile, each role's driver. */
export const associationOf = (track: number, cars: readonly SessionCar[]): Association => {
  const slots = Math.max(0, ...cars.map((c) => c.slot + 1));
  const by = (slot: number) => cars.find((c) => c.slot === slot);
  return {
    track: `track:${track}`,
    car: Array.from({ length: slots }, (_, s) => `car:${s}`),
    tyre: Object.fromEntries([...new Set(cars.map((c) => c.compound))].map((c) => [c, `tyre:${c}`])),
    aiDriver: Array.from({ length: slots }, (_, s) => (by(s)?.role === 'ai' ? (by(s)?.driver ?? null) : null)),
    humanDriver: Array.from({ length: slots }, (_, s) => (by(s)?.role === 'human' ? (by(s)?.driver ?? null) : null)),
  };
};

/** One stored session of wear laps as M12's reader slices it (one feed, its final association, C62c). */
export const wearSession = (o: {
  uid: string;
  weekend: string;
  kind?: 'race' | 'practice' | 'qualifying';
  track: number;
  cars: readonly SessionCar[];
  raceLength?: RaceLength | 'unknown';
  shape?: CornerShape;
  rain?: boolean;
  association?: Association;
  /** The session ran with equal car performance (E12 Q2 (c): it teaches no wear entry). */
  equalCars?: boolean;
}): DeepReadonly<SessionSlice> =>
  sliceOf({
    ref: { sessionUid: o.uid as SessionUid, weekendId: o.weekend },
    round: o.weekend,
    feedCar: carId(0),
    kind: o.kind ?? 'race',
    startedAt: '2026-11-20T10:00:00Z',
    projection: history(projectionOf(o.cars, { ...(o.shape !== undefined && { shape: o.shape }), ...(o.rain !== undefined && { rain: o.rain }) })),
    settings: { aiDifficulty: known(90, 0), equalCars: known(o.equalCars === true, 0), totalLaps: known(Math.max(1, ...o.cars.map((c) => c.ratios.length)), 0), raceLength: o.raceLength ?? 'full' },
    track: unknown('notApplicable'),
    association: o.association ?? associationOf(o.track, o.cars),
    gameVersion: null,
  });

/** `slice` without slot `slot`'s laps, stints and car-driver spans, its association naming no driver for the slot. */
export const dropCar = (slice: DeepReadonly<SessionSlice>, slot: number): DeepReadonly<SessionSlice> => {
  const car = carId(slot);
  const p = slice.projection;
  const spans = Object.fromEntries(Object.entries(p.spans).map(([m, list]) => [m, (list ?? []).filter((s) => !('carId' in s) || s.carId !== car)]));
  const a = slice.association;
  const input = {
    ...slice,
    projection: { ...p, laps: p.laps.filter((l) => l.carId !== car), stints: p.stints.filter((s) => s.carId !== car), spans },
    association: { ...a, aiDriver: a.aiDriver.map((d, i) => (i === slot ? null : d)), humanDriver: a.humanDriver.map((d, i) => (i === slot ? null : d)) },
  };
  return sliceOf(input as unknown as SliceInput);
};

/** `slice` as if it ran with equal car performance (E12 Q2 (c): it teaches no wear entry), under its own id `uid`. */
export const equalOf = (slice: DeepReadonly<SessionSlice>, uid: string): DeepReadonly<SessionSlice> =>
  sliceOf({ ...slice, ref: { ...slice.ref, sessionUid: uid as SessionUid }, settings: { ...slice.settings, equalCars: known(true, 0) } } as unknown as SliceInput);

/**
 * A session whose association names `profile` (of any kind) for a role that drove no frames: a statistic that concerns
 * the profile and holds no data of it (`checkEstimator`'s `noData`).
 */
export const namingOnly = (profile: ProfileId): DeepReadonly<SessionSlice> => {
  const base: Association = { track: 'track:3', car: ['car:0'], tyre: {}, aiDriver: [null], humanDriver: [null] };
  const association: Association = profile.startsWith('track:')
    ? { ...base, track: profile }
    : profile.startsWith('tyre:') && profile !== 'tyre:population'
      ? { ...base, tyre: { [Number(profile.slice('tyre:'.length))]: profile } }
      : profile.startsWith('driver:ai:')
        ? { ...base, aiDriver: [profile] }
        : profile.startsWith('driver:person:')
          ? { ...base, humanDriver: [profile] }
          : base;
  return wearSession({ uid: `no-data-${profile}`, weekend: 'no-data', track: 3, cars: [], association });
};

// ---------------------------------------------------------------------------------------------------------------------
// Planted draws

export type PlantCar = { slot: number; role: 'ai' | 'human'; driver: ProfileId; compound: number };

/** What a draw plants: per track `rounds` rounds of `kinds` sessions, every car on its compound, `laps` laps each. */
export type Plant = {
  prefix: string;
  tracks: readonly number[];
  rounds: number;
  kinds?: readonly ('race' | 'practice')[];
  cars: readonly PlantCar[];
  laps: number;
  /** The lap noise in logs (every driver's, unless `noise` gives a driver's own). */
  lapSd: number;
  /** A driver's own lap noise in logs (its `wear-factors.lapNoise`), in place of `lapSd`. */
  noise?: (profile: ProfileId) => number;
  /** The lap noise's level per driver role (kind 1), in its unit: it moves the driver's scatter by round and session. */
  noiseTau?: { round: number; session: number };
  factor: (compound: number) => number;
  correction: (track: number, compound: number) => number;
  driver: (profile: ProfileId) => number;
  /** The field's wear level per compound (the track's correction's level, kind 1), in logs. */
  fieldTau?: { round: number; session: number };
  /** Each driver role's level, in logs. */
  driverTau?: { round: number; session: number };
  shape?: CornerShape;
};

/**
 * The planted sessions with each session's planted session values θ_s of the field's level, of each driver role, of
 * each driver's lap-noise factor against the session's field and of the field's lap noise (math §8.1; R84: the field's
 * = the lap-count-weighted geometric mean of the AI roles' scatters, each driver's factor its scatter ÷ that).
 */
export type Planted = {
  sessions: DeepReadonly<SessionSlice>[];
  field: Record<ValueRef, number>[];
  drivers: Record<ValueRef, number>[];
  noise: Record<ValueRef, number>[];
  fieldNoise: Record<ValueRef, number>[];
};

export function plant(rng: Rng, p: Plant): Planted {
  const kinds = p.kinds ?? ['practice', 'race'];
  const ft = p.fieldTau ?? { round: 0, session: 0 };
  const dt = p.driverTau ?? { round: 0, session: 0 };
  const compounds = [...new Set(p.cars.map((c) => c.compound))];
  const nt = p.noiseTau;
  const out: Planted = { sessions: [], field: [], drivers: [], noise: [], fieldNoise: [] };
  for (const t of p.tracks) {
    for (let r = 0; r < p.rounds; r++) {
      const fieldRound = new Map(compounds.map((c) => [c, ft.round * gauss(rng)]));
      const driverRound = new Map(p.cars.map((c) => [c.driver, dt.round * gauss(rng)]));
      // drawn only when the draw plants a noise level, so the draws without one stay as they were
      const noiseRound = new Map(p.cars.map((c) => [c.driver, nt === undefined ? 0 : nt.round * gauss(rng)]));
      for (const kind of kinds) {
        const fieldSession = new Map(compounds.map((c) => [c, ft.session * gauss(rng)]));
        const driverSession = new Map(p.cars.map((c) => [c.driver, dt.session * gauss(rng)]));
        const noiseSession = new Map(p.cars.map((c) => [c.driver, nt === undefined ? 0 : nt.session * gauss(rng)]));
        const scatter: Record<ProfileId, number> = {};
        const field: Record<ValueRef, number> = {};
        for (const c of compounds) field[ref(`track:${t}`, K.compound(c))] = p.correction(t, c) * Math.exp((fieldRound.get(c) ?? 0) + (fieldSession.get(c) ?? 0));
        const drivers: Record<ValueRef, number> = {};
        const cars: SessionCar[] = p.cars.map((c) => {
          const level = (driverRound.get(c.driver) ?? 0) + (driverSession.get(c.driver) ?? 0);
          drivers[ref(c.driver, K.driver)] = p.driver(c.driver) * Math.exp(level);
          const sd = Math.max(0, (p.noise?.(c.driver) ?? p.lapSd) + (noiseRound.get(c.driver) ?? 0) + (noiseSession.get(c.driver) ?? 0));
          scatter[c.driver] = sd;
          const mean = Math.log(p.factor(c.compound) * p.driver(c.driver)) + level + Math.log(field[ref(`track:${t}`, K.compound(c.compound))] ?? 1);
          return { ...c, ratios: Array.from({ length: p.laps }, () => Math.exp(mean + sd * gauss(rng))) };
        });
        out.sessions.push(wearSession({ uid: `${p.prefix}-t${t}-r${r}-${kind}`, weekend: `${p.prefix}-t${t}-r${r}`, kind, track: t, cars, ...(p.shape !== undefined && { shape: p.shape }) }));
        // R84: the field's lap noise = the AI roles' geometric mean scatter (every car runs `laps` laps: equal weights)
        const ai = p.cars.filter((c) => c.role === 'ai');
        const fieldNoise = ai.length === 0 ? Number.NaN : Math.exp(ai.reduce((s, c) => s + Math.log(scatter[c.driver] as number), 0) / ai.length);
        const noise: Record<ValueRef, number> = {};
        for (const c of p.cars) if (ai.length > 0) noise[ref(c.driver, K.driverLapNoise)] = (scatter[c.driver] as number) / fieldNoise;
        out.field.push(field);
        out.drivers.push(drivers);
        out.noise.push(noise);
        out.fieldNoise.push(ai.length === 0 ? {} : { [ref(`track:${t}`, K.fieldLapNoise)]: fieldNoise });
      }
    }
  }
  return out;
}

/** `n` AI cars in slots 0…n−1 (AI drivers `driver:ai:<100 + slot>`), each on `compound(slot)`. */
export const aiCars = (n: number, compound: (slot: number) => number): PlantCar[] =>
  Array.from({ length: n }, (_, slot) => ({ slot, role: 'ai' as const, driver: `driver:ai:${100 + slot}`, compound: compound(slot) }));

// ---------------------------------------------------------------------------------------------------------------------
// Values

/** A level's τs on a profile (`<key>.tauRound`, `.tauSession`), and on a population their spreads between profiles too. */
export const tausOf = (key: EntryKey, round: number, session: number, population = false): Record<EntryKey, ProfileValue> => ({
  [`${key}.tauRound`]: learned(round, 0),
  [`${key}.tauSession`]: learned(session, 0),
  ...(population && { [`${key}.tauRound.tauBetween`]: learned(0.5, 0), [`${key}.tauSession.tauBetween`]: learned(0.5, 0) }),
});

/** The field's planted level τs (in logs): the field's wear factor moves about 6 % between sessions (math §2.2). */
export const FIELD_TAU = { round: 0.03, session: 0.05 } as const;
/** A driver role's planted level τs (in logs). */
export const DRIVER_TAU = { round: 0.008, session: 0.012 } as const;
/** The lap noise's planted level τs (in its unit, a log scatter). */
export const NOISE_TAU = { round: 0.002, session: 0.003 } as const;
/** The lap noise the populations hold (a log scatter): the AI field's, driver defaults'; and how much a driver's differs around it. */
export const NOISE = { ai: 0.03, person: 0.05, between: 0.005 } as const;
/** How much an AI driver's factor differs around the AI field (about 2 %), a person's around driver defaults. */
export const BETWEEN = { tyre: 0.05, overall: 0.1, compound: 0.05, ai: 0.02, person: 0.15 } as const;

/**
 * The population values every estimator reads as parents and between spreads (R61): the tyre population's factor, the
 * track population's corrections, the AI driver population's and driver defaults' driver factor and lap noise, each
 * with its `tauBetween`, `raceLengthBetween` (where per setting) and, for kind-1 entries, its level τs.
 */
export const populationValues = (): ProfileValues => ({
  'tyre:population': {
    [K.tyre]: learned(0.64, 0.1),
    [`${K.tyre}.tauBetween`]: learned(BETWEEN.tyre, 0),
    [`${K.tyre}.raceLengthBetween`]: learned(0.05, 0),
  },
  'track:population': {
    [K.overall]: learned(1, 0.1),
    [`${K.overall}.tauBetween`]: learned(BETWEEN.overall, 0),
    [`${K.overall}.raceLengthBetween`]: learned(0.05, 0),
    ...Object.fromEntries(
      SLICKS.flatMap((c) => [
        [K.compound(c), learned(1, 0.1)],
        [`${K.compound(c)}.tauBetween`, learned(BETWEEN.compound, 0)],
        [`${K.compound(c)}.raceLengthBetween`, learned(0.05, 0)],
      ]),
    ),
    ...SLICKS.reduce<Record<EntryKey, ProfileValue>>((acc, c) => ({ ...acc, ...tausOf(K.compound(c), FIELD_TAU.round, FIELD_TAU.session, true) }), {}),
    // R84: the field's lap noise (a log scatter), track each with the track population's as parent
    [K.fieldLapNoise]: learned(NOISE.ai, 0.002),
    [`${K.fieldLapNoise}.tauBetween`]: learned(NOISE.between, 0),
    ...tausOf(K.fieldLapNoise, NOISE_TAU.round, NOISE_TAU.session, true),
  },
  'driver:ai-population': {
    [K.driver]: learned(1, 0.02),
    [`${K.driver}.tauBetween`]: learned(BETWEEN.ai, 0),
    [`${K.driver}.raceLengthBetween`]: learned(0.05, 0),
    ...tausOf(K.driver, DRIVER_TAU.round, DRIVER_TAU.session, true),
    // R84: a driver role's factor against the field's lap noise (an AI driver's parent = the zero point 1)
    [K.driverLapNoise]: learned(1, 0.05),
    [`${K.driverLapNoise}.tauBetween`]: learned(NOISE.between / NOISE.ai, 0),
    ...tausOf(K.driverLapNoise, NOISE_TAU.round / NOISE.ai, NOISE_TAU.session / NOISE.ai, true),
  },
  'driver:defaults': {
    [K.driver]: learned(1.25, 0.05),
    [`${K.driver}.tauBetween`]: learned(BETWEEN.person, 0),
    [`${K.driver}.raceLengthBetween`]: learned(0.05, 0),
    ...tausOf(K.driver, DRIVER_TAU.round, DRIVER_TAU.session, true),
    [K.driverLapNoise]: learned(NOISE.person / NOISE.ai, 0.15),
    [`${K.driverLapNoise}.tauBetween`]: learned(NOISE.between / NOISE.ai, 0),
    ...tausOf(K.driverLapNoise, NOISE_TAU.round / NOISE.ai, NOISE_TAU.session / NOISE.ai, true),
  },
});

/** Every track a wear test plants (track:0…99) with the field's lap noise `field` (a log scatter). */
export const fieldNoiseValues = (field: number): ProfileValues =>
  Object.fromEntries(Array.from({ length: 100 }, (_, t) => [`track:${t}`, { [K.fieldLapNoise]: learned(field, 0.001) }]));

/**
 * Each of `drivers` with lap noise `sd` (a log scatter: what every wear observation's variance reads, E12 Q1 (a)), as
 * R84 holds it: the field's `NOISE.ai` on every track, the driver's factor `sd / NOISE.ai`.
 */
export const noiseValues = (drivers: readonly ProfileId[], sd: number): ProfileValues =>
  merged(fieldNoiseValues(NOISE.ai), Object.fromEntries(drivers.map((d) => [d, { [K.driverLapNoise]: learned(sd / NOISE.ai, 0.001 / NOISE.ai) }])));

/** Several sets of values merged profile by profile. */
export const merged = (...sets: readonly ProfileValues[]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const s of sets) for (const [p, byKey] of Object.entries(s)) out[p] = { ...out[p], ...byKey };
  return out;
};

/** A read over `values` (as a run snapshot or learning's stage before gives them). */
export const readOf =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** A value's number (its known value). */
export const num = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('num: no known value');
  return v.value.value;
};

// Shared by `fuel`'s estimator and refinement tests (race model Plan 2 E14; math §2.3, §3.2; design §8; R31, R44, R46,
// R49, R60–R62; C8, C29, C62a): sessions of known burns as an estimator reads them, the resolved values its estimate and
// observe read, and the simulated draws `checkEstimator` recovers.
//
// A session: every car runs `laps` laps of 90 s; lap n of car slot c completes on frame n × 100 + c + 1 (race clock
// 900 ms a frame), so lap n covers frames ((n − 1) × 100 + c + 1, n × 100 + c + 1]. Every car is on the slick C3; one
// clear weather record at frame 0 (dry, R19) unless the session has rain; each car's role (AI or human) from one
// car-driver span over the whole session. A lap's burn = its fuel at start − at end; lap 1 starts with the loaded fuel.
import fc from 'fast-check';
import {
  carDriverSpans,
  carId,
  known,
  unknown,
  type Association,
  type EntryKey,
  type LapRecord,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionUid,
  type Span,
  type ValueRef,
  type Weather,
  type WeatherRecord,
} from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, ProfileValues, SessionSlice } from '@pitwall/engine/readers';
import { LEARN_HYPER_DEFAULTS } from '@pitwall/domain';
import { history, lap, neutralisation, RACE_PHASES } from '../../../../test-support/builders/index.ts';
import { createRng, type Rng } from '../../../engine/src/util/rng.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { normal } from '../../../engine/test/support/toy-estimators.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { ALL_ENTRIES } from '../../src/shared/entries/index.ts';
import { sliceOf } from '../../src/shared/slices/index.ts';

/** Race-clock ms per frame: a lap of 100 frames is 90 s. */
export const MS_PER_FRAME = 900;
/** Frames per lap. */
export const FRAMES_PER_LAP = 100;
/** The fuel every car is loaded with: lap 1 starts with it (the formation lap burns none). */
export const LOADED_KG = 100;

/** The context every test estimates and observes in (ν 4, review H8). */
export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** One car of a session: the driver profile its role names, the role, its burn factor (× the session's base burn). */
export type FuelCar = {
  driver: ProfileId;
  role: 'ai' | 'human';
  factor: number;
  /** Its fuel hidden by realism (C8): every lap's fuel `unknown('realism')`. */
  hidden?: boolean;
  /** Its own multiplier per lap (n from 1), default 1: lap noise. */
  noise?: (n: number) => number;
};

/** A lap only partly under the SC and the VSC: its number, each neutralisation's share of the lap and burn factor. */
export type MixedLap = { lap: number; sc: { share: number; factor: number }; vsc: { share: number; factor: number } };

/** The mixture of a mixed lap: its burn over a green lap's (user Q11 A). */
export const mixtureOf = (m: MixedLap): number => 1 - m.sc.share - m.vsc.share + m.sc.share * m.sc.factor + m.vsc.share * m.vsc.factor;

/** A session of known burns. */
export type FuelSession = {
  uid: string;
  /** The round (weekend id): sessions of one round share it. */
  round?: string;
  kind: 'practice' | 'qualifying' | 'race';
  track: ProfileId;
  cars: readonly FuelCar[];
  laps: number;
  /** The base burn of a green lap at factor 1, kg. */
  base: number;
  /** Laps (numbers) under the SC for the whole lap, and the SC burn factor. */
  sc?: { laps: readonly number[]; factor: number };
  /** Laps under the VSC for the whole lap, and the VSC burn factor. */
  vsc?: { laps: readonly number[]; factor: number };
  /** A neutralised share of these laps (SC), as a fraction of the lap; the lap burns as green. */
  scShare?: { laps: readonly number[]; share: number };
  /**
   * Laps only partly under the SC and the VSC (user Q11 A, 2026-11-25): each lap's record holds its shares, and the lap
   * burns by the mixture `base · f · (1 − s_sc − s_vsc + s_sc · k_sc + s_vsc · k_vsc)`.
   */
  mixed?: readonly MixedLap[];
  /** The first lap from whose start light rain falls (R19): it and every later lap are not dry. */
  rainFromLap?: number;
  /** No weather record at all (C3: no dry lap). */
  noWeather?: boolean;
  startedAt?: string;
  raceLength?: RaceLength | 'unknown';
  equalCars?: boolean;
};

/** The frame lap `n` of car slot `slot` completes on. */
export const lapFrame = (n: number, slot: number): number => n * FRAMES_PER_LAP + slot + 1;

/** The burn of lap `n` of `car` in session `s`, kg. */
export const burnOf = (s: FuelSession, car: FuelCar, n: number): number => {
  const m = s.mixed?.find((x) => x.lap === n);
  const neutral = s.sc?.laps.includes(n) ? s.sc.factor : s.vsc?.laps.includes(n) ? s.vsc.factor : m !== undefined ? mixtureOf(m) : 1;
  return s.base * car.factor * neutral * (car.noise?.(n) ?? 1);
};

const weatherRecord = (frame: number, w: Weather): WeatherRecord => ({
  frame,
  at: frame * MS_PER_FRAME,
  weather: known(w, frame * MS_PER_FRAME),
  trackTempC: known(30, frame * MS_PER_FRAME),
  airTempC: known(25, frame * MS_PER_FRAME),
});

/** The laps of session `s`, car by car. */
export const lapsOf = (s: FuelSession): LapRecord[] =>
  s.cars.flatMap((car, slot) => {
    let fuel = LOADED_KG;
    return Array.from({ length: s.laps }, (_, i) => {
      const n = i + 1;
      const burn = burnOf(s, car, n);
      const frame = lapFrame(n, slot);
      const at = frame * MS_PER_FRAME;
      const start = fuel;
      fuel -= burn;
      const m = s.mixed?.find((x) => x.lap === n);
      const share = s.sc?.laps.includes(n)
        ? { scShare: 1, vscShare: 0 }
        : s.vsc?.laps.includes(n)
          ? { scShare: 0, vscShare: 1 }
          : m !== undefined
            ? { scShare: m.sc.share, vscShare: m.vsc.share }
            : s.scShare?.laps.includes(n)
              ? { scShare: s.scShare.share, vscShare: 0 }
              : { scShare: 0, vscShare: 0 };
      return lap({
        carId: carId(slot),
        lapNumber: n,
        lapTimeMs: FRAMES_PER_LAP * MS_PER_FRAME,
        completedAt: at,
        frame,
        tyreAgeAtStart: i,
        fuelAtStartKg: car.hidden ? unknown('realism') : known(start, at),
        fuelAtEndKg: car.hidden ? unknown('realism') : known(start - burn, at),
        ...share,
      });
    });
  });

/** The car-driver span of slot `slot` over the whole session. */
const roleSpan = (slot: number, role: 'ai' | 'human', laps: number): Span => ({
  machine: carDriverSpans.machine,
  id: 0,
  carId: carId(slot),
  kind: role,
  start: 0,
  end: lapFrame(laps + 1, 0) * MS_PER_FRAME,
  confirmed: true,
  detail: undefined,
  startFrame: 0,
  endFrame: lapFrame(laps + 1, 0),
});

/** The session-phase spans of a race: the formation lap before lap 1, an SC or VSC span over each neutralised lap. */
const phaseSpansOf = (s: FuelSession): Span[] => {
  if (s.kind !== 'race') return [];
  const formation = { machine: RACE_PHASES, id: 0, kind: 'formation', start: 0, end: MS_PER_FRAME, confirmed: true, detail: undefined, startFrame: 0, endFrame: 1 } as unknown as Span;
  const neutral = (laps: readonly number[], kind: 'SC' | 'VSC'): Span[] =>
    laps.map((n, i) => {
      const from = (n - 1) * FRAMES_PER_LAP + 1;
      const to = n * FRAMES_PER_LAP + s.cars.length + 1;
      return neutralisation({ kind, id: i + 1, start: from * MS_PER_FRAME, end: to * MS_PER_FRAME, startFrame: from, endFrame: to });
    });
  return [formation, ...neutral(s.sc?.laps ?? [], 'SC'), ...neutral(s.vsc?.laps ?? [], 'VSC')];
};

/** The association of session `s`: its track, a car per slot, the C3's tyre, each slot's driver in its role. */
export const associationOf = (s: FuelSession): Association => ({
  track: s.track,
  car: s.cars.map((_, slot) => `car:${slot}`),
  tyre: { 18: 'tyre:18' },
  aiDriver: s.cars.map((c) => (c.role === 'ai' ? c.driver : null)),
  humanDriver: s.cars.map((c) => (c.role === 'human' ? c.driver : null)),
});

/** The weather records of session `s`. */
export const weatherOf = (s: FuelSession): WeatherRecord[] => {
  if (s.noWeather) return [];
  // just after every car's previous lap ended: the lap before stays dry, every car's lap `rainFromLap` is not
  const rain = s.rainFromLap === undefined ? [] : [weatherRecord((s.rainFromLap - 1) * FRAMES_PER_LAP + s.cars.length + 1, 'lightRain')];
  return [weatherRecord(0, 'clear'), ...rain];
};

/** The spans of session `s` by machine: each car's car-driver span; a race's formation and neutralisation spans. */
export const spansOf = (s: FuelSession): Record<string, Span[]> => ({
  [carDriverSpans.machine]: s.cars.map((c, slot) => roleSpan(slot, c.role, s.laps)),
  [RACE_PHASES]: phaseSpansOf(s),
});

/** Session `s` as an estimator reads it (M3's `sliceOf`: role frames from the car-driver spans). */
export const fuelSlice = (s: FuelSession): DeepReadonly<SessionSlice> =>
  sliceOf({
    ref: { sessionUid: s.uid as SessionUid, weekendId: s.round ?? 'w1' },
    round: s.round ?? 'w1',
    feedCar: carId(0),
    kind: s.kind,
    startedAt: s.startedAt ?? '2026-11-01T10:00:00Z',
    projection: history({ laps: lapsOf(s), weather: weatherOf(s), spans: spansOf(s) }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(s.equalCars ?? false, 0), totalLaps: known(s.laps, 0), raceLength: s.raceLength ?? 'unknown' },
    track: unknown('notApplicable'),
    association: associationOf(s),
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;

// ---------------------------------------------------------------------------------------------------------------------
// Values

/** A learned value `value ± total` (df 30). */
export const learnedPv = (value: number, total: number): ProfileValue => pv(value, total, total, { df: 30, spreadKind: 'predictive' });

/** The declared default of `key` (the catalogue's, F8), as a resolved value. */
export const declaredPv = (key: EntryKey): ProfileValue => {
  const d = ALL_ENTRIES.find((e) => e.key === key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`no declared value of ${key}`);
  return pv(d.declared.value.value, d.declared.spread);
};

/**
 * The populations' values of entry `key` as a run snapshot resolves them with nothing learned: the population's own
 * value, its level τs (each profile's parent, R61), their spreads between profiles, the between spread and the
 * race-length spread, every one its declared default; for a driver entry in both holders (`driver:ai-population`,
 * `driver:defaults`).
 */
export const populationValues = (key: EntryKey, holders: readonly ProfileId[]): ProfileValues => {
  // a noise entry is not per setting (no race-length spread): only the keys the catalogue declares
  const keys = [key, `${key}.tauRound`, `${key}.tauSession`, `${key}.tauRound.tauBetween`, `${key}.tauSession.tauBetween`, `${key}.tauBetween`, `${key}.raceLengthBetween`].filter((k) => ALL_ENTRIES.some((e) => e.key === k));
  return Object.fromEntries(holders.map((h) => [h, Object.fromEntries(keys.map((k) => [k, declaredPv(k)]))]));
};

/** Two sets of values merged profile by profile. */
export const mergeValues = (...sets: readonly ProfileValues[]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const s of sets) for (const [p, byKey] of Object.entries(s)) out[p] = { ...out[p], ...byKey };
  return out;
};

/** A value's reference. */
export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** A value's number; throws when absent or unknown. */
export const num = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('num: no known value');
  return v.value.value;
};

// ---------------------------------------------------------------------------------------------------------------------
// The simulated draws (`checkEstimator`'s `simulate`), each planting the row's "recover" values (entry keys §2's
// expected values: base 1.8 kg per lap, SC 0.57, VSC 0.62, burn factor 1 for AI drivers) and each session's θ_s.

/** A normal draw of sd `sd`. */
const gauss = (rng: Rng, sd: number): number => sd * normal(rng);

/** The tracks every draw uses. */
export const TRACKS: readonly ProfileId[] = ['track:3', 'track:5'];
/** Six AI drivers, one per slot. */
export const AI_DRIVERS: readonly ProfileId[] = Array.from({ length: 6 }, (_, i) => `driver:ai:${i + 1}`);
/** Their learned burn factors in the base, SC and VSC draws (read; the burns are simulated with exactly these). */
export const AI_FACTORS: Readonly<Record<ProfileId, number>> = Object.fromEntries(AI_DRIVERS.map((d, i) => [d, 0.97 + 0.012 * i]));
/** Rounds per track in a draw. */
const ROUNDS = 3;

/** The lap noise of the base, SC, VSC and burn-factor draws: a log scatter of 1 % per car and lap. */
export const LAP_NOISE = 0.01;

/** Lap noise of log sd `sd` (multiplicative), per car and lap (default LAP_NOISE). */
const lapNoise = (rng: Rng, sd: number = LAP_NOISE): ((n: number) => number) => {
  const draws = Array.from({ length: 64 }, () => Math.exp(gauss(rng, sd)));
  return (n) => draws[n % draws.length] as number;
};

/**
 * The noise entries (E14 Q1 A): each lap's learned log scatter around its session's value; the track scatters' and the
 * field burn's estimators read nothing. R84: the burn factor's scatter is the track's field burn noise
 * (`fuel.fieldBurnNoise`) × the driver's factor against it (`fuel.driverBurnNoiseFactor`).
 */
export const NOISE_KEY = { base: 'fuel.base.noise', sc: 'fuel.sc.noise', vsc: 'fuel.vsc.noise', fieldBurn: 'fuel.fieldBurnNoise', driverBurn: 'fuel.driverBurnNoiseFactor' } as const;

/** The retired key (run5 revision §2.5) and its estimator. */
export const RETIRED_BURN_NOISE = { key: 'fuel.burnFactor.noise', estimator: 'fuel.burn-factor-noise' } as const;

/** Each track's learned scatters (`fuel.base.noise`, `.sc.noise`, `.vsc.noise`), as the run snapshot holds them (read by base, sc-burn, vsc-burn). */
export const trackNoiseValues = (sigma: number = LAP_NOISE): ProfileValues =>
  Object.fromEntries(TRACKS.map((t) => [t, { [NOISE_KEY.base]: learnedPv(sigma, sigma / 10), [NOISE_KEY.sc]: learnedPv(sigma, sigma / 10), [NOISE_KEY.vsc]: learnedPv(sigma, sigma / 10) }]));

/** Each track's learned field burn noise `sigma` (R84). */
export const fieldBurnNoiseValues = (sigma: number = LAP_NOISE): ProfileValues => Object.fromEntries(TRACKS.map((t) => [t, { [NOISE_KEY.fieldBurn]: learnedPv(sigma, sigma / 10) }]));

/**
 * Each of `drivers`' learned burn scatter `sigma` (read by burn-factor), as R84 holds it: the field's LAP_NOISE on every
 * track, the driver's factor `sigma / LAP_NOISE`.
 */
export const driverNoiseValues = (drivers: readonly ProfileId[], sigma: number | ((d: ProfileId) => number) = LAP_NOISE): ProfileValues =>
  mergeValues(
    fieldBurnNoiseValues(LAP_NOISE),
    Object.fromEntries(
      drivers.map((d) => {
        const s = typeof sigma === 'function' ? sigma(d) : sigma;
        return [d, { [NOISE_KEY.driverBurn]: learnedPv(s / LAP_NOISE, s / 10 / LAP_NOISE) }];
      }),
    ),
  );

/** The AI cars of a base, SC or VSC draw: the six AI drivers at their learned factors, with lap noise. */
const aiCars = (rng: Rng): FuelCar[] => AI_DRIVERS.map((d) => ({ driver: d, role: 'ai', factor: AI_FACTORS[d] as number, noise: lapNoise(rng) }));

/** The AI drivers' learned burn factors, as the run snapshot holds them. */
export const aiFactorValues = (): ProfileValues => Object.fromEntries(AI_DRIVERS.map((d) => [d, { 'fuel.burnFactor': learnedPv(AI_FACTORS[d] as number, 0.01) }]));

/** The values of the base draws: the track population's (declared), the AI drivers' burn factors (R44), each track's learned scatter (read, Q1 A). */
export const baseValues = (): ProfileValues => mergeValues(populationValues('fuel.base', ['track:population']), aiFactorValues(), trackNoiseValues());

/**
 * `fuel.base`: each track's base burn drawn around 1.8 kg (log sd 0.08); per round a round level (log sd 0.02) and per
 * session a session level (log sd 0.03); a practice and a race per round, six AI cars of eight laps each; the race has
 * laps 4 and 5 under the SC (burning 0.57 ×), which base never counts.
 */
export const simulateBase = (rng: Rng): Simulated => {
  const truth: Record<ProfileId, Record<EntryKey, number>> = {};
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const sessionTruth: Record<ValueRef, number>[] = [];
  for (const track of TRACKS) {
    const base = 1.8 * Math.exp(gauss(rng, 0.08));
    truth[track] = { 'fuel.base': base };
    for (let r = 0; r < ROUNDS; r++) {
      const round = Math.exp(gauss(rng, 0.02));
      for (const kind of ['practice', 'race'] as const) {
        const theta = base * round * Math.exp(gauss(rng, 0.03));
        sessions.push(fuelSlice({ uid: `${track}-${r}-${kind}`, round: `${track}-${r}`, kind, track, cars: aiCars(rng), laps: 8, base: theta, ...(kind === 'race' && { sc: { laps: [4, 5], factor: 0.57 } }) }));
        sessionTruth.push({ [ref(track, 'fuel.base')]: theta });
      }
    }
  }
  return { truth, sessions, sessionTruth };
};

/** Each track's learned base burn in the SC, VSC and burn-factor draws (read). */
export const TRACK_BASE: Readonly<Record<ProfileId, number>> = { 'track:3': 1.8, 'track:5': 1.9 };

/** The tracks' learned base burns, as the run snapshot holds them. */
export const trackBaseValues = (): ProfileValues => Object.fromEntries(TRACKS.map((t) => [t, { 'fuel.base': learnedPv(TRACK_BASE[t] as number, 0.02) }]));

/** Each track's learned SC and VSC factor where a draw reads the other neutralisation's (a mixed lap, user Q11 A). */
export const OTHER_FACTOR: Readonly<Record<'fuel.sc' | 'fuel.vsc', number>> = { 'fuel.sc': 0.57, 'fuel.vsc': 0.62 };

/** The other neutralisation's key. */
export const otherOf = (key: 'fuel.sc' | 'fuel.vsc'): 'fuel.sc' | 'fuel.vsc' => (key === 'fuel.sc' ? 'fuel.vsc' : 'fuel.sc');

/** Each track's learned factor of the other neutralisation than `key` (a mixed lap is net of it, R44; user Q11 A). */
export const otherFactorValues = (key: 'fuel.sc' | 'fuel.vsc'): ProfileValues => Object.fromEntries(TRACKS.map((t) => [t, { [otherOf(key)]: learnedPv(OTHER_FACTOR[otherOf(key)], 0.01) }]));

/** The values of the SC or VSC draws: the track population's of `key` (declared), the tracks' base burns and other neutralisation's factor, the AI drivers' factors, each track's learned scatters (read, Q1 A). */
export const neutralisedValues = (key: 'fuel.sc' | 'fuel.vsc'): ProfileValues => mergeValues(populationValues(key, ['track:population']), trackBaseValues(), otherFactorValues(key), aiFactorValues(), trackNoiseValues());

/**
 * `fuel.sc` or `fuel.vsc`: each track's factor drawn around 0.57 (SC) or 0.62 (VSC) (log sd 0.05), a round level (log sd
 * 0.03) and a session level (log sd 0.04); one race per round, six AI cars of ten laps, laps 4–6 wholly under the SC
 * or VSC, lap 7 half under it (the rest green), lap 8 0.4 under it and 0.4 under the other neutralisation at the track's
 * learned other factor (mixtures by the lap record's shares, user Q11 A); green laps at the track's learned base burn ×
 * each driver's learned factor (no base level, so θ_s is the factor alone).
 */
export const simulateNeutralised =
  (key: 'fuel.sc' | 'fuel.vsc') =>
  (rng: Rng): Simulated => {
    const centre = key === 'fuel.sc' ? 0.57 : 0.62;
    const truth: Record<ProfileId, Record<EntryKey, number>> = {};
    const sessions: DeepReadonly<SessionSlice>[] = [];
    const sessionTruth: Record<ValueRef, number>[] = [];
    for (const track of TRACKS) {
      const factor = centre * Math.exp(gauss(rng, 0.05));
      truth[track] = { [key]: factor };
      for (let r = 0; r < ROUNDS; r++) {
        const theta = factor * Math.exp(gauss(rng, 0.03) + gauss(rng, 0.04));
        const neutral = { laps: [4, 5, 6], factor: theta };
        const mix = (lap: number, ownShare: number, otherShare: number): MixedLap => {
          const own = { share: ownShare, factor: theta };
          const other = { share: otherShare, factor: OTHER_FACTOR[otherOf(key)] };
          return key === 'fuel.sc' ? { lap, sc: own, vsc: other } : { lap, sc: other, vsc: own };
        };
        sessions.push(
          fuelSlice({
            uid: `${track}-${r}-race`,
            round: `${track}-${r}`,
            kind: 'race',
            track,
            cars: aiCars(rng),
            laps: 10,
            base: TRACK_BASE[track] as number,
            ...(key === 'fuel.sc' ? { sc: neutral } : { vsc: neutral }),
            mixed: [mix(7, 0.5, 0), mix(8, 0.4, 0.4)],
          }),
        );
        sessionTruth.push({ [ref(track, key)]: theta });
      }
    }
    return { truth, sessions, sessionTruth };
  };

/** The AI drivers and the persons of the burn-factor draws. */
export const FACTOR_AI: readonly ProfileId[] = Array.from({ length: 8 }, (_, i) => `driver:ai:${i + 11}`);
export const FACTOR_PERSONS: readonly ProfileId[] = ['driver:person:dr', 'driver:person:asym'];

/**
 * The values of the burn-factor draws: both driver populations' (declared), the tracks' base burns, and every driver's
 * learned factor `learnedFactors` gives (the field reference's full prediction of each other car, R46).
 */
export const factorValues = (learnedFactors: Readonly<Record<ProfileId, number>>): ProfileValues =>
  mergeValues(
    populationValues('fuel.burnFactor', ['driver:ai-population', 'driver:defaults']),
    trackBaseValues(),
    Object.fromEntries(Object.entries(learnedFactors).map(([d, f]) => [d, { 'fuel.burnFactor': learnedPv(f, 0.02) }])),
    // each driver's learned scatter (read, Q1 A)
    driverNoiseValues(Object.keys(learnedFactors)),
  );

/**
 * `fuel.burnFactor`: eight AI drivers around 1 (log sd 0.02) and two persons around 1.04 (log sd 0.03), the AI field's
 * own spread; per driver a round level (log sd 0.002) and a session level (log sd 0.003), small beside the lap noise,
 * so the planted θ_s against the field stays the driver's own; a practice and a race per round on each track, ten laps
 * each, every car at the track's learned base burn (no field-wide session level). The draw's values hold every
 * driver's learned factor at its truth (each other car's full prediction, R46, R49).
 */
export const simulateFactor = (rng: Rng): Simulated => {
  const truth: Record<ProfileId, Record<EntryKey, number>> = {};
  for (const d of FACTOR_AI) truth[d] = { 'fuel.burnFactor': Math.exp(gauss(rng, 0.02)) };
  for (const d of FACTOR_PERSONS) truth[d] = { 'fuel.burnFactor': 1.04 * Math.exp(gauss(rng, 0.03)) };
  const drivers = [...FACTOR_AI, ...FACTOR_PERSONS];
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const sessionTruth: Record<ValueRef, number>[] = [];
  for (const track of TRACKS) {
    for (let r = 0; r < ROUNDS; r++) {
      const round = Object.fromEntries(drivers.map((d) => [d, Math.exp(gauss(rng, 0.002))]));
      for (const kind of ['practice', 'race'] as const) {
        const theta = Object.fromEntries(drivers.map((d) => [d, (truth[d]?.['fuel.burnFactor'] as number) * (round[d] as number) * Math.exp(gauss(rng, 0.003))]));
        const cars: FuelCar[] = drivers.map((d) => ({ driver: d, role: FACTOR_PERSONS.includes(d) ? 'human' : 'ai', factor: theta[d] as number, noise: lapNoise(rng) }));
        sessions.push(fuelSlice({ uid: `${track}-${r}-${kind}`, round: `${track}-${r}`, kind, track, cars, laps: 10, base: TRACK_BASE[track] as number }));
        sessionTruth.push(Object.fromEntries(drivers.map((d) => [ref(d, 'fuel.burnFactor'), theta[d] as number])));
      }
    }
  }
  const learned = Object.fromEntries(drivers.map((d) => [d, truth[d]?.['fuel.burnFactor'] as number]));
  return { truth, sessions, sessionTruth, values: factorValues(learned) };
};

/** The burn-factor draws' default values (draw 0's learned factors; the no-data check reads them). */
export const factorDefaultValues = (): ProfileValues => simulateFactor(createRng(7919)).values as ProfileValues;

// ---------------------------------------------------------------------------------------------------------------------
// The noise draws (E14 Q1 A): each lap's log burn scatters around its session's centre with the session's planted
// scatter θ_s = σ · round level · session level (log sd 0.05 each). Every car burns at factor 1 and every learned factor
// is 1, so the centre is the same whether or not a noise estimator nets each driver's learned factor out.

/** The AI drivers of the track-noise draws, each at factor 1. */
export const NOISE_AI: readonly ProfileId[] = Array.from({ length: 6 }, (_, i) => `driver:ai:${i + 31}`);

/** The values of a track-noise draw of `key`: the track population's (declared); learned factor 1 for every driver, each track's learned base burn (none read: a noise estimator reads nothing). */
export const trackNoiseDrawValues = (key: 'fuel.base.noise' | 'fuel.sc.noise' | 'fuel.vsc.noise'): ProfileValues =>
  mergeValues(populationValues(key, ['track:population']), trackBaseValues(), Object.fromEntries(NOISE_AI.map((d) => [d, { 'fuel.burnFactor': learnedPv(1, 0.01) }])));

/**
 * `fuel.base.noise`, `fuel.sc.noise` or `fuel.vsc.noise`: each track's scatter drawn around 3 % (base) or 5 % (SC, VSC)
 * (log sd 0.15 between tracks), a round and a session level; base: a practice and a race per round, six cars of eight
 * laps, the race with laps 4–5 under the SC (which base's scatter never counts); SC or VSC: one race per round, six cars
 * of ten laps, laps 4–6 neutralised at the track's 0.57 or 0.62 ×, the green laps at the noise-free base burn (which a
 * neutralised scatter never counts).
 */
export const simulateTrackNoise =
  (key: 'fuel.base.noise' | 'fuel.sc.noise' | 'fuel.vsc.noise') =>
  (rng: Rng): Simulated => {
    const truth: Record<ProfileId, Record<EntryKey, number>> = {};
    const sessions: DeepReadonly<SessionSlice>[] = [];
    const sessionTruth: Record<ValueRef, number>[] = [];
    for (const track of TRACKS) {
      const sigma = (key === 'fuel.base.noise' ? 0.03 : 0.05) * Math.exp(gauss(rng, 0.15));
      truth[track] = { [key]: sigma };
      for (let r = 0; r < ROUNDS; r++) {
        const round = Math.exp(gauss(rng, 0.05));
        const kinds = key === 'fuel.base.noise' ? (['practice', 'race'] as const) : (['race'] as const);
        for (const kind of kinds) {
          const theta = sigma * round * Math.exp(gauss(rng, 0.05));
          const base = TRACK_BASE[track] as number;
          const s: FuelSession =
            key === 'fuel.base.noise'
              ? { uid: `${track}-${r}-${kind}`, round: `${track}-${r}`, kind, track, laps: 8, base, cars: NOISE_AI.map((d) => ({ driver: d, role: 'ai', factor: 1, noise: lapNoise(rng, theta) })), ...(kind === 'race' && { sc: { laps: [4, 5], factor: 0.57 } }) }
              : (() => {
                  const neutralLaps = [4, 5, 6];
                  const neutral = { laps: neutralLaps, factor: key === 'fuel.sc.noise' ? 0.57 : 0.62 };
                  const cars: FuelCar[] = NOISE_AI.map((d) => {
                    const draws = lapNoise(rng, theta);
                    return { driver: d, role: 'ai', factor: 1, noise: (n: number) => (neutralLaps.includes(n) ? draws(n) : 1) };
                  });
                  return { uid: `${track}-${r}-${kind}`, round: `${track}-${r}`, kind, track, laps: 10, base, cars, ...(key === 'fuel.sc.noise' ? { sc: neutral } : { vsc: neutral }) };
                })();
          sessions.push(fuelSlice(s));
          sessionTruth.push({ [ref(track, key)]: theta });
        }
      }
    }
    return { truth, sessions, sessionTruth };
  };

/** The values of the field-burn-noise draws: the track population's (declared), the tracks' base burns, every driver's learned factor 1 (none read: it reads nothing). */
export const fieldBurnNoiseDrawValues = (): ProfileValues =>
  mergeValues(
    populationValues(NOISE_KEY.fieldBurn, ['track:population']),
    trackBaseValues(),
    Object.fromEntries([...FACTOR_AI, ...FACTOR_PERSONS].map((d) => [d, { 'fuel.burnFactor': learnedPv(1, 0.01) }])),
  );

/** The values of the driver-burn-noise draws: both driver populations' (declared), the tracks' base burns, every driver's learned factor, each track's field `field` (read). */
export const driverNoiseDrawValues = (field: Readonly<Record<ProfileId, number>> = Object.fromEntries(TRACKS.map((t) => [t, 0.02]))): ProfileValues =>
  mergeValues(
    populationValues(NOISE_KEY.driverBurn, ['driver:ai-population', 'driver:defaults']),
    trackBaseValues(),
    Object.fromEntries([...FACTOR_AI, ...FACTOR_PERSONS].map((d) => [d, { 'fuel.burnFactor': learnedPv(1, 0.01) }])),
    Object.fromEntries(Object.entries(field).map(([t, s]) => [t, { [NOISE_KEY.fieldBurn]: learnedPv(s, s / 20) }])),
  );

/**
 * The burn noise as R84 holds it: each track's field scatter drawn around 2 % (log sd 0.15); each AI driver's factor
 * against it with a mean log of 0 (the AI field is the reference), each person's around 2 (log sd 0.15); a round and a
 * session level per driver; a practice and a race per round on each track, ten laps each, every car at factor 1 and the
 * track's base burn, so a driver's laps scatter around its own session's centre with its planted θ_s = field × factor ×
 * levels. The field's session value = the AI drivers' geometric mean θ_s (equal laps); a driver's = θ_s ÷ the track's
 * field (the value its estimator reads).
 */
const burnNoiseWorld = (rng: Rng) => {
  const field: Record<ProfileId, number> = Object.fromEntries(TRACKS.map((t) => [t, 0.02 * Math.exp(gauss(rng, 0.15))]));
  const logs = FACTOR_AI.map(() => gauss(rng, 0.15));
  const mean = logs.reduce((a, x) => a + x, 0) / logs.length;
  const factor: Record<ProfileId, number> = Object.fromEntries([...FACTOR_AI.map((d, i) => [d, Math.exp((logs[i] ?? 0) - mean)]), ...FACTOR_PERSONS.map((d) => [d, 2 * Math.exp(gauss(rng, 0.15))])]);
  const drivers = [...FACTOR_AI, ...FACTOR_PERSONS];
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const fieldSessions: Record<ValueRef, number>[] = [];
  const driverSessions: Record<ValueRef, number>[] = [];
  for (const track of TRACKS) {
    for (let r = 0; r < ROUNDS; r++) {
      const round = Object.fromEntries(drivers.map((d) => [d, Math.exp(gauss(rng, 0.05))]));
      for (const kind of ['practice', 'race'] as const) {
        const theta = Object.fromEntries(drivers.map((d) => [d, (field[track] as number) * (factor[d] as number) * (round[d] as number) * Math.exp(gauss(rng, 0.05))]));
        const cars: FuelCar[] = drivers.map((d) => ({ driver: d, role: FACTOR_PERSONS.includes(d) ? 'human' : 'ai', factor: 1, noise: lapNoise(rng, theta[d] as number) }));
        sessions.push(fuelSlice({ uid: `${track}-${r}-${kind}`, round: `${track}-${r}`, kind, track, cars, laps: 10, base: TRACK_BASE[track] as number }));
        fieldSessions.push({ [ref(track, NOISE_KEY.fieldBurn)]: Math.exp(FACTOR_AI.reduce((a, d) => a + Math.log(theta[d] as number), 0) / FACTOR_AI.length) });
        driverSessions.push(Object.fromEntries(drivers.map((d) => [ref(d, NOISE_KEY.driverBurn), (theta[d] as number) / (field[track] as number)])));
      }
    }
  }
  return { field, factor, sessions, fieldSessions, driverSessions };
};

/** `fuel.fieldBurnNoise`: each track's planted field scatter (AI laps only) and each session's θ_s. */
export const simulateFieldBurnNoise = (rng: Rng): Simulated => {
  const w = burnNoiseWorld(rng);
  return { truth: Object.fromEntries(TRACKS.map((t) => [t, { [NOISE_KEY.fieldBurn]: w.field[t] as number }])), sessions: w.sessions, sessionTruth: w.fieldSessions, values: fieldBurnNoiseDrawValues() };
};

/** `fuel.driverBurnNoiseFactor`: every AI driver's and every person's planted factor and each session's θ_s, reading each track's field. */
export const simulateDriverBurnNoise = (rng: Rng): Simulated => {
  const w = burnNoiseWorld(rng);
  return { truth: Object.fromEntries(Object.entries(w.factor).map(([d, f]) => [d, { [NOISE_KEY.driverBurn]: f }])), sessions: w.sessions, sessionTruth: w.driverSessions, values: driverNoiseDrawValues(w.field) };
};

// ---------------------------------------------------------------------------------------------------------------------
// `checkEstimator`'s `gen` and `noData`

/** Statistics as `measure` makes them: one random session of `simulate`'s draws, measured (fast-check, by seed). */
export const measuredGen = <S>(e: Estimator<S>, simulate: (rng: Rng) => Simulated): fc.Arbitrary<S> =>
  fc.integer({ min: 0, max: 1_000_000 }).map((seed) => {
    const rng = createRng(seed);
    const sim = simulate(rng);
    const slice = sim.sessions[rng.int(0, sim.sessions.length - 1)] as DeepReadonly<SessionSlice>;
    return e.measure(slice, CTX);
  });

/**
 * A statistic that concerns `profile` and holds no data of it: a session whose association names it (the track, or a
 * driver role of an extra slot that drove no frame) with no lap of its own; for a population, an empty session.
 */
export const noDataOf =
  <S>(e: Estimator<S>, kind: 'track' | 'driver') =>
  (profile: ProfileId): S => {
    const population = profile.endsWith(':population') || profile === 'driver:ai-population' || profile === 'driver:defaults';
    const track = kind === 'track' && !population ? profile : 'track:9998';
    const s: FuelSession = { uid: `no-data-${profile}`, round: 'no-data', kind: 'race', track, cars: [], laps: 0, base: 1.8 };
    const slice = fuelSlice(s);
    if (kind === 'track' || population) return e.measure(slice, CTX);
    const human = profile.startsWith('driver:person:');
    const association: Association = { ...slice.association, car: ['car:0'], aiDriver: [human ? null : profile], humanDriver: [human ? profile : null] };
    return e.measure({ ...slice, association, roleFrames: [{ car: carId(0), ai: [], human: [] }] } as DeepReadonly<SessionSlice>, CTX);
  };

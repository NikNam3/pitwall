// Shared by `session-levels`' estimator, refinement and budget tests (race model Plan 2 E5, E8; design §6, §8 (the τ_S
// row, the levels block); math §3, §3.2, §5.4; R44, R46, R51, R53, R54, R60, R61, R64; C8, C26, C31, C62a): push
// sessions (practice, qualifying) of known field levels as the `tau-session` and `levels` estimators read them, the
// learned values their observations subtract (R44), and the simulated draws `checkEstimator` recovers.
//
// A session: every car runs `laps` laps on one set fitted on lap 1 (one stint: laps 1 and 2 are its warm-up window);
// lap n of car slot c completes at n · 2T + c ms on the race clock (frame n · FRAMES_PER_LAP + c + 1), so every car's
// lap n starts after every car's lap n − 1 ended: the session progress at its start (R48) is exactly n − 1. Fuel and
// wear stay constant within a session (no burn, wear 0: the loss curve adds nothing), so a lap's state is the same at
// its start and end. A lap's time is the lap formula (L1, math §2.1) with the field level `level` (W + E of the session,
// a fraction of T) at the planted values, plus the car's lap noise:
//   T · (1 + level + car + driver + δ · (D − 90)[AI] + freshOffset + evolution · (n − 1)) + γ · fuel + noise.
// One clear weather record at frame 0 (dry, R19) unless the session has rain; each slot's role (AI or human) from one
// car-driver span over the whole session.
import fc from 'fast-check';
import {
  ActualCompound,
  carDriverSpans,
  carId,
  known,
  LEARN_HYPER_DEFAULTS,
  unknown,
  VisualCompound,
  type Association,
  type Corners,
  type EntryKey,
  type Known,
  type LapRecord,
  type ParentRef,
  type ProfileId,
  type ProfileKind,
  type ProfileValue,
  type SessionUid,
  type Span,
  type StintRecord,
  type WeatherRecord,
} from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, ProfileValues, SessionSlice } from '@pitwall/engine/readers';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { history, lap } from '../../../../test-support/builders/index.ts';
import { createRng, type Rng } from '../../../engine/src/util/rng.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { normal } from '../../../engine/test/support/toy-estimators.ts';
import { gammaDraw } from '../imperfection/support.ts';
import { ALL_ENTRIES } from '../../src/shared/entries/index.ts';
import { sliceOf } from '../../src/shared/slices/index.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

/** The estimator id (entry keys §1, last column). */
export const TAU_SESSION_ID = 'session-levels.tau-session';
/** τ_S, the field's session level spread (math §3), a fraction of the lap (`pctLap`): each track's, toward the global value on the track population (R61). */
export const TAU_S = 'session-levels.base.tauSession';
/** The spread of log τ_S between tracks (R61), on the track population, `dimensionless`. */
export const TAU_S_BETWEEN = 'session-levels.base.tauSession.tauBetween';
/** The estimator it reads (the plan's row): γ and evolution, one block (E4). */
export const FUEL_EVOLUTION_ID = 'track-evolution.fuel-evolution';

export const BASE = 'session-levels.base';
export const EVOLUTION = 'track-evolution.evolution';
export const FUEL_EFFECT = 'track-evolution.fuelEffect';
export const CAR_OFFSET = 'car-pace.offset';
export const DRIVER_OFFSET = 'driver-pace.offset';
export const DIFFICULTY_SLOPE = 'driver-pace.difficultySlope';
export const RACE_MODE = 'driver-pace.raceMode';
export const FRESH_OFFSET = 'tyre-pace.freshOffset';
export const LOSS_SCALE = 'tyre-pace.lossScale';
export const CURVE_KEYS: readonly EntryKey[] = [3, 6, 9, 12, 15, 20, 30].map((k) => `tyre-pace.lossCurve.${k}`);
export const WARMUP_KEYS: readonly EntryKey[] = ['tyre-warmup.lap1', 'tyre-warmup.lap2'];

export const TRACK_POPULATION: ProfileId = 'track:population';

/** The context every test estimates and observes in (ν 4, review H8). */
export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** A value's reference. */
export const ref = (profile: ProfileId, key: EntryKey): `${string}|${string}` => `${profile}|${key}`;

/** A value's number; throws when absent or unknown. */
export const num = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('num: no known value');
  return v.value.value;
};

/** A learned value `value ± total` (df 30). */
export const learnedPv = (value: number, total: number): ProfileValue => pv(value, total, total, { df: 30, spreadKind: 'predictive' });

/** The declared default of `key` (the catalogue's), as a resolved value. */
export const declaredPv = (key: EntryKey): ProfileValue => {
  const d = ALL_ENTRIES.find((e) => e.key === key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`no declared value of ${key}`);
  return pv(d.declared.value.value, d.declared.spread);
};

/** Two sets of values merged profile by profile. */
export const mergeValues = (...sets: readonly ProfileValues[]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const s of sets) for (const [p, byKey] of Object.entries(s)) out[p] = { ...out[p], ...byKey };
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------
// Entry-keys §3: the parents the estimator declares, read from the document (as `shared/entries.test.ts` reads it)

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const DOC = readFileSync(join(ROOT, 'docs', 'superpowers', 'specs', '2026-11-22-race-model-entry-keys.md'), 'utf8');

const PARENT_ROWS: ReadonlyMap<EntryKey, string> = (() => {
  const start = DOC.indexOf('\n## 3. ');
  if (start === -1) throw new Error('the entry-keys document has no section 3');
  const end = DOC.indexOf('\n## ', start + 1);
  const rows = DOC.slice(start, end === -1 ? undefined : end)
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((line) => line.slice(1, -1).split(' | ').map((cell) => cell.trim()));
  return new Map(rows.map((cells) => [(cells[0] ?? '').replace(/^`|`$/g, ''), cells[1] ?? '']));
})();

const parseRef = (text: string, key: EntryKey): ParentRef => {
  if (text === 'null') return null;
  if (text === 'rating') return { rating: true };
  const zero = /^zeroPoint (\S+)$/.exec(text);
  if (zero !== null) return { zeroPoint: zero[1] ?? '' };
  const r = /^(\S+) · (\S+)$/.exec(text);
  if (r === null) throw new Error(`${key}: not a parent: ${text}`);
  return { profile: r[1] ?? '', key: r[2] === 'same' ? key : (r[2] ?? '') };
};

/** Every key of the catalogue whose estimator is `id` (no per-setting copies), with its parents by kind as entry-keys §3 gives them. */
export const docParents = (id: string): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const out: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> = {};
  for (const key of ALL_ENTRIES.filter((e) => e.estimator === id && !e.key.includes('#')).map((e) => e.key)) {
    const cell = PARENT_ROWS.get(key);
    if (cell === undefined) throw new Error(`entry-keys §3 has no row for ${key}`);
    out[key] = Object.fromEntries(
      cell.split('; ').map((part) => {
        const [kind, r] = part.split(' = ');
        return [kind as ProfileKind, parseRef(r ?? '', key)];
      }),
    );
  }
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------
// Compounds

/** The game's actual compound ids (F1 25 UDP spec): C5 16, C3 18. */
export const CODE = { C5: 16, C3: 18 } as const;
export type Code = (typeof CODE)[keyof typeof CODE];
const ACTUAL: Readonly<Record<Code, ActualCompound>> = { 16: ActualCompound.C5, 18: ActualCompound.C3 };
const VISUAL: Readonly<Record<Code, VisualCompound>> = { 16: VisualCompound.soft, 18: VisualCompound.medium };
export const tyreOf = (code: number): ProfileId => `tyre:${code}`;
/** Each compound's learned fresh offset against C3 (fraction of T): the simulation plants exactly these. */
export const OFFSET: Readonly<Record<Code, number>> = { 16: -0.0105, 18: 0 };

// ---------------------------------------------------------------------------------------------------------------------
// Sessions

/** Frames per lap: car slot c's lap n completes on frame n · FRAMES_PER_LAP + c + 1 (C26). */
export const FRAMES_PER_LAP = 1000;

/** The difficulty the difficulty term is centred on (math §2.1 stored form). */
export const D_REF = 90;

/** One car slot: the driver profile its role names, the role, its car (team), the learned offsets it laps at. */
export type PushCar = {
  driver: ProfileId;
  role: 'ai' | 'human';
  car: ProfileId;
  /** Its car's offset (fraction of T), planted and learned. */
  carOffset: number;
  /** Its driver's push pace (fraction of T), planted and learned. */
  driverOffset: number;
  /** Its lap noise per lap number (ms); default a symmetric ± 0.1 % of T by car and lap parity. */
  noiseMs?: (n: number) => number;
};

/** A push session (or race) of known field level. */
export type PushSession = {
  uid: string;
  /** The round (C62): sessions of one round share it. */
  round: string;
  kind: 'practice' | 'qualifying' | 'race';
  track: ProfileId;
  /** The track's base lap T (ms), planted and learned. */
  tMs: number;
  /** The field's planted level of the session, W + E (a fraction of T). */
  level: number;
  cars: readonly PushCar[];
  laps: number;
  /** The fitted compound (default C3). */
  code?: Code;
  /** Every car's fuel, constant over the session (kg; default 50). */
  fuelKg?: number;
  /** The lobby's AI difficulty (default 90). */
  difficulty?: number;
  /** The planted evolution (fraction of T per lap of progress) and fuel effect (ms per kg); default the learned ones of `values`. */
  evolution?: number;
  fuelEffect?: number;
  /** The planted difficulty slope of every AI driver (per point); default the learned one. */
  difficultySlope?: number;
  equalCars?: boolean;
  /** Light rain from frame 0 (no dry lap, R19). */
  rain?: boolean;
  /** Laps 1 and 2 of the set (its warm-up window) slower by this fraction of T (default 0). */
  warmupExtra?: number;
  /** These lap numbers are in-laps, slower by 20 % of T. */
  inLaps?: readonly number[];
  /** These lap numbers are invalid (corner cutting), faster by 3 % of T. */
  invalidLaps?: readonly number[];
  /** The in-laps' and invalid laps' planted error × this (default 1; 0: they run as any lap, still flagged). */
  dirtyScale?: number;
  startedAt?: string;
};

/** The learned values the simulation plants by default (each a single number for every profile of its kind). */
export const LEARNED = { evolution: -0.0002, fuelEffect: 30, difficultySlope: -0.0008 } as const;

/** The default lap noise: ± 0.1 % of T by car and lap parity (mean 0 over an even number of laps). */
const defaultNoise = (slot: number, tMs: number) => (n: number) => ((n + slot) % 2 === 0 ? 1 : -1) * 0.001 * tMs;

const corners = (x: number, at: number): Corners<Known<number>> => ({ fl: known(x, at), fr: known(x, at), rl: known(x, at), rr: known(x, at) });

/** The planted time of lap `n` of slot `slot` in session `s` (see the header). */
export const lapTimeOf = (s: PushSession, slot: number, n: number): number => {
  const c = s.cars[slot] as PushCar;
  const code = s.code ?? CODE.C3;
  const d = s.difficulty ?? D_REF;
  const difficulty = c.role === 'ai' ? (s.difficultySlope ?? LEARNED.difficultySlope) * (d - D_REF) : 0;
  const evolution = (s.evolution ?? LEARNED.evolution) * (n - 1);
  const fraction = 1 + s.level + c.carOffset + c.driverOffset + difficulty + OFFSET[code] + evolution;
  const warmup = n <= 2 ? (s.warmupExtra ?? 0) * s.tMs : 0;
  const dirty = s.dirtyScale ?? 1;
  const inLap = s.inLaps?.includes(n) === true ? 0.2 * dirty * s.tMs : 0;
  const invalid = s.invalidLaps?.includes(n) === true ? -0.03 * dirty * s.tMs : 0;
  const noise = (c.noiseMs ?? defaultNoise(slot, s.tMs))(n);
  return s.tMs * fraction + (s.fuelEffect ?? LEARNED.fuelEffect) * (s.fuelKg ?? 50) + warmup + inLap + invalid + noise;
};

/** The frame lap `n` of slot `slot` completes on. */
export const lapFrame = (n: number, slot: number): number => n * FRAMES_PER_LAP + slot + 1;

/** The laps of session `s`, car by car. */
export const lapsOf = (s: PushSession): LapRecord[] => {
  const code = s.code ?? CODE.C3;
  const fuel = s.fuelKg ?? 50;
  return s.cars.flatMap((_, slot) =>
    Array.from({ length: s.laps }, (__, i) => {
      const n = i + 1;
      const at = n * 2 * s.tMs + slot;
      return {
        ...lap({ carId: carId(slot), lapNumber: n, lapTimeMs: lapTimeOf(s, slot, n), completedAt: at, frame: lapFrame(n, slot) as LapRecord['frame'] }),
        actualCompound: ACTUAL[code],
        visualCompound: VISUAL[code],
        tyreAgeAtStart: i,
        wearAtStartPct: corners(0, at),
        wearAtEndPct: corners(0, at),
        tyreSets: unknown('realism'),
        fuelAtStartKg: known(fuel, at),
        fuelAtEndKg: known(fuel, at),
        inLap: s.inLaps?.includes(n) === true,
        outLap: false,
        scShare: 0,
        vscShare: 0,
        valid: { lap: s.invalidLaps?.includes(n) !== true, sectors: [true, true, true] },
      } as LapRecord;
    }),
  );
};

/** One stint per car, the set fitted new on lap 1 (C26: described on lap 1's start frame). */
const stintsOf = (s: PushSession): StintRecord[] =>
  s.cars.map((_, slot) => ({ carId: carId(slot), firstLap: 1, lastLap: s.laps, actualCompound: ACTUAL[s.code ?? CODE.C3], visualCompound: VISUAL[s.code ?? CODE.C3], tyreAgeAtFitting: 0, frame: 0 as StintRecord['frame'] }));

const weatherOf = (s: PushSession): WeatherRecord[] => [{ frame: 0 as WeatherRecord['frame'], at: 0, weather: known(s.rain === true ? 'lightRain' : 'clear', 0), trackTempC: known(30, 0), airTempC: known(22, 0) }];

/** The car-driver span of slot `slot` over the whole session. */
const roleSpan = (s: PushSession, slot: number): Span =>
  ({
    machine: carDriverSpans.machine,
    id: 0,
    carId: carId(slot),
    kind: (s.cars[slot] as PushCar).role,
    start: 0,
    end: (s.laps + 1) * 2 * s.tMs + 100,
    confirmed: true,
    detail: undefined,
    startFrame: 0,
    endFrame: lapFrame(s.laps + 1, 0),
  }) as Span;

/** The association of session `s`: its track, each slot's car, the fitted compound's tyre, each slot's driver in its role. */
export const associationOf = (s: PushSession): Association => ({
  track: s.track,
  car: s.cars.map((c) => c.car),
  tyre: { [s.code ?? CODE.C3]: tyreOf(s.code ?? CODE.C3) },
  aiDriver: s.cars.map((c) => (c.role === 'ai' ? c.driver : null)),
  humanDriver: s.cars.map((c) => (c.role === 'human' ? c.driver : null)),
});

/** Session `s` as an estimator reads it (M3's `sliceOf`: role frames from the car-driver spans). */
export const pushSlice = (s: PushSession): DeepReadonly<SessionSlice> =>
  sliceOf({
    ref: { sessionUid: s.uid as SessionUid, weekendId: s.round },
    round: s.round,
    feedCar: carId(0),
    kind: s.kind,
    startedAt: s.startedAt ?? '2026-11-01T10:00:00Z',
    projection: history({ laps: lapsOf(s), stints: stintsOf(s), weather: weatherOf(s), spans: { [carDriverSpans.machine]: s.cars.map((_, slot) => roleSpan(s, slot)) } }),
    settings: { aiDifficulty: known(s.difficulty ?? D_REF, 0), equalCars: known(s.equalCars ?? false, 0), totalLaps: known(s.laps, 0), raceLength: 'unknown' },
    track: unknown('notApplicable'),
    association: associationOf(s),
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;

// ---------------------------------------------------------------------------------------------------------------------
// The field and its learned values

/** The tracks of the tests and draws, with their base lap T (ms): tracks 3 and 5, and tracks 10 … 25 (80 s + 1 s per id). */
export const TRACK_T: Readonly<Record<ProfileId, number>> = {
  'track:3': 90_000,
  'track:5': 100_000,
  ...Object.fromEntries(Array.from({ length: 16 }, (_, k) => [`track:${10 + k}`, 80_000 + 1000 * (10 + k)])),
};
export const TRACKS: readonly ProfileId[] = Object.keys(TRACK_T);

/** Eight AI cars, two per team: car offsets −0.6 … +0.6 %, driver offsets −0.3 … +0.4 %. */
export const AI_FIELD: readonly PushCar[] = Array.from({ length: 8 }, (_, i) => ({
  driver: `driver:ai:${i + 1}`,
  role: 'ai' as const,
  car: `car:${Math.floor(i / 2)}`,
  carOffset: -0.006 + 0.004 * Math.floor(i / 2),
  driverOffset: -0.003 + 0.001 * i,
}));

/** A person in slot 8 (`driver:person:sam` in `car:4`), at push pace `driverOffset`, its laps scattering by `noiseMs`. */
export const person = (driverOffset = 0.002, noiseMs?: (n: number) => number): PushCar => ({ driver: 'driver:person:sam', role: 'human', car: 'car:4', carOffset: 0, driverOffset, ...(noiseMs !== undefined && { noiseMs }) });

/**
 * The learned values the observation subtracts (R44), at the values the simulation plants: each track's T, evolution
 * and fuel effect; each car's offset; each driver's push pace, difficulty slope and race mode; each compound's fresh
 * offset, loss curve (any: wear stays 0), loss scale and warm-up (0); the track population's τ_S and its between
 * spread as declared (the priors of each track's τ_S, R61).
 */
export const fieldValues = (cars: readonly PushCar[] = AI_FIELD, o: { evolution?: number; fuelEffect?: number; base?: (track: ProfileId) => number } = {}): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const t of TRACKS) {
    out[t] = {
      [BASE]: learnedPv(o.base?.(t) ?? (TRACK_T[t] as number), 50),
      [EVOLUTION]: learnedPv(o.evolution ?? LEARNED.evolution, 0.00005),
      [FUEL_EFFECT]: learnedPv(o.fuelEffect ?? LEARNED.fuelEffect, 3),
    };
  }
  for (const c of cars) {
    out[c.car] = { [CAR_OFFSET]: learnedPv(c.carOffset, 0.001) };
    out[c.driver] = { [DRIVER_OFFSET]: learnedPv(c.driverOffset, 0.001), [DIFFICULTY_SLOPE]: learnedPv(LEARNED.difficultySlope, 0.0002), [RACE_MODE]: learnedPv(0, 0.003) };
  }
  for (const code of [CODE.C3, CODE.C5]) {
    const byKey: Record<EntryKey, ProfileValue> = { [FRESH_OFFSET]: learnedPv(OFFSET[code], code === CODE.C3 ? 0 : 0.0005), [LOSS_SCALE]: learnedPv(1, 0.1) };
    CURVE_KEYS.forEach((k, i) => (byKey[k] = learnedPv(100 * (i + 1), 20)));
    for (const k of WARMUP_KEYS) byKey[k] = learnedPv(0, 50);
    out[tyreOf(code)] = byKey;
  }
  out[TRACK_POPULATION] = { [TAU_S]: declaredPv(TAU_S), [TAU_S_BETWEEN]: declaredPv(TAU_S_BETWEEN) };
  return out;
};

/** A round of a practice and a qualifying on `track` (practice: C3, 60 kg, 10 laps; qualifying: C5, 10 kg, 4 laps). */
export const pushRound = (o: { round: string; track?: ProfileId; practice: number; qualifying: number; cars?: readonly PushCar[]; practiceLaps?: number; qualifyingLaps?: number; difficulty?: number }): PushSession[] => {
  const track = o.track ?? 'track:3';
  const common = { round: o.round, track, tMs: TRACK_T[track] as number, cars: o.cars ?? AI_FIELD, ...(o.difficulty !== undefined && { difficulty: o.difficulty }) };
  return [
    { ...common, uid: `${o.round}-p`, kind: 'practice', level: o.practice, laps: o.practiceLaps ?? 10, code: CODE.C3, fuelKg: 60 },
    { ...common, uid: `${o.round}-q`, kind: 'qualifying', level: o.qualifying, laps: o.qualifyingLaps ?? 4, code: CODE.C5, fuelKg: 10 },
  ];
};

/**
 * `rounds` rounds on `track` at a planted τ_S: per round a round level W (sd 0.2 %) and each session's level E, Student-t
 * of scale τ_S at the run's ν (`studentLevel`; R25: τ is the Student-t scale, supervisor ruling round 2 Req 2), the
 * practice at W + E_p, the qualifying at W + E_q.
 */
export const plantedRounds = (track: ProfileId, tau: number, rounds: number, rng: Rng): PushSession[] =>
  Array.from({ length: rounds }, (_, r) => {
    const w = 0.002 * normal(rng);
    const ep = studentLevel(rng, tau, CTX.hyper.nu);
    const eq = studentLevel(rng, tau, CTX.hyper.nu);
    return pushRound({ round: `${track}-r${r}`, track, practice: w + ep, qualifying: w + eq });
  }).flat();

// ---------------------------------------------------------------------------------------------------------------------
// The simulated draws (`checkEstimator`'s `simulate`): each track's planted τ_S, the global one and the spread of log
// τ_S between tracks are recovered (R61; entry keys §2's expected value appears only as the centre the draws scatter
// around).

/** The tracks of a draw and its rounds per track. */
const SIM_TRACKS: readonly ProfileId[] = ['track:3', 'track:5', 'track:10', 'track:11'];
const ROUNDS = 6;

/**
 * A session level of scale `tau` (R25: τ is the Student-t scale, supervisor ruling round 2 Req 2): `τ · z / √λ`,
 * λ ~ Gamma(ν/2, rate ν/2) at the run's ν; ν = ∞ the normal `τ · z`.
 */
export const studentLevel = (rng: Rng, tau: number, nu: number): number => {
  const z = normal(rng);
  if (!Number.isFinite(nu)) return tau * z;
  return (tau * z) / Math.sqrt(gammaDraw(rng, nu / 2, 2 / nu));
};

/**
 * τ_S per track (R61): the global τ_S drawn around 0.44 % of a lap (log sd 0.3), the spread of log τ_S between tracks
 * drawn in [0.15, 0.6], each track's τ_S = global · exp(spread · z); per round on each track a round level W (sd 0.2 %)
 * and a lobby difficulty (80, 90 or 100, the same for the round's two sessions); per session its level E, Student-t of
 * scale the track's τ_S at the run's ν (`studentLevel`, R25); a practice (C3, 60 kg, 10 laps) and a qualifying (C5, 10 kg, 4 laps) per round, the eight AI cars, every
 * lap with lap noise of sd 0.2 % of T. Every learned value the observation subtracts is at its planted value.
 */
export const simulateTauSession = (rng: Rng): Simulated => {
  const global = 0.0044 * Math.exp(0.3 * normal(rng));
  const between = 0.15 + 0.45 * rng.next();
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const truth: Record<ProfileId, Record<EntryKey, number>> = { [TRACK_POPULATION]: { [TAU_S]: global, [TAU_S_BETWEEN]: between } };
  for (const track of SIM_TRACKS) {
    const tau = global * Math.exp(between * normal(rng));
    truth[track] = { [TAU_S]: tau };
    const tMs = TRACK_T[track] as number;
    for (let r = 0; r < ROUNDS; r++) {
      const w = 0.002 * normal(rng);
      const difficulty = [80, 90, 100][r % 3] as number;
      for (const s of pushRound({ round: `${track}-r${r}`, track, practice: 0, qualifying: 0, difficulty })) {
        const draws = AI_FIELD.map(() => Array.from({ length: s.laps }, () => 0.002 * tMs * normal(rng)));
        const cars = AI_FIELD.map((c, slot) => ({ ...c, noiseMs: (n: number) => draws[slot]?.[n - 1] as number }));
        sessions.push(pushSlice({ ...s, cars, level: w + studentLevel(rng, tau, CTX.hyper.nu) }));
      }
    }
  }
  return { truth, sessions };
};

/** Statistics as `measure` makes them: one random session of a draw of `simulate` (default τ_S's), measured (fast-check, by seed). */
export const measuredGen = <S>(e: Estimator<S>, simulate: (rng: Rng) => Simulated = simulateTauSession): fc.Arbitrary<S> =>
  fc.integer({ min: 0, max: 1_000_000 }).map((seed) => {
    const rng = createRng(seed);
    const sim = simulate(rng);
    return e.measure(sim.sessions[rng.int(0, sim.sessions.length - 1)] as DeepReadonly<SessionSlice>, CTX);
  });

/**
 * A statistic with no data of `profile`: a practice that drove no lap on `profile` when it is a track (so the estimate
 * names it; its τ_S is then its parent's, the global one ± the between spread), else on an unused track (the
 * population's estimate alone: its declared defaults).
 */
export const noDataOf =
  <S>(e: Estimator<S>) =>
  (profile: ProfileId): S =>
    e.measure(
      pushSlice({ uid: `no-data-${profile}`, round: `no-data-${profile}`, kind: 'practice', track: profile.startsWith('track:') && profile !== TRACK_POPULATION ? profile : 'track:9998', tMs: 90_000, level: 0, cars: [], laps: 0 }),
      CTX,
    );

// ---------------------------------------------------------------------------------------------------------------------
// E8: `session-levels.levels` (T per track, τ_W per track toward the global one with their between spread, δ_diff, and
// the spread of T between tracks; design §8, math §3, §5.4; R51, R53, R54, R61). The rounds' field levels differ by
// track (T), round level W (each track's τ_W), session level E (τ_S, E5's, fixed) and lobby difficulty (δ_diff · (D − 90)
// on AI laps) at once.

/** The estimator id (entry keys §1, last column). */
export const LEVELS_ID = 'session-levels.levels';
/** τ_W, the field's round level spread (math §3), `pctLap`: each track's, toward the global value on the track population (R61). */
export const TAU_W = 'session-levels.base.tauRound';
/** The spread of log τ_W between tracks (R61), on the track population. */
export const TAU_W_BETWEEN = 'session-levels.base.tauRound.tauBetween';
/** The spread of T between tracks (math §4.2), on the track population (ms). */
export const BASE_BETWEEN = 'session-levels.base.tauBetween';
/** δ_diff, the global AI difficulty slope (math §5.4), per point, on the AI driver population. */
export const DELTA = 'session-levels.difficultySlope';
export const AI_POPULATION: ProfileId = 'driver:ai-population';

/** The estimators `levels` reads (the plan's row; tyre-pace.* = its four estimators). */
export const LEVELS_READS: readonly string[] = [
  TAU_SESSION_ID,
  'car-pace.offset',
  'driver-pace.offset',
  'tyre-pace.fresh-offset',
  'tyre-pace.loss-curve',
  'tyre-pace.field-lap-noise',
  'tyre-pace.driver-lap-noise',
  'tyre-pace.loss-scale',
  FUEL_EVOLUTION_ID,
];

/** The τ_S every track of E8's tests and draws holds, learned and fixed (E5's; review F6). */
export const TAU_S_FIXED = 0.0044;

/**
 * The values `levels` reads: the field's (`fieldValues`; every driver's own `driver-pace.difficultySlope` at its parent,
 * the declared δ_diff, as before any per-driver learning), each track's τ_S learned at `TAU_S_FIXED`, and the parents
 * of its own values as declared: the track population's T, τ_W and their between spreads, the AI population's δ_diff.
 */
export const levelsValues = (cars: readonly PushCar[] = AI_FIELD, o: Parameters<typeof fieldValues>[1] = {}): ProfileValues => {
  const out = fieldValues(cars, o) as Record<ProfileId, Record<EntryKey, ProfileValue>>;
  for (const t of TRACKS) out[t] = { ...out[t], [TAU_S]: learnedPv(TAU_S_FIXED, 0.0005) };
  out[TRACK_POPULATION] = {
    ...out[TRACK_POPULATION],
    [TAU_S]: learnedPv(TAU_S_FIXED, 0.0005),
    [BASE]: declaredPv(BASE),
    [BASE_BETWEEN]: declaredPv(BASE_BETWEEN),
    [TAU_W]: declaredPv(TAU_W),
    [TAU_W_BETWEEN]: declaredPv(TAU_W_BETWEEN),
  };
  out[AI_POPULATION] = { ...out[AI_POPULATION], [DELTA]: declaredPv(DELTA) };
  return out;
};

/** One planted round: its round level `w`, each session's level `ep`, `eq` (default 0), its lobby difficulty. */
export type PlantedRound = { round: string; w: number; ep?: number; eq?: number; difficulty: number };

/**
 * A track's rounds (a practice and a qualifying each, `pushRound`), its laps at base lap `tMs` (default the track's
 * `TRACK_T`) and every AI driver's difficulty slope `slope` (default the learned one): per round the practice at
 * W + E_p, the qualifying at W + E_q.
 */
export const levelRounds = (track: ProfileId, rounds: readonly PlantedRound[], o: { tMs?: number; slope?: number; cars?: readonly PushCar[]; startedAt?: string } = {}): PushSession[] =>
  rounds.flatMap((r) =>
    pushRound({ round: r.round, track, practice: r.w + (r.ep ?? 0), qualifying: r.w + (r.eq ?? 0), difficulty: r.difficulty, ...(o.cars !== undefined && { cars: o.cars }) }).map((s) => ({
      ...s,
      ...(o.tMs !== undefined && { tMs: o.tMs }),
      ...(o.slope !== undefined && { difficultySlope: o.slope }),
      ...(o.startedAt !== undefined && { startedAt: o.startedAt }),
    })),
  );

/** `n` rounds on `track` cycling through `difficulties`, round levels ± `w` by a fixed pattern, sessions at the round's level. */
export const patternRounds = (track: ProfileId, n: number, difficulties: readonly number[], w = 0.002): PlantedRound[] =>
  Array.from({ length: n }, (_, r) => ({ round: `${track}-r${r}`, w: (r % 3 === 0 ? 1 : r % 3 === 1 ? -1 : 0) * w, ep: (r % 2 === 0 ? 1 : -1) * 0.001, eq: (r % 2 === 0 ? -1 : 1) * 0.001, difficulty: difficulties[r % difficulties.length] as number }));

/** The tracks of an E8 draw, the difficulties each cycles through (track 11: one difficulty) and its rounds. */
const LEVEL_TRACKS: readonly { track: ProfileId; difficulties: readonly number[] }[] = [
  { track: 'track:3', difficulties: [70, 80, 90, 100] },
  { track: 'track:5', difficulties: [100, 90, 80, 70] },
  { track: 'track:10', difficulties: [80, 90, 100] },
  { track: 'track:11', difficulties: [90] },
];
const LEVEL_ROUNDS = 8;

/**
 * One E8 draw (R61; math §3, §5.4): δ_diff uniform in [−0.0016, −0.0002] per point (wider than its declared default, so
 * the data, not the default, recovers it); the global τ_W around 0.21 % (log sd 0.3), the spread of log τ_W between
 * tracks in [0.15, 0.6], each track's τ_W = global · exp(spread · z); each track's T its `TRACK_T` · (1 + 1 % · z), away
 * from the learned T the values hold (T is this estimator's own output); per round a round level W (Student-t of scale
 * the track's τ_W at the run's ν, R25) and a lobby difficulty; per session its level E (Student-t, τ_S fixed at
 * `TAU_S_FIXED`); every lap with lap noise of sd 0.2 % of T. Every other learned value is at its planted value. The
 * session values `observe` recovers (θ_s = T · (1 + W + E), ms) are planted for the sessions at difficulty 90, where
 * no difficulty term enters (the values hold every driver's own slope at its parent, not the draw's δ_diff).
 */
export const simulateLevels = (rng: Rng): Simulated => {
  const nu = CTX.hyper.nu;
  const delta = -0.0016 + 0.0014 * rng.next();
  const global = 0.0021 * Math.exp(0.3 * normal(rng));
  const between = 0.15 + 0.45 * rng.next();
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const sessionTruth: Record<string, number>[] = [];
  const truth: Record<ProfileId, Record<EntryKey, number>> = {
    [TRACK_POPULATION]: { [TAU_W]: global, [TAU_W_BETWEEN]: between },
    [AI_POPULATION]: { [DELTA]: delta },
  };
  for (const { track, difficulties } of LEVEL_TRACKS) {
    const tauW = global * Math.exp(between * normal(rng));
    const tMs = (TRACK_T[track] as number) * (1 + 0.01 * normal(rng));
    truth[track] = { [BASE]: tMs, [TAU_W]: tauW };
    for (let r = 0; r < LEVEL_ROUNDS; r++) {
      const w = studentLevel(rng, tauW, nu);
      const difficulty = difficulties[r % difficulties.length] as number;
      for (const s of pushRound({ round: `${track}-r${r}`, track, practice: 0, qualifying: 0, difficulty })) {
        const draws = AI_FIELD.map(() => Array.from({ length: s.laps }, () => 0.002 * tMs * normal(rng)));
        const cars = AI_FIELD.map((c, slot) => ({ ...c, noiseMs: (n: number) => draws[slot]?.[n - 1] as number }));
        const level = w + studentLevel(rng, TAU_S_FIXED, nu);
        sessions.push(pushSlice({ ...s, tMs, cars, level, difficultySlope: delta }));
        sessionTruth.push(difficulty === D_REF ? { [ref(track, BASE)]: tMs * (1 + level) } : {});
      }
    }
  }
  return { truth, sessions, values: levelsValues(), sessionTruth };
};

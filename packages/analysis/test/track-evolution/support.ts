// Shared by `track-evolution`'s estimator, refinement and budget tests (race model Plan 2 E4; design §8, math §2.1,
// §3.2; R36, R44, R48, R57, R60, R61, R68, R80; review F5; C3, C8, C26, C31, C62a): simulated sessions whose lap times
// carry a track's evolution by session progress and its fuel effect, the draws `checkEstimator` recovers, and the
// values a run snapshot holds.
//
// The one estimator of the row, `track-evolution.fuel-evolution` (a block, R36): `track-evolution.fuelEffect` (γ, kind
// 2, ms per kg) and `track-evolution.evolution` (kind 1, the field's level, % of lap per lap of session progress), from
// a session's dry clean laps outside warm-up windows against session progress (R48: the field's mean completed laps at
// the lap's start) and fuel, as within-car contrasts (each car's laps against its own session mean, so car and driver
// offsets cancel; never `fieldReference`, review F5), the tyre part of `statePartMs` subtracted (fresh offset, the wear
// part `lossScale × lossCurveAtMs(curve, wear %)`, R80).
//
// The simulation's lap: `T · (1 + evolution · progress + freshOffset_k) + lossScale × curve_k(wear % at the lap's
// middle) + warm-up(set age) + γ · fuel at the lap's start + car offset + noise (+ 4 s on in-laps and out-laps)`.
// Progress is computed exactly as L1's `progressLapsAt` defines it (every lap's start = its car's previous lap's end or
// its run's start; the laps completed at or before it ÷ the cars with a lap). The fuel burn is the same 1.5 kg on every
// lap, so the fuel at the lap's start and at its middle differ by a constant within a car (which the contrast removes).
// The planted values are this file's own (research numbers appear nowhere as a test's correct output).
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
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionKind,
  type Span,
  type StintRecord,
  type WeatherRecord,
} from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type EstimatorCtx, type ProfileValues, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import { history, lap } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { ALL_ENTRIES, sliceOf } from '../../src/index.ts';
import {
  aiSeats,
  CODE,
  curveAt,
  curveOf,
  curveValues,
  declaredValues,
  lapNoiseValues,
  merged,
  normal,
  OFFSET,
  offsetValues,
  scaleValues,
  SOFT_ALLOCATION,
  tyreOf,
  tyreSet,
  type Code,
  type Seat,
} from '../tyre-pace/support.ts';

export { aiSeats, catalogueKeys, docParents, merged, normal, num, statistics, type Seat } from '../tyre-pace/support.ts';

/** The estimator of `estimators` with id `id`. */
export const pick = (estimators: readonly Estimator<unknown>[] | undefined, id: string): Estimator<unknown> => {
  const e = estimators?.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in TRACK_EVOLUTION_ESTIMATORS`);
  return e;
};

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

export const FUEL_EFFECT = 'track-evolution.fuelEffect';
export const EVOLUTION = 'track-evolution.evolution';
export const BASE = 'session-levels.base';
/** The estimator id (entry-keys §1, last column). */
export const ID = 'track-evolution.fuel-evolution';
/** `tyre-pace`'s estimator ids: the row's reads are `tyre-pace.*`. */
// R84: the lap noise is the field's × the driver role's factor (tyre-pace's two noise estimators)
export const TYRE_PACE_IDS = {
  freshOffset: 'tyre-pace.fresh-offset',
  lossCurve: 'tyre-pace.loss-curve',
  fieldLapNoise: 'tyre-pace.field-lap-noise',
  driverLapNoise: 'tyre-pace.driver-lap-noise',
  lossScale: 'tyre-pace.loss-scale',
} as const;
/** The live tags of the refined calculator (the estimator table's row). */
export const LIVE = ['laps'] as const;
/** The race-length settings (R68). */
export const RACE_LENGTHS = ['veryShort', 'short', 'medium', 'mediumLong', 'long', 'full'] as const;

export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

export const ref = (profile: ProfileId, key: EntryKey): `${string}|${string}` => `${profile}|${key}`;

// ---------------------------------------------------------------------------------------------------------------------
// The simulation's numbers (this file's own)

/** The scale on the game's stated loss every simulated lap carries (and the snapshot holds for C3 and C4). */
export const SCALE = 1.3;
/** One lap's noise sd in ms (and every AI driver's learned lap noise, R84: the field's × a factor 1). */
export const NOISE_MS = 150;
/** The fuel burnt on every lap (kg). */
export const BURN_KG = 1.5;
/** A practice's three fuel loads at a run's start (kg). */
export const PRACTICE_FUEL = [10, 35, 60] as const;
/** A qualifying run's fuel at its start (kg). */
export const QUALIFYING_FUEL = 8;
/** A race's fuel at the start (kg). */
export const RACE_FUEL = 60;

/** A track of a draw: its T, its planted fuel effect (ms per kg) and evolution (% of lap per lap of progress). */
export type PlantedTrack = { track: ProfileId; tMs: number; gamma: number; evolution: number };
export const PLANTED: readonly PlantedTrack[] = [
  { track: 'track:1', tMs: 85_000, gamma: 24, evolution: -0.00012 },
  { track: 'track:2', tMs: 95_000, gamma: 36, evolution: -0.00004 },
];
/** The live race's track (refinement and budget tests) and its T. */
export const LIVE_TRACK: ProfileId = 'track:3';
export const LIVE_T_MS = 90_000;

// ---------------------------------------------------------------------------------------------------------------------
// Sessions

const ACTUAL: Readonly<Record<number, ActualCompound>> = { 16: ActualCompound.C5, 17: ActualCompound.C4, 18: ActualCompound.C3, 19: ActualCompound.C2 };
const VISUAL: Readonly<Record<number, VisualCompound>> = { 18: VisualCompound.hard, 17: VisualCompound.medium, 16: VisualCompound.soft };

const corners = (x: number, at: number): Corners<Known<number>> => ({ fl: known(x, at), fr: known(x, at), rl: known(x, at), rr: known(x, at) });
const hiddenCorners = (): Corners<Known<number>> => ({ fl: unknown('realism'), fr: unknown('realism'), rl: unknown('realism'), rr: unknown('realism') });

/** One planned lap of a car: its kind, set age, compound and fuel at its start; `gapMs` the garage time before it. */
type Planned = { kind: 'out' | 'push' | 'in'; setAge: number; code: Code; fuelKg: number; gapMs: number; firstOfSet: boolean };

/** A race: every car from lap 1 at 0, one stop at the end of lap `8 + c % 6` onto the other compound (even cars C4 → C3). */
const racePlan = (car: number, laps: number): Planned[] => {
  const pitLap = 8 + (car % 6);
  const first: Code = car % 2 === 0 ? CODE.C4 : CODE.C3;
  const second: Code = car % 2 === 0 ? CODE.C3 : CODE.C4;
  return Array.from({ length: laps }, (_, i) => {
    const l = i + 1;
    const code = l <= pitLap ? first : second;
    return {
      kind: l === pitLap ? 'in' : l === pitLap + 1 ? 'out' : 'push',
      setAge: l <= pitLap ? l - 1 : l - pitLap - 1,
      code,
      fuelKg: RACE_FUEL - BURN_KG * (l - 1),
      gapMs: 0,
      firstOfSet: l === 1 || l === pitLap + 1,
    };
  });
};

/**
 * A practice (or qualifying): three runs (two in qualifying) of an out-lap, `push` push laps and an in-lap on a new set
 * each (C3 and C4 alternating by car and run), the fuel at a run's start `PRACTICE_FUEL[(car + run) % 3]` (qualifying
 * `QUALIFYING_FUEL`), a garage time of 5 min + 37 s · car between runs and 60 s · car before the first.
 */
const runPlan = (car: number, kind: SessionKind, push: number): Planned[] => {
  const runs = kind === 'qualifying' ? 2 : 3;
  const out: Planned[] = [];
  for (let r = 0; r < runs; r++) {
    const code: Code = (car + r) % 2 === 0 ? CODE.C3 : CODE.C4;
    const fuel = kind === 'qualifying' ? QUALIFYING_FUEL : (PRACTICE_FUEL[(car + r) % 3] as number);
    const n = push + 2;
    for (let i = 0; i < n; i++) {
      out.push({
        kind: i === 0 ? 'out' : i === n - 1 ? 'in' : 'push',
        setAge: i,
        code,
        fuelKg: fuel - BURN_KG * i,
        gapMs: i === 0 ? (r === 0 ? 60_000 * car : 300_000 + 37_000 * car) : 0,
        firstOfSet: i === 0,
      });
    }
  }
  return out;
};

/** The simulation's options for one session. */
export type SessionOptions = {
  ref: string;
  /** The round (default the session's own). */
  weekend?: string;
  kind?: SessionKind;
  track: ProfileId;
  tMs: number;
  rng: Rng;
  /** This session's planted evolution (% of lap per lap of progress) and fuel effect (ms per kg). */
  evolution: number;
  gamma: number;
  cars?: number;
  seats?: readonly Seat[];
  /** A race's laps (default 24); a practice's push laps per run (default 5; qualifying 2). */
  laps?: number;
  noiseMs?: number;
  /** Each car's constant offset (ms; default `100 · (c − 4.5)`): what the within-car contrast cancels. */
  carOffsetMs?: (car: number) => number;
  /** The tyre part of the lap: the scale on the stated loss (default `SCALE`), each compound's curve (default `curveOf`), whether the fresh offsets apply (default yes). */
  scale?: number;
  curve?: (code: Code) => readonly number[];
  freshOffsets?: boolean;
  /** The warm-up on a set's first two laps (ms; default 800, 300). */
  warmupMs?: readonly [number, number];
  /** Added to a lap's recorded time (a test's disturbance), by car and the car's lap number; the race clock runs without it. */
  extra?: (car: number, lapNumber: number) => number;
  scShare?: (car: number, lapNumber: number) => number;
  invalid?: (car: number, lapNumber: number) => boolean;
  /** Cars whose wear, or fuel, realism hides on every lap (C8). */
  hideWear?: (car: number) => boolean;
  hideFuel?: (car: number) => boolean;
  rain?: boolean;
  raceLength?: RaceLength | 'unknown';
  equalCars?: boolean;
  startedAt?: string;
};

/** Frames per ms of race clock: a lap's frame is its completion time / 10 (C26). */
const frameOf = (atMs: number): number => Math.round(atMs / 10);

/**
 * One session on `o.track`: each car's planned laps run in race-clock order; each lap starts when its car's previous
 * lap ended (plus the garage time before a run), its progress = the laps completed at or before its start ÷ the cars
 * (L1's `progressLapsAt`, R48), its time the simulation's lap (see the file's head). Each slot's car-driver span covers
 * the whole session (AI or human by its seat); the weather dry (or rain) from frame 0; the association names the track,
 * the cars, the AI drivers and persons, C3, C4, C5.
 */
export const evoSession = (o: SessionOptions): DeepReadonly<SessionSlice> => {
  const kind = o.kind ?? 'race';
  const seats = o.seats ?? aiSeats(o.cars ?? 10);
  const n = seats.length;
  const plans = seats.map((_, car) => (kind === 'race' ? racePlan(car, o.laps ?? 24) : runPlan(car, kind, o.laps ?? (kind === 'qualifying' ? 2 : 5))));
  const next = plans.map(() => 0); // each car's next planned lap
  const free = plans.map(() => 0); // the race-clock time each car's last lap ended
  const completions: number[] = [];
  const records: LapRecord[] = [];
  const stints: StintRecord[] = [];
  const warm = o.warmupMs ?? [800, 300];
  const curve = o.curve ?? curveOf;
  const scale = o.scale ?? SCALE;
  // every lap's noise drawn up front, car by car, so a change of the race-clock order draws the same noise for each lap
  const noise = plans.map((ps) => ps.map(() => normal(o.rng)));
  for (;;) {
    let car = -1;
    let start = Infinity;
    for (let c = 0; c < n; c++) {
      const p = plans[c]?.[next[c] as number];
      if (p === undefined) continue;
      const s = (free[c] as number) + p.gapMs;
      if (s < start) [car, start] = [c, s];
    }
    if (car === -1) break;
    const p = plans[car]![next[car] as number]!;
    const lapNumber = (next[car] as number) + 1;
    next[car] = lapNumber;
    const progress = completions.filter((t) => t <= start).length / n;
    const rate = 1.2 + 0.08 * car;
    const wearStart = rate * p.setAge;
    const wearEnd = rate * (p.setAge + 1);
    const ms =
      o.tMs * (1 + o.evolution * progress + (o.freshOffsets === false ? 0 : (OFFSET[p.code] as number))) +
      scale * curveAt(curve(p.code), (wearStart + wearEnd) / 2) +
      (p.setAge === 0 ? warm[0] : p.setAge === 1 ? warm[1] : 0) +
      (p.kind === 'push' ? 0 : 4000) +
      o.gamma * p.fuelKg +
      (o.carOffsetMs?.(car) ?? 100 * (car - 4.5)) +
      (o.noiseMs ?? NOISE_MS) * (noise[car]?.[lapNumber - 1] as number);
    // `extra` is on the recorded lap time only: the race clock runs undisturbed, so no other lap's progress moves
    const end = start + Math.round(ms);
    const lapTimeMs = Math.round(ms + (o.extra?.(car, lapNumber) ?? 0));
    free[car] = end;
    completions.push(end);
    if (p.firstOfSet) stints.push({ carId: carId(car), firstLap: lapNumber, lastLap: lapNumber, actualCompound: ACTUAL[p.code]!, visualCompound: VISUAL[p.code]!, tyreAgeAtFitting: 0, frame: frameOf(start) as StintRecord['frame'] });
    else {
      const own = stints.filter((s) => s.carId === car).at(-1);
      if (own !== undefined) own.lastLap = lapNumber;
    }
    records.push({
      ...lap({ carId: carId(car), lapNumber, lapTimeMs, completedAt: end, frame: frameOf(end) as LapRecord['frame'] }),
      actualCompound: ACTUAL[p.code]!,
      visualCompound: VISUAL[p.code]!,
      tyreAgeAtStart: p.setAge,
      wearAtStartPct: o.hideWear?.(car) === true ? hiddenCorners() : corners(wearStart, end),
      wearAtEndPct: o.hideWear?.(car) === true ? hiddenCorners() : corners(wearEnd, end),
      tyreSets: known([tyreSet(p.code, SOFT_ALLOCATION, { wearPct: Math.round(wearEnd), deltaMs: 0, fitted: true })], end),
      fuelAtStartKg: o.hideFuel?.(car) === true ? unknown('realism') : known(p.fuelKg, end),
      fuelAtEndKg: o.hideFuel?.(car) === true ? unknown('realism') : known(p.fuelKg - BURN_KG, end),
      inLap: p.kind === 'in',
      outLap: p.kind === 'out',
      scShare: o.scShare?.(car, lapNumber) ?? 0,
      valid: { lap: !(o.invalid?.(car, lapNumber) ?? false), sectors: [true, true, true] },
    });
  }
  records.sort((a, b) => a.completedAt - b.completedAt);
  const lastAt = Math.max(0, ...records.map((l) => l.completedAt));
  const endFrame = frameOf(lastAt) + 1;
  const drivers: Span[] = seats.map(
    (seat, slot) =>
      ({ machine: carDriverSpans.machine, id: 0, carId: carId(slot), kind: seat.ai !== undefined ? 'ai' : 'human', start: 0, end: lastAt + 1, confirmed: true, detail: undefined, startFrame: 0, endFrame }) as Span,
  );
  const tyre: Record<number, ProfileId> = {};
  for (const code of [...SOFT_ALLOCATION, CODE.inter, CODE.wet]) tyre[code] = tyreOf(code);
  const association: Association = { track: o.track, car: seats.map((s) => s.car), tyre, aiDriver: seats.map((s) => s.ai ?? null), humanDriver: seats.map((s) => s.human ?? null) };
  const weather: WeatherRecord[] = [{ frame: 0 as WeatherRecord['frame'], at: 0, weather: known(o.rain === true ? 'lightRain' : 'clear', 0), trackTempC: known(30, 0), airTempC: known(22, 0) }];
  const weekend = o.weekend ?? `w-${o.ref}`;
  return sliceOf({
    ref: { sessionUid: o.ref as never, weekendId: weekend },
    round: weekend,
    feedCar: carId(0),
    kind,
    startedAt: o.startedAt ?? '2026-11-20T10:00:00Z',
    projection: history({ laps: records, stints, weather, spans: { [carDriverSpans.machine]: drivers } }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(o.equalCars ?? false, 0), totalLaps: known(kind === 'race' ? (o.laps ?? 24) : 0, 0), raceLength: o.raceLength ?? 'full' },
    track: unknown('notApplicable'),
    association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
};

/** A session's lap records with `f` applied to each (a test's own edit). */
export const withLaps = (s: DeepReadonly<SessionSlice>, f: (l: DeepReadonly<LapRecord>) => DeepReadonly<LapRecord>): DeepReadonly<SessionSlice> =>
  ({ ...s, projection: { ...s.projection, laps: s.projection.laps.map(f) } }) as DeepReadonly<SessionSlice>;

/** Two practices and a race of one round on `t` at its planted values (practices at three fuel loads per car). */
export const roundOf = (t: PlantedTrack, rng: Rng, i: number, o: Partial<SessionOptions> = {}): DeepReadonly<SessionSlice>[] => {
  const weekend = `w-${t.track}-${i}`;
  const base = { track: t.track, tMs: t.tMs, rng, evolution: t.evolution, gamma: t.gamma, weekend, ...o };
  return [
    evoSession({ ...base, ref: `${t.track}-${i}-p1`, kind: 'practice', startedAt: '2026-11-20T10:00:00Z' }),
    evoSession({ ...base, ref: `${t.track}-${i}-p2`, kind: 'practice', startedAt: '2026-11-20T14:00:00Z' }),
    evoSession({ ...base, ref: `${t.track}-${i}-r`, kind: 'race', startedAt: '2026-11-21T14:00:00Z' }),
  ];
};

/**
 * A fuel-evolution draw: one round per planted track (two practices and a race each), every session at its track's
 * planted γ and evolution (no session deviation: each session's evolution θ_s is the planted one, which `observe`
 * recovery checks). Plants each track's `track-evolution.fuelEffect` and `.evolution`.
 */
export const simulate = (rng: Rng): Simulated => {
  const sessions = PLANTED.flatMap((t, i) => roundOf(t, rng, i));
  const truth: Simulated['truth'] = Object.fromEntries(PLANTED.map((t) => [t.track, { [FUEL_EFFECT]: t.gamma, [EVOLUTION]: t.evolution }]));
  const evolutionOf = new Map(PLANTED.map((t) => [t.track, t.evolution]));
  const sessionTruth = sessions.map((s) => ({ [ref(s.association.track, EVOLUTION)]: evolutionOf.get(s.association.track) as number }));
  return { truth, sessions, sessionTruth };
};

/** One session for the algebra: a practice or a race on a planted track. */
export const genSession = (rng: Rng, i: number): DeepReadonly<SessionSlice> => {
  const t = PLANTED[i % PLANTED.length]!;
  return evoSession({ ref: `gen-${i}`, kind: i % 2 === 0 ? 'practice' : 'race', track: t.track, tMs: t.tMs, rng, evolution: t.evolution, gamma: t.gamma, cars: 6, laps: i % 2 === 0 ? 3 : 12 });
};

/** A session concerning track `profile` that holds no lap: a race whose association names it. A population: `null`. */
export const noDataSlice = (profile: ProfileId): DeepReadonly<SessionSlice> | null => {
  if (profile === 'track:population') return null;
  const s = evoSession({ ref: `nodata-${profile}`, track: profile, tMs: 90_000, rng: createRng(0), evolution: 0, gamma: 0, cars: 2 });
  return withLapsList(s, []);
};

const withLapsList = (s: DeepReadonly<SessionSlice>, laps: readonly DeepReadonly<LapRecord>[]): DeepReadonly<SessionSlice> =>
  ({ ...s, projection: { ...s.projection, laps, stints: [] } }) as DeepReadonly<SessionSlice>;

// ---------------------------------------------------------------------------------------------------------------------
// The values a run snapshot holds

/** Every track the tests name. */
export const TRACK_IDS: readonly ProfileId[] = [...PLANTED.map((t) => t.track), LIVE_TRACK];
const T_OF: Readonly<Record<ProfileId, number>> = { ...Object.fromEntries(PLANTED.map((t) => [t.track, t.tMs])), [LIVE_TRACK]: LIVE_T_MS };

/** The AI drivers of ten `aiSeats`. */
export const AI_DRIVERS: readonly ProfileId[] = Array.from({ length: 10 }, (_, c) => `driver:ai:${c + 1}`);

/** `track-evolution`'s declared values on the track population and every track the tests name. */
export const unitValues = (): ProfileValues => declaredValues('track-evolution', 'track', TRACK_IDS);

/** Each track's T as `session-levels.base` (pooled), at the simulation's T. */
export const baseValues = (): ProfileValues => Object.fromEntries(TRACK_IDS.map((t) => [t, { [BASE]: pv(T_OF[t] as number, 50) }]));

/**
 * What the estimate reads, at the simulation's truth: `tyre-pace`'s learned values (the planted fresh offsets, each
 * compound's curve, the scale on C3 and C4, every AI driver's lap noise), each track's T, and `track-evolution`'s
 * declared values (the priors).
 */
export const valuesFor = (o: { scale?: number; curve?: (code: Code) => readonly number[]; noiseMs?: number; drivers?: readonly ProfileId[] } = {}): ProfileValues =>
  merged(
    unitValues(),
    declaredValues('tyre-pace', 'tyre', [CODE.C3, CODE.C4, CODE.C5].map(tyreOf)),
    declaredValues('tyre-pace', 'driver', o.drivers ?? AI_DRIVERS),
    offsetValues(),
    curveValues(o.curve ?? curveOf),
    scaleValues(o.scale ?? SCALE),
    lapNoiseValues(o.noiseMs ?? NOISE_MS, undefined, o.drivers ?? AI_DRIVERS),
    baseValues(),
  );

/** `track`'s `key` (pooled and each race-length setting's copy, R68), each held key's value from `make`. */
export const perSetting = (track: ProfileId, key: EntryKey, make: (held: EntryKey) => ProfileValue): ProfileValues => {
  const out: Record<EntryKey, ProfileValue> = {};
  for (const held of [key, ...RACE_LENGTHS.map((rl) => `${key}#${rl}`)]) out[held] = make(held);
  return { [track]: out };
};

/** Zero offsets and a zero curve: what a session simulated without any tyre part is predicted with. */
export const noTyreValues = (): ProfileValues =>
  merged(
    Object.fromEntries([CODE.C3, CODE.C4, CODE.C5].map((k) => [tyreOf(k), { 'tyre-pace.freshOffset': pv(0, 0) }])),
    curveValues(() => [0, 0, 0, 0, 0, 0, 0], 0),
  );

/** The ALL_ENTRIES keys of `key` (pooled and its per-setting copies) that carry no generated spread. */
export const settingKeys = (key: EntryKey): EntryKey[] => ALL_ENTRIES.filter((e) => e.key === key || (e.key.startsWith(`${key}#`) && !e.key.includes('.tau'))).map((e) => e.key);

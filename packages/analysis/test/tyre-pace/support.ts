// Shared by `tyre-pace`'s estimator, refinement and budget tests (race model Plan 2 E3; math §3.2 "Wear within a
// stint", §7.1, §7.5; R16, R23, R31, R36, R57, R61, R68, R80; C3, C8, C26, C31, C62a): sessions whose lap records carry
// the game's tyre sets (`tyreSets`, the game's `lapDeltaTime` per set against the fitted one), the simulated draws
// `checkEstimator` recovers, and the declared values a run snapshot holds.
//
// The three estimators of the row:
// - `fresh-offset` (`tyre-pace.freshOffset`, kind 3): the game's `lapDeltaTime` between new sets, against C3, as a
//   fraction of the lap (pctLap). The simulated laps all run at the track's T exactly, and the values hold that T as the
//   track's `session-levels.base`, so the planted offsets come back whatever T the estimator divides by (open question
//   of the test phase);
// - `loss-curve` (`tyre-pace.lossCurve.<knot>`, kind 3, R80): the game's stated loss of the fitted set (0 − the delta of
//   a new set of its actual compound) against the fitted set's wear %, a piecewise-linear table at the knots 3 … 30 %
//   (0 at 0 %, the last slope above 30 %: user Q7 A);
// - `loss-scale` (`tyre-pace.lossScale`, kind 3, per race-length setting, R80): measured over stated tyre loss, from
//   cars on different set ages in the same laps of a race (dry, clean, AI-driven, outside warm-up windows), the stated
//   loss read from the learned curve at the lap's wear.
//
// The planted values are this file's own (research 27's numbers appear nowhere as a test's correct output).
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
  type TyreSet,
  type WeatherRecord,
} from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type EstimatorCtx, type ProfileValues, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import fc from 'fast-check';
import { history, lap } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { ALL_ENTRIES, sliceOf } from '../../src/index.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

export const FRESH_OFFSET = 'tyre-pace.freshOffset';
export const LOSS_SCALE = 'tyre-pace.lossScale';
/** The curve's knots in wear % (R80); the curve is 0 at 0 %. */
export const KNOTS = [3, 6, 9, 12, 15, 20, 30] as const;
export const CURVE_KEYS: readonly EntryKey[] = KNOTS.map((k) => `tyre-pace.lossCurve.${k}`);
export const FUEL_EFFECT = 'track-evolution.fuelEffect';
export const BASE = 'session-levels.base';

/** The estimator ids (entry-keys §1, last column). */
export const IDS = { freshOffset: 'tyre-pace.fresh-offset', lossCurve: 'tyre-pace.loss-curve', lossScale: 'tyre-pace.loss-scale' } as const;

/** The live tags of every `tyre-pace` refined calculator (the estimator table's row). */
export const LIVE = ['laps'] as const;

export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

export const ref = (profile: ProfileId, key: EntryKey): `${string}|${string}` => `${profile}|${key}`;

/** A value's number (its `known` value). */
export const num = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('num: no known value');
  return v.value.value;
};

/** The estimator of `estimators` with id `id`. */
export const pick = (estimators: readonly Estimator<unknown>[] | undefined, id: string): Estimator<unknown> => {
  const e = estimators?.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in TYRE_PACE_ESTIMATORS`);
  return e;
};

/** Every key of the catalogue of estimator `id` (P0's catalogue, the generated spreads and per-setting keys included). */
export const catalogueKeys = (id: string): EntryKey[] => ALL_ENTRIES.filter((e) => e.estimator === id).map((e) => e.key);

// ---------------------------------------------------------------------------------------------------------------------
// Compounds

/** The game's actual compound ids (F1 25 UDP spec): C5 16, C4 17, C3 18, C2 19; inter 7, wet 8. */
export const CODE = { C5: 16, C4: 17, C3: 18, C2: 19, inter: 7, wet: 8 } as const;
export type Code = (typeof CODE)[keyof typeof CODE];
const ACTUAL: Readonly<Record<Code, ActualCompound>> = { 16: ActualCompound.C5, 17: ActualCompound.C4, 18: ActualCompound.C3, 19: ActualCompound.C2, 7: ActualCompound.inter, 8: ActualCompound.wet };

/** A compound's tyre profile (`tyre:<game id>`). */
export const tyreOf = (code: number): ProfileId => `tyre:${code}`;
export const C3: ProfileId = tyreOf(CODE.C3);
export const INTER: ProfileId = tyreOf(CODE.inter);
export const WET: ProfileId = tyreOf(CODE.wet);
export const SLICKS: readonly Code[] = [CODE.C2, CODE.C3, CODE.C4, CODE.C5];

/** A weekend's three slicks, hardest first (their visual compounds hard, medium, soft). */
export type Allocation = readonly [Code, Code, Code];
export const HARD_ALLOCATION: Allocation = [CODE.C2, CODE.C3, CODE.C4];
export const SOFT_ALLOCATION: Allocation = [CODE.C3, CODE.C4, CODE.C5];

const visualOf = (code: Code, allocation: Allocation): VisualCompound => {
  if (code === CODE.inter) return VisualCompound.inter;
  if (code === CODE.wet) return VisualCompound.wet;
  const i = allocation.indexOf(code);
  return i === 0 ? VisualCompound.hard : i === 1 ? VisualCompound.medium : VisualCompound.soft;
};

/** One of a car's tyre sets as the game gives it in a lap record (`lapDeltaMs`: against the fitted set, whole ms). */
export const tyreSet = (code: Code, allocation: Allocation, o: { wearPct?: number; deltaMs: number; fitted?: boolean }): TyreSet => ({
  actualCompound: ACTUAL[code],
  visualCompound: visualOf(code, allocation),
  wearPct: o.wearPct ?? 0,
  available: true,
  fitted: o.fitted ?? false,
  recommendedSession: 0,
  lifeSpanLaps: 30,
  usableLifeLaps: 25,
  lapDeltaMs: Math.round(o.deltaMs),
});

/** The piecewise-linear curve through `(0, 0)` and the knots (ms), the last slope above 30 % (user Q7 A): the simulation's truth. */
export const curveAt = (knotsMs: readonly number[], wearPct: number): number => {
  const xs = [0, ...KNOTS];
  const ys = [0, ...knotsMs];
  let i = 1;
  while (i < xs.length - 1 && wearPct > (xs[i] as number)) i++;
  const x0 = xs[i - 1] as number;
  const x1 = xs[i] as number;
  const y0 = ys[i - 1] as number;
  const y1 = ys[i] as number;
  return y0 + ((y1 - y0) * (wearPct - x0)) / (x1 - x0);
};

/** An S-shaped stated loss (ms at the knots 3 … 30 %): about 30–37 ms/% below 6 %, 90–110 between 6 and 12 %, then 65–70. */
export const S_CURVE: readonly number[] = [90, 200, 480, 800, 1010, 1340, 2000];
/** Each slick's planted curve: the S-curve scaled per compound. */
export const CURVE_SCALE: Readonly<Record<number, number>> = { [CODE.C2]: 0.7, [CODE.C3]: 1, [CODE.C4]: 1.2, [CODE.C5]: 1.45 };
export const curveOf = (code: number): number[] => S_CURVE.map((y) => y * (CURVE_SCALE[code] ?? 1));

/** Each slick's planted fresh-set offset against C3 (pctLap); C3 = 0 is the zero point `tyre-c3-0`. */
export const OFFSET: Readonly<Record<number, number>> = { [CODE.C2]: 0.0075, [CODE.C3]: 0, [CODE.C4]: -0.0055, [CODE.C5]: -0.0105, [CODE.inter]: 0.037, [CODE.wet]: 0.085 };

// ---------------------------------------------------------------------------------------------------------------------
// Sessions

/** Frames per lap: every car's lap n completes on frame n · FRAMES_PER_LAP (C26). */
export const FRAMES_PER_LAP = 1000;

/** One car slot: the profile its AI or its human role names over the whole session, its car (team). */
export type Seat = { ai?: ProfileId; human?: ProfileId; car: ProfileId };

const corners = (x: number, at: number): Corners<Known<number>> => ({ fl: known(x, at), fr: known(x, at), rl: known(x, at), rr: known(x, at) });

/**
 * One lap of car `car` on lap `lapNumber`: its time, its fitted compound and set age at the lap start, its wear (mean of
 * the four corners) at the lap's start and end, its tyre sets at the lap end (`unknown('realism')`: hidden), its fuel,
 * in-lap and out-lap, SC share.
 */
export type LapSpec = {
  car: number;
  lapNumber: number;
  lapTimeMs: number;
  code: Code;
  allocation: Allocation;
  setAge: number;
  wearStartPct: number;
  wearEndPct: number;
  sets: Known<TyreSet[]>;
  fuelKg?: number;
  inLap?: boolean;
  outLap?: boolean;
  scShare?: number;
  valid?: boolean;
};

/** A lap record of `s`; its race clock runs `T` per lap (`completedAt` = lap · T), its frame lap · FRAMES_PER_LAP. */
export const lapOf = (s: LapSpec, tMs: number): LapRecord => {
  const at = s.lapNumber * tMs;
  return {
    ...lap({ carId: carId(s.car), lapNumber: s.lapNumber, lapTimeMs: Math.round(s.lapTimeMs), completedAt: at, frame: (s.lapNumber * FRAMES_PER_LAP) as LapRecord['frame'] }),
    actualCompound: ACTUAL[s.code],
    visualCompound: visualOf(s.code, s.allocation),
    tyreAgeAtStart: s.setAge,
    wearAtStartPct: corners(s.wearStartPct, at),
    wearAtEndPct: corners(s.wearEndPct, at),
    tyreSets: s.sets,
    fuelAtStartKg: known(s.fuelKg ?? 50, at),
    fuelAtEndKg: known((s.fuelKg ?? 50) - 1.5, at),
    inLap: s.inLap ?? false,
    outLap: s.outLap ?? false,
    scShare: s.scShare ?? 0,
    valid: { lap: s.valid ?? true, sectors: [true, true, true] },
  };
};

/** A stint record (C26: described on its first lap's frame). */
export const stintOf = (car: number, firstLap: number, lastLap: number, code: Code, allocation: Allocation): StintRecord => ({
  carId: carId(car),
  firstLap,
  lastLap,
  actualCompound: ACTUAL[code],
  visualCompound: visualOf(code, allocation),
  tyreAgeAtFitting: 0,
  frame: ((firstLap - 1) * FRAMES_PER_LAP) as StintRecord['frame'],
});

/** The weather list: dry throughout, or rain from frame 0 (`rain`). */
const weatherOf = (rain: boolean): WeatherRecord[] => [{ frame: 0 as WeatherRecord['frame'], at: 0, weather: known(rain ? 'lightRain' : 'clear', 0), trackTempC: known(30, 0), airTempC: known(22, 0) }];

/**
 * A session `ref` (its round `weekend`, default its own) of `kind` on `track` with `seats`, its laps and stints, the
 * weather (dry unless `rain`), the race-length setting (default `full`), equal cars off. Each slot's car-driver span
 * covers the whole session (AI or human by its seat). `allocation`'s three slicks and the inter and wet are the
 * association's tyre roles.
 */
export const session = (o: {
  ref: string;
  weekend?: string;
  kind?: SessionKind;
  track: ProfileId;
  tMs: number;
  allocation: Allocation;
  seats: readonly Seat[];
  laps: readonly LapSpec[];
  stints?: readonly StintRecord[];
  rain?: boolean;
  raceLength?: RaceLength | 'unknown';
  equalCars?: boolean;
  startedAt?: string;
}): DeepReadonly<SessionSlice> => {
  const nLaps = Math.max(1, ...o.laps.map((l) => l.lapNumber));
  const end = (nLaps + 1) * FRAMES_PER_LAP;
  const drivers: Span[] = o.seats.map(
    (seat, slot) =>
      ({ machine: carDriverSpans.machine, id: 0, carId: carId(slot), kind: seat.ai !== undefined ? 'ai' : 'human', start: 0, end: (nLaps + 1) * o.tMs, confirmed: true, detail: undefined, startFrame: 0, endFrame: end }) as Span,
  );
  const tyre: Record<number, ProfileId> = {};
  for (const code of [...o.allocation, CODE.inter, CODE.wet]) tyre[code] = tyreOf(code);
  const association: Association = { track: o.track, car: o.seats.map((s) => s.car), tyre, aiDriver: o.seats.map((s) => s.ai ?? null), humanDriver: o.seats.map((s) => s.human ?? null) };
  return sliceOf({
    ref: { sessionUid: o.ref as never, weekendId: o.weekend ?? `w-${o.ref}` },
    feedCar: carId(0),
    kind: o.kind ?? 'race',
    startedAt: o.startedAt ?? '2026-11-20T10:00:00Z',
    projection: history({
      laps: o.laps.map((l) => lapOf(l, o.tMs)),
      stints: [...(o.stints ?? [])],
      weather: weatherOf(o.rain ?? false),
      spans: { [carDriverSpans.machine]: drivers },
    }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(o.equalCars ?? false, 0), totalLaps: known(nLaps, 0), raceLength: o.raceLength ?? 'full' },
    track: unknown('notApplicable'),
    association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
};

/** `n` AI seats, two per team (`car:<slot / 2>`), AI drivers `driver:ai:<slot + 1>`. */
export const aiSeats = (n: number): Seat[] => Array.from({ length: n }, (_, slot) => ({ ai: `driver:ai:${slot + 1}`, car: `car:${Math.floor(slot / 2)}` }));

/** A standard normal draw (Box–Muller). */
export const normal = (rng: Rng): number => {
  const u = Math.max(rng.next(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng.next());
};

// ---------------------------------------------------------------------------------------------------------------------
// fresh-offset: the game's lapDeltaTime between new sets

/**
 * A car's sets at a lap end: the fitted set (`code` at `wearPct`, delta 0) and one new set of each of the allocation's
 * slicks, the inter and the wet, each stating `T · (offset_k − offset_fitted) − stated(fitted)` against the fitted set,
 * `offsets` the session's (each compound's offset against C3, pctLap).
 */
export const setsAt = (o: { code: Code; allocation: Allocation; wearPct: number; tMs: number; offsets: Readonly<Record<number, number>>; curve?: (code: Code, wearPct: number) => number }): TyreSet[] => {
  const stated = o.curve?.(o.code, o.wearPct) ?? 30 * o.wearPct;
  const fitted = tyreSet(o.code, o.allocation, { wearPct: Math.round(o.wearPct), deltaMs: 0, fitted: true });
  const fresh = [...o.allocation, CODE.inter, CODE.wet].map((k) => tyreSet(k, o.allocation, { deltaMs: o.tMs * ((o.offsets[k] ?? 0) - (o.offsets[o.code] ?? 0)) - stated }));
  return [fitted, ...fresh];
};

/**
 * One practice of `cars` AI cars × `laps` laps on `track` (lap time T exactly): the fitted set the allocation's middle
 * compound wearing 2 % per lap; every lap end states the new sets' deltas at the session's `offsets`. `hidden`: every
 * lap's sets hidden by realism (C8).
 */
export const freshSession = (o: { ref: string; weekend?: string; track: ProfileId; tMs: number; allocation: Allocation; offsets: Readonly<Record<number, number>>; cars?: number; laps?: number; kind?: SessionKind; hidden?: boolean; rain?: boolean }): DeepReadonly<SessionSlice> => {
  const cars = o.cars ?? 3;
  const n = o.laps ?? 5;
  const code = o.allocation[1];
  const laps: LapSpec[] = [];
  for (let car = 0; car < cars; car++) {
    for (let l = 1; l <= n; l++) {
      const wearEnd = 2 * l;
      laps.push({
        car,
        lapNumber: l,
        lapTimeMs: o.tMs,
        code,
        allocation: o.allocation,
        setAge: l - 1,
        wearStartPct: wearEnd - 2,
        wearEndPct: wearEnd,
        sets: o.hidden === true ? unknown('realism') : known(setsAt({ code, allocation: o.allocation, wearPct: wearEnd, tMs: o.tMs, offsets: o.offsets }), l * o.tMs),
      });
    }
  }
  return session({ ref: o.ref, ...(o.weekend !== undefined && { weekend: o.weekend }), kind: o.kind ?? 'practice', track: o.track, tMs: o.tMs, allocation: o.allocation, seats: aiSeats(cars), laps, stints: Array.from({ length: cars }, (_, c) => stintOf(c, 1, n, code, o.allocation)), ...(o.rain !== undefined && { rain: o.rain }) });
};

/** The tracks of a draw and their T. */
export const TRACKS: readonly { track: ProfileId; tMs: number }[] = Array.from({ length: 8 }, (_, i) => ({ track: `track:${i + 1}`, tMs: 85_000 + 2_000 * i }));

/** How much a compound's stated fresh-set offset differs between sessions (tracks), pctLap: the simulation's own. */
export const OFFSET_SCATTER = 0.0015;

/**
 * A fresh-offset draw: eight practices, each its own round and track, alternating the hard and the soft allocation; each
 * session states each slick's offset `OFFSET_k + OFFSET_SCATTER · z` (C3 exactly 0). Plants each slick's `OFFSET`.
 */
export const simulateFresh = (rng: Rng): Simulated => {
  const sessions = TRACKS.map(({ track, tMs }, i) => {
    const offsets: Record<number, number> = { ...OFFSET };
    for (const k of SLICKS) if (k !== CODE.C3) offsets[k] = (OFFSET[k] as number) + OFFSET_SCATTER * normal(rng);
    return freshSession({ ref: `fresh-${i}`, track, tMs, allocation: i % 2 === 0 ? HARD_ALLOCATION : SOFT_ALLOCATION, offsets });
  });
  const truth: Simulated['truth'] = {};
  for (const k of SLICKS) truth[tyreOf(k)] = { [FRESH_OFFSET]: OFFSET[k] as number };
  return { truth, sessions };
};

// ---------------------------------------------------------------------------------------------------------------------
// loss-curve: the game's stated loss against wear %

/**
 * One race of four AI cars × 14 laps on `track`, each car one stint of `codes[car]` from new, wearing 1, 1.5, 2 and
 * 2.5 % per lap (the sets' wear in whole %); the fitted set states `factor × curve(wear)` against a new set of its
 * compound (the new set's delta is minus that). `hidden`: every lap's sets hidden by realism.
 */
export const curveSession = (o: {
  ref: string;
  weekend?: string;
  track: ProfileId;
  tMs: number;
  allocation: Allocation;
  codes: readonly Code[];
  factor: number;
  kind?: SessionKind;
  hidden?: boolean;
  rain?: boolean;
  curves?: (code: Code) => readonly number[];
  /** New sets of the allocation's other compounds too, stating `othersMs` against the fitted set. */
  othersMs?: number;
}): DeepReadonly<SessionSlice> => {
  const rates = [1, 1.5, 2, 2.5];
  const laps: LapSpec[] = [];
  const n = 14;
  o.codes.forEach((code, car) => {
    const rate = rates[car % rates.length] as number;
    const knots = o.curves?.(code) ?? curveOf(code);
    for (let l = 1; l <= n; l++) {
      const wearEnd = Math.round(rate * l);
      const stated = o.factor * curveAt(knots, wearEnd);
      const others = o.othersMs === undefined ? [] : o.allocation.filter((k) => k !== code).map((k) => tyreSet(k, o.allocation, { deltaMs: o.othersMs as number }));
      const sets = [tyreSet(code, o.allocation, { wearPct: wearEnd, deltaMs: 0, fitted: true }), tyreSet(code, o.allocation, { deltaMs: -stated }), ...others];
      laps.push({ car, lapNumber: l, lapTimeMs: o.tMs + stated, code, allocation: o.allocation, setAge: l - 1, wearStartPct: rate * (l - 1), wearEndPct: rate * l, sets: o.hidden === true ? unknown('realism') : known(sets, l * o.tMs) });
    }
  });
  return session({
    ref: o.ref,
    ...(o.weekend !== undefined && { weekend: o.weekend }),
    kind: o.kind ?? 'race',
    track: o.track,
    tMs: o.tMs,
    allocation: o.allocation,
    seats: aiSeats(o.codes.length),
    laps,
    stints: o.codes.map((code, car) => stintOf(car, 1, n, code, o.allocation)),
    ...(o.rain !== undefined && { rain: o.rain }),
  });
};

/** How much the game's whole stated curve differs between sessions (tracks), as a log factor: the simulation's own. */
export const CURVE_SCATTER = 0.06;

/**
 * A loss-curve draw: eight races, each its own round and track, the hard allocation (C2, C3, C4: cars on C2, C3, C3,
 * C4) and the soft one (C3, C4, C5: on C3, C4, C4, C5) alternating; each session's curve the compound's planted one
 * times `exp(CURVE_SCATTER · z)`. Plants each slick's knots.
 */
export const simulateCurve = (rng: Rng): Simulated => {
  const sessions = TRACKS.map(({ track, tMs }, i) => {
    const hard = i % 2 === 0;
    return curveSession({
      ref: `curve-${i}`,
      track,
      tMs,
      allocation: hard ? HARD_ALLOCATION : SOFT_ALLOCATION,
      codes: hard ? [CODE.C2, CODE.C3, CODE.C3, CODE.C4] : [CODE.C3, CODE.C4, CODE.C4, CODE.C5],
      factor: Math.exp(CURVE_SCATTER * normal(rng)),
    });
  });
  const truth: Simulated['truth'] = {};
  for (const k of SLICKS) truth[tyreOf(k)] = Object.fromEntries(CURVE_KEYS.map((key, i) => [key, curveOf(k)[i] as number]));
  return { truth, sessions };
};

// ---------------------------------------------------------------------------------------------------------------------
// loss-scale: measured over stated loss, cars on different set ages in the same laps

export const SCALE_TRACK: ProfileId = 'track:3';
export const SCALE_T_MS = 90_000;
/** The planted scale of the game's stated loss (this file's own number). */
export const PLANTED_SCALE = 1.3;
/** One lap's noise sd in ms (the simulation's own). */
export const LAP_NOISE_MS = 120;
/** The race's laps and cars. */
const RACE_LAPS = 30;
const RACE_CARS = 10;

/**
 * One race of ten AI cars (or `seats`) × 30 laps on track 3 (T 90 s, the soft allocation): car c pits at the end of lap
 * 8 + c onto the other compound (even cars C4 → C3, odd C3 → C4), wearing 1.2 + 0.08 c % per lap. A lap's time:
 * `T + 100 (c − 4.5) − 40 l + offset_k T + scale_k × curve_k(wear at the lap's middle) + warm-up + noise`, the warm-up
 * 800 ms and 300 ms on a set's first two laps (`warmupMs`), +2 s on in-laps and out-laps; fuel the same for every car
 * on a lap. `scale(code)` the planted scale; `extra(car, lap)` adds to a lap's time (a test's disturbance); `scShare`,
 * `invalid` mark laps.
 */
export const scaleRace = (o: {
  ref: string;
  weekend?: string;
  rng: Rng;
  scale?: (code: Code) => number;
  curves?: (code: Code) => readonly number[];
  seats?: readonly Seat[];
  raceLength?: RaceLength | 'unknown';
  kind?: SessionKind;
  rain?: boolean;
  noiseMs?: number;
  warmupMs?: readonly [number, number];
  extra?: (car: number, lapNumber: number) => number;
  scShare?: (car: number, lapNumber: number) => number;
  invalid?: (car: number, lapNumber: number) => boolean;
  fuelKg?: (car: number, lapNumber: number) => number;
  fuelEffectMsPerKg?: number;
  equalCars?: boolean;
  startedAt?: string;
}): DeepReadonly<SessionSlice> => {
  const allocation = SOFT_ALLOCATION;
  const seats = o.seats ?? aiSeats(RACE_CARS);
  const laps: LapSpec[] = [];
  const stints: StintRecord[] = [];
  const warm = o.warmupMs ?? [800, 300];
  const noise = o.noiseMs ?? LAP_NOISE_MS;
  seats.forEach((_, car) => {
    const pitLap = 8 + car;
    const first: Code = car % 2 === 0 ? CODE.C4 : CODE.C3;
    const second: Code = car % 2 === 0 ? CODE.C3 : CODE.C4;
    const rate = 1.2 + 0.08 * car;
    stints.push(stintOf(car, 1, pitLap, first, allocation), stintOf(car, pitLap + 1, RACE_LAPS, second, allocation));
    for (let l = 1; l <= RACE_LAPS; l++) {
      const code = l <= pitLap ? first : second;
      const age = l <= pitLap ? l - 1 : l - pitLap - 1;
      const knots = o.curves?.(code) ?? curveOf(code);
      const scale = o.scale?.(code) ?? PLANTED_SCALE;
      const wearMid = rate * (age + 0.5);
      const fuel = o.fuelKg?.(car, l) ?? 100 - 1.5 * l;
      const ms =
        SCALE_T_MS +
        100 * (car - 4.5) -
        40 * l +
        (OFFSET[code] as number) * SCALE_T_MS +
        scale * curveAt(knots, wearMid) +
        (age === 0 ? warm[0] : age === 1 ? warm[1] : 0) +
        (l === pitLap || l === pitLap + 1 ? 2000 : 0) +
        (o.fuelEffectMsPerKg ?? 0) * fuel +
        noise * normal(o.rng) +
        (o.extra?.(car, l) ?? 0);
      laps.push({
        car,
        lapNumber: l,
        lapTimeMs: ms,
        code,
        allocation,
        setAge: age,
        wearStartPct: rate * age,
        wearEndPct: rate * (age + 1),
        sets: known([tyreSet(code, allocation, { wearPct: Math.round(rate * (age + 1)), deltaMs: 0, fitted: true })], l * SCALE_T_MS),
        fuelKg: fuel,
        inLap: l === pitLap,
        outLap: l === pitLap + 1,
        ...(o.scShare !== undefined && { scShare: o.scShare(car, l) }),
        ...(o.invalid !== undefined && { valid: !o.invalid(car, l) }),
      });
    }
  });
  return session({
    ref: o.ref,
    ...(o.weekend !== undefined && { weekend: o.weekend }),
    kind: o.kind ?? 'race',
    track: SCALE_TRACK,
    tMs: SCALE_T_MS,
    allocation,
    seats,
    laps,
    stints,
    ...(o.rain !== undefined && { rain: o.rain }),
    ...(o.raceLength !== undefined && { raceLength: o.raceLength }),
    ...(o.equalCars !== undefined && { equalCars: o.equalCars }),
    ...(o.startedAt !== undefined && { startedAt: o.startedAt }),
  });
};

/** A loss-scale draw: four races, each its own round, at the planted scale 1.3 on C3 and C4. */
export const simulateScale = (rng: Rng): Simulated => {
  const sessions = Array.from({ length: 4 }, (_, i) => scaleRace({ ref: `scale-${i}`, rng }));
  return { truth: { [tyreOf(CODE.C3)]: { [LOSS_SCALE]: PLANTED_SCALE }, [tyreOf(CODE.C4)]: { [LOSS_SCALE]: PLANTED_SCALE } }, sessions };
};

// ---------------------------------------------------------------------------------------------------------------------
// The statistics checkEstimator's algebra draws, and the no-data sessions

/** Arbitrary statistics as `measure` makes them: up to three of `make`'s sessions, each possibly discounted. */
export const statistics = <S>(e: Estimator<S>, make: (rng: Rng, i: number) => DeepReadonly<SessionSlice>): fc.Arbitrary<S> =>
  fc
    .array(fc.tuple(fc.integer({ min: 0, max: 2 ** 31 - 1 }), fc.constantFrom(1, 0.5, 0.25)), { maxLength: 3 })
    .map((xs) => xs.reduce((acc, [seed, f]) => e.combine(acc, e.discount(e.measure(make(createRng(seed), seed), CTX), f)), e.empty));

/** One session of each estimator's kind for the algebra: a fresh-offset practice, a curve race, a scale race. */
export const genSession: Readonly<Record<keyof typeof IDS, (rng: Rng, i: number) => DeepReadonly<SessionSlice>>> = {
  freshOffset: (rng, i) => simulateFresh(rng).sessions[i % TRACKS.length]!,
  lossCurve: (rng, i) => simulateCurve(rng).sessions[i % TRACKS.length]!,
  lossScale: (rng, i) => scaleRace({ ref: `gen-${i}`, rng }),
};

/**
 * A session concerning tyre profile `profile` that holds no data of it: a race on track 3 whose association names it
 * for a tyre role (game id = the profile's) and which has no lap run. A population: `null` (no session concerns it).
 */
export const noDataSlice = (profile: ProfileId): DeepReadonly<SessionSlice> | null => {
  if (profile === 'tyre:population') return null;
  const code = Number(profile.slice('tyre:'.length));
  const s = session({ ref: `nodata-${profile}`, track: SCALE_TRACK, tMs: SCALE_T_MS, allocation: SOFT_ALLOCATION, seats: aiSeats(1), laps: [] });
  return { ...s, association: { ...s.association, tyre: { ...s.association.tyre, [code]: profile } } };
};

// ---------------------------------------------------------------------------------------------------------------------
// The values a run snapshot holds

const declaredOf = (key: EntryKey): ProfileValue | undefined => {
  const d = ALL_ENTRIES.find((e) => e.key === key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) return undefined;
  return pv(d.declared.value.value, d.declared.spread);
};

/**
 * The declared defaults of every entry of `owner` as a run snapshot holds them: an each-scoped entry on its type's
 * population and on each of `profiles`, a population entry on its holder.
 */
export const declaredValues = (owner: string, profiles: readonly ProfileId[], population: ProfileId): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const e of ALL_ENTRIES) {
    if (e.owner !== owner) continue;
    const v = declaredOf(e.key);
    if (v === undefined) continue;
    const holders = e.scope === 'population' ? [e.holder ?? population] : [population, ...profiles];
    for (const h of holders) (out[h] ??= {})[e.key] = v;
  }
  return out;
};

/** Values merged, later sets winning per profile and key. */
export const merged = (...sets: readonly ProfileValues[]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const s of sets) for (const [p, byKey] of Object.entries(s)) out[p] = { ...out[p], ...byKey };
  return out;
};

/** Every tyre profile the simulations name: the four slicks, the inter, the wet. */
export const TYRES: readonly ProfileId[] = [...SLICKS.map(tyreOf), INTER, WET];

/** `tyre-pace`'s declared values on the tyre population and every simulated compound. */
export const tyreValues = (): ProfileValues => declaredValues('tyre-pace', TYRES, 'tyre:population');

/** Each track's T as the snapshot's `session-levels.base` (fresh-offset's sessions run at exactly that T). */
export const baseValues = (): ProfileValues => Object.fromEntries([...TRACKS, { track: SCALE_TRACK, tMs: SCALE_T_MS }].map(({ track, tMs }) => [track, { [BASE]: pv(tMs, 50) }]));

/** `curves(code)` as each compound's learned curve (a small spread), every per-setting copy of no curve key needed (the curve has none). */
export const curveValues = (curves: (code: Code) => readonly number[] = curveOf, spread = 5): ProfileValues =>
  Object.fromEntries(SLICKS.map((k) => [tyreOf(k), Object.fromEntries(CURVE_KEYS.map((key, i) => [key, pv(curves(k)[i] as number, spread)]))]));

/** The fuel effect of track 3 (pooled and each setting's copy) at `msPerKg`. */
export const fuelValues = (msPerKg = 30): ProfileValues => {
  const out: Record<EntryKey, ProfileValue> = {};
  for (const e of ALL_ENTRIES) if (e.key === FUEL_EFFECT || e.key.startsWith(`${FUEL_EFFECT}#`)) out[e.key] = pv(msPerKg, 5);
  return { [SCALE_TRACK]: out };
};

/** What each estimator's estimate reads: the declared tyre values, and its reads (T for fresh-offset; the curve and γ for the scale). */
export const valuesFor = (id: string): ProfileValues => {
  if (id === IDS.freshOffset) return merged(tyreValues(), baseValues());
  if (id === IDS.lossScale) return merged(tyreValues(), curveValues(), fuelValues());
  return tyreValues();
};

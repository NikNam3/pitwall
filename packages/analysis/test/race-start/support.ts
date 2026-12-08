// Shared by `race-start`'s estimator, refinement and declaration tests (race model run5 revision §2.1, R82, R88; math
// §2.1, §3.1, §3.2; C26, C31, C62a, C86): races of ten AI cars (and persons where a test names them) on one set from
// the grid, each car's grid slot in the race's `grid` facts (recorded at lights out, C26), every lap following the one
// lap formula's terms (`lapFormulaMs` with warm-up 0: on race laps 1–2 the start term replaces it) plus, on laps 1 and
// 2, the planted start: lap 1 `lap1Ms + gridSlopeMs · (slot − 1) + driverMs` (the driver role's own start, lap 1
// only), lap 2 `lap2Ms`. The world adds the start term itself, so it does not rest on the formula's start term.
//
// The race's own levels (R88): the field's level E is planted in the race's T (`tMs`), and a driver role's race-day
// level `u_d,s` (`dayPct`) in its push pace on every lap of the race; the values the tests hand `observe` hold the
// race's session values (in a run: the upstream levels' session values), those they hand `estimate` the session's
// through `read(…, session)` where a test says so. The planted numbers are this file's own; research numbers appear
// only as declared defaults read from the catalogue, never as a test's correct output.
import {
  ActualCompound,
  carDriverSpans,
  carId,
  carLocationSpans,
  known,
  unknown,
  VisualCompound,
  type Association,
  type EntryKey,
  type GridRecord,
  type LapRecord,
  type ProfileId,
  type ProfileValue,
  type SessionKind,
  type Span,
  type StintRecord,
  type ValueRef,
  type WeatherRecord,
} from '@pitwall/domain';
import type { DeepReadonly, Estimator, ProfileValues, Rng, SessionSlice } from '@pitwall/engine/readers';
import { history, lap, neutralisation } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { ALL_ENTRIES, lapFormulaMs, sliceOf, type LossCurveMs } from '../../src/index.ts';
import { curveOf, declaredValues, merged, normal, OFFSET, CODE } from '../tyre-pace/support.ts';
import { AI_DRIVERS, aiDriverOf, CARS, carOfSlot, LOSS_SCALE, personOf, warmValues } from '../tyre-warmup/support.ts';

export { CTX, merged, normal, statistics } from '../tyre-pace/support.ts';
export { AI_DRIVERS, aiDriverOf, CARS, carOfSlot, personOf } from '../tyre-warmup/support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

export const UNIT = 'race-start';
export const IDS = { lap1: 'race-start.lap1', lap2: 'race-start.lap2', driver: 'race-start.driver' } as const;
export const KEYS = { lap1: 'race-start.lap1Ms', slope: 'race-start.gridSlopeMs', lap2: 'race-start.lap2Ms', driver: 'race-start.driverMs' } as const;

export const BASE = 'session-levels.base';
export const DRIVER_PACE = 'driver-pace.offset';
export const LEVELS_ID = 'session-levels.levels';
export const DRIVER_PACE_ID = 'driver-pace.offset';
export const TRACK_POPULATION: ProfileId = 'track:population';
export const AI_POPULATION: ProfileId = 'driver:ai-population';
export const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

/** A value reference. */
export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** A value's number (its `known` value). */
export const num = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('num: no known value');
  return v.value.value;
};

/** The estimator of `estimators` with id `id`. */
export const pick = (estimators: readonly Estimator<unknown>[], id: string): Estimator<unknown> => {
  const e = estimators.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in RACE_START_ESTIMATORS`);
  return e;
};

// ---------------------------------------------------------------------------------------------------------------------
// The simulation's own numbers

/** Cars per race: five teams (`car:0` … `car:4`), two slots each (`tyre-warmup`'s seats). */
export const N_CARS = 10;
/** Laps per car (default). */
export const N_LAPS = 5;
/** One lap's noise sd (ms), every driver's learned lap noise (`tyre-warmup`'s values). */
export const LAP_NOISE_MS = 150;
/** The planted start (ms): lap 1 at slot 1, lap 1's slope per slot, lap 2. */
export const START = { lap1Ms: 2_200, gridSlopeMs: 260, lap2Ms: 700 } as const;
/** How much a track's lap 1 and lap 2 differ between races (ms sd): each race's own value θ_s. */
export const SESSION_SD = 150;
/** The field's level E of a race (pctLap sd): planted in the race's T. */
export const LEVEL_SD = 0.004;
/** The compound every car runs (C3) and its profile. */
export const COMPOUND = CODE.C3;
export const TYRE: ProfileId = `tyre:${COMPOUND}`;
/** Race-clock ms per frame (frames and times keep one order, C26). */
export const FRAME_MS = 100;
/** Lights out on the race clock (ms): the frame racing opens on, which the grid facts describe. */
export const LIGHTS_OUT_AT = 2_000;

const frameOf = (at: number): number => Math.round(at / FRAME_MS);

/** A car's grid slot (from 1): a permutation of the cars, so slot and car (and its offsets) are not aligned. */
export const slotOf = (car: number): number => ((car * 3) % N_CARS) + 1;

// ---------------------------------------------------------------------------------------------------------------------
// Races

export type RaceOptions = {
  ref: string;
  round?: string;
  kind?: SessionKind;
  track?: ProfileId;
  /** The race's T (ms): its track's T with the field's level E in it. */
  tMs?: number;
  rng: Rng;
  laps?: number;
  /** The race's own start values (its θ_s): lap 1 at slot 1, the slope, lap 2 (default `START`). */
  start?: { lap1Ms: number; gridSlopeMs: number; lap2Ms: number };
  /** Each car's own start on lap 1 (ms; default 0): its driver role's `driverMs` plus its race-day draw. */
  driverMs?: (car: number) => number;
  /** Each car's race-day level u_d,s (pctLap) on every lap of the race (default 0). */
  dayPct?: (car: number) => number;
  /** Car offsets (pctLap) by car profile; driver push pace (pctLap) by slot; race mode (pctLap) by slot. */
  carOffset?: (car: ProfileId) => number;
  driverPace?: (car: number) => number;
  raceMode?: (car: number) => number;
  noiseMs?: number;
  /** Added to a lap's time (ms). */
  extraMs?: (car: number, lapNumber: number) => number;
  /** The slots a person drives (car-driver span `human`). */
  human?: readonly number[];
  /** The cars that start from the pit lane (a `pitLane` car-location span at lights out). */
  pitLane?: readonly number[];
  /** A stop at the end of this lap: its lap an in-lap, the next an out-lap. */
  pitAfter?: (car: number) => number | undefined;
  /** Laps fully under the SC (every car): their records' SC share 1 and the race's neutralised span over them. */
  scLaps?: readonly number[];
  /** Rain from the start (no dry lap). */
  rain?: boolean;
  /** No grid facts (a session that recorded none: a practice, a qualifying). */
  noGrid?: boolean;
  /** Each car's grid slot (default `slotOf`). */
  slot?: (car: number) => number;
  /** Slots (default `N_CARS`). */
  cars?: number;
  equalCars?: boolean;
};

const corners = (x: number, at: number) => ({ fl: known(x, at), fr: known(x, at), rl: known(x, at), rr: known(x, at) });

/** One car's laps: lap 1 timed from lights out (the game times every car's lap 1 from it). */
function carLaps(o: RaceOptions, car: number, tMs: number, human: boolean): LapRecord[] {
  const n = o.laps ?? N_LAPS;
  const race = (o.kind ?? 'race') === 'race';
  const start = o.start ?? START;
  const slot = (o.slot ?? slotOf)(car);
  const pitLane = (o.pitLane ?? []).includes(car);
  const pit = o.pitAfter?.(car);
  const sc = new Set(o.scLaps ?? []);
  const out: LapRecord[] = [];
  let t = LIGHTS_OUT_AT;
  for (let l = 1; l <= n; l++) {
    const fuel = 100 - 1.6 * (l - 1);
    const age = l - 1;
    const predicted = lapFormulaMs(
      {
        baseMs: tMs,
        fieldLevel: 0,
        evolution: 0,
        car: o.carOffset?.(carOfSlot(car)) ?? 0,
        driver: (o.driverPace?.(car) ?? 0) + (o.dayPct?.(car) ?? 0),
        difficulty: 0,
        raceMode: o.raceMode?.(car) ?? 0,
        freshOffset: OFFSET[COMPOUND] ?? 0,
        lossCurveMs: curveOf(COMPOUND) as unknown as LossCurveMs,
        lossScale: LOSS_SCALE,
        warmupMs: [0, 0],
        fuelEffectMsPerKg: 0,
      },
      { progressLaps: l - 1, fuelKg: fuel - 0.8, setAgeLaps: age, wearPct: age + 0.5, difficulty: human ? null : 90, race },
    );
    // the planted start: the race's laps 1 and 2 (a pit-lane starter: no slope, no own start)
    const startMs = !race ? 0 : l === 1 ? start.lap1Ms + (pitLane ? 0 : start.gridSlopeMs * (slot - 1) + (o.driverMs?.(car) ?? 0)) : l === 2 ? start.lap2Ms : 0;
    const noise = (o.noiseMs ?? LAP_NOISE_MS) * normal(o.rng);
    const ms = predicted + startMs + noise + (o.extraMs?.(car, l) ?? 0);
    t += ms;
    out.push({
      ...lap({ carId: carId(car), lapNumber: l, lapTimeMs: Math.round(ms), completedAt: t, frame: frameOf(t) as LapRecord['frame'] }),
      actualCompound: ActualCompound.C3,
      visualCompound: VisualCompound.medium,
      tyreAgeAtStart: age,
      wearAtStartPct: corners(age, t),
      wearAtEndPct: corners(age + 1, t),
      fuelAtStartKg: known(fuel, t),
      fuelAtEndKg: known(fuel - 1.6, t),
      inLap: pit === l,
      outLap: pit !== undefined && pit + 1 === l,
      scShare: sc.has(l) ? 1 : 0,
      vscShare: 0,
      positionAtEnd: slot,
      valid: { lap: true, sectors: [true, true, true] },
    });
  }
  return out;
}

const weatherOf = (rain: boolean): WeatherRecord[] => [{ frame: 0 as WeatherRecord['frame'], at: 0, weather: known(rain ? 'lightRain' : 'clear', 0), trackTempC: known(30, 0), airTempC: known(22, 0) }];

/**
 * One race `ref` (its round `round`, default its own) on `track` (default track 3) at T `tMs` (default 90 s): every
 * slot (default ten) runs `laps` laps from the grid as the header says, AI-driven but the `human` slots; the grid facts
 * at lights out hold each car's slot; dry unless `rain`; race-length setting `full`; AI difficulty 90. `kind` another
 * than `race`: the same laps without the start, no grid facts.
 */
export const startRace = (o: RaceOptions): DeepReadonly<SessionSlice> => {
  const kind = o.kind ?? 'race';
  const tMs = o.tMs ?? 90_000;
  const cars = o.cars ?? N_CARS;
  const human = new Set(o.human ?? []);
  const pitLane = new Set(o.pitLane ?? []);
  const laps = Array.from({ length: cars }, (_, c) => carLaps(o, c, tMs, human.has(c))).flat();
  laps.sort((a, b) => a.completedAt - b.completedAt);
  const endAt = Math.max(LIGHTS_OUT_AT, ...laps.map((l) => l.completedAt)) + 1_000;
  const end = frameOf(endAt);
  const lightsOut = frameOf(LIGHTS_OUT_AT);
  const grid: GridRecord[] =
    kind !== 'race' || o.noGrid === true ? [] : Array.from({ length: cars }, (_, c) => ({ carId: carId(c), slot: (o.slot ?? slotOf)(c), at: LIGHTS_OUT_AT as GridRecord['at'], frame: lightsOut as GridRecord['frame'] }));
  const drivers: Span[] = Array.from({ length: cars }, (_, slot) => ({ machine: carDriverSpans.machine, id: 0, carId: carId(slot), kind: human.has(slot) ? 'human' : 'ai', start: 0, end: endAt, confirmed: true, detail: undefined, startFrame: 0, endFrame: end }) as Span);
  // each car on track from the start; a pit-lane starter in the pit lane until 20 s after lights out
  const located: Span[] = Array.from({ length: cars }, (_, slot) =>
    pitLane.has(slot)
      ? [
          { machine: carLocationSpans.machine, id: 0, carId: carId(slot), kind: 'pitLane', start: 0, end: LIGHTS_OUT_AT + 20_000, confirmed: true, detail: undefined, startFrame: 0, endFrame: frameOf(LIGHTS_OUT_AT + 20_000) } as Span,
          { machine: carLocationSpans.machine, id: 1, carId: carId(slot), kind: 'track', start: LIGHTS_OUT_AT + 20_000, end: endAt, confirmed: true, detail: undefined, startFrame: frameOf(LIGHTS_OUT_AT + 20_000), endFrame: end } as Span,
        ]
      : [{ machine: carLocationSpans.machine, id: 0, carId: carId(slot), kind: 'track', start: 0, end: endAt, confirmed: true, detail: undefined, startFrame: 0, endFrame: end } as Span],
  ).flat();
  // the SC laps: one neutralised span from the first car's start of the first SC lap to the last car's end of the last
  const sc = [...(o.scLaps ?? [])].sort((a, b) => a - b);
  const phase: Span[] = [];
  if (sc.length > 0) {
    const first = sc[0]!;
    const last = sc[sc.length - 1]!;
    const from = Math.min(...laps.filter((l) => l.lapNumber === first).map((l) => l.completedAt - l.lapTimeMs));
    const to = Math.max(...laps.filter((l) => l.lapNumber === last).map((l) => l.completedAt));
    phase.push(neutralisation({ kind: 'SC', start: from, end: to, startFrame: frameOf(from), endFrame: frameOf(to) + 1, id: 0, confirmed: true }));
  }
  const stints: StintRecord[] = Array.from({ length: cars }, (_, c) => ({ carId: carId(c), firstLap: 1, lastLap: o.laps ?? N_LAPS, actualCompound: ActualCompound.C3, visualCompound: VisualCompound.medium, tyreAgeAtFitting: 0, frame: 0 as StintRecord['frame'] }));
  const association: Association = {
    track: o.track ?? 'track:3',
    car: Array.from({ length: cars }, (_, s) => carOfSlot(s)),
    tyre: { [COMPOUND]: TYRE, [CODE.C4]: `tyre:${CODE.C4}`, [CODE.C5]: `tyre:${CODE.C5}`, [CODE.inter]: `tyre:${CODE.inter}`, [CODE.wet]: `tyre:${CODE.wet}` },
    aiDriver: Array.from({ length: cars }, (_, s) => (human.has(s) ? null : aiDriverOf(s))),
    humanDriver: Array.from({ length: cars }, (_, s) => (human.has(s) ? personOf(s) : null)),
  };
  const round = o.round ?? `w-${o.ref}`;
  return sliceOf({
    ref: { sessionUid: o.ref as never, weekendId: round },
    round,
    feedCar: carId(0),
    kind,
    startedAt: '2026-11-20T10:00:00Z',
    projection: history({
      laps,
      stints,
      grid,
      weather: weatherOf(o.rain ?? false),
      spans: { [carDriverSpans.machine]: drivers, [carLocationSpans.machine]: located, ...(phase.length > 0 && { 'session-phase-race': phase }) },
    }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(o.equalCars ?? false, 0), totalLaps: known(o.laps ?? N_LAPS, 0), raceLength: 'full' },
    track: unknown('notApplicable'),
    association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
};

// ---------------------------------------------------------------------------------------------------------------------
// The values a run snapshot holds

/**
 * Every value the full prediction holds for a race's laps (`tyre-warmup`'s `warmValues`: each track's T at `tracks`'
 * T, the compounds, the drivers' lap noise, the cars' offsets, the drivers' push pace and race mode), and the declared
 * values of `race-start`'s entries on every track, driver and population. `driverPace` (by driver profile) adds a
 * driver's push pace (its session value where a test plants a race-day level).
 */
export const startValues = (
  o: {
    tracks?: readonly { track: ProfileId; tMs: number }[];
    carOffset?: (car: ProfileId) => number;
    driverPace?: (driver: ProfileId) => number;
    raceMode?: (driver: ProfileId) => number;
    persons?: readonly ProfileId[];
  } = {},
): ProfileValues => {
  const tracks = o.tracks ?? [{ track: 'track:3', tMs: 90_000 }];
  const drivers = [...AI_DRIVERS, ...(o.persons ?? [])];
  return merged(
    warmValues({ tracks, ...(o.carOffset && { carOffset: o.carOffset }), ...(o.driverPace && { driverPace: o.driverPace }), ...(o.raceMode && { raceMode: o.raceMode }), ...(o.persons && { persons: o.persons }) }),
    declaredValues(UNIT, 'track', tracks.map((t) => t.track)),
    declaredValues(UNIT, 'driver', drivers),
  );
};

/** `race-start`'s track values at `start` on `tracks` (the slope on the track population): what the driver estimator reads. */
export const trackStartValues = (tracks: readonly ProfileId[], start: { lap1Ms: number; gridSlopeMs: number; lap2Ms: number } = START): ProfileValues => ({
  ...Object.fromEntries(tracks.map((t) => [t, { [KEYS.lap1]: pv(start.lap1Ms, 50), [KEYS.lap2]: pv(start.lap2Ms, 50) }])),
  [TRACK_POPULATION]: { [KEYS.slope]: pv(start.gridSlopeMs, 10) },
});

// ---------------------------------------------------------------------------------------------------------------------
// The draws checkEstimator recovers

/** The tracks of a draw and their T. */
export const TRACKS: readonly { track: ProfileId; tMs: number }[] = Array.from({ length: 8 }, (_, i) => ({ track: `track:${i + 1}`, tMs: 85_000 + 2_000 * i }));
/** Each track's planted lap 1 at slot 1 and lap 2 (ms): this file's own numbers. */
export const TRACK_START = (i: number): { lap1Ms: number; lap2Ms: number } => ({ lap1Ms: 1_600 + 250 * (i % 4), lap2Ms: 500 + 150 * (i % 3) });

/**
 * A start draw for `estimator`: two races, each its own round on its own track (T with the race's field level E in
 * it); each track's lap 1 and lap 2 in each race its planted value plus `SESSION_SD · z` (its θ_s); the slope
 * `START.gridSlopeMs` on the track population. For `driver`: every AI driver's own start drawn about 0 (the zero point
 * `ai-start-0`), its θ_s per race its own plus `SESSION_SD · z`; the tracks' values at their planted truth in the
 * values it reads.
 */
export const simulateStart = (estimator: keyof typeof IDS) => (rng: Rng): Simulated => {
  const first = rng.int(0, TRACKS.length - 1);
  const picks = [first, (first + 3) % TRACKS.length];
  const tracks = picks.map((i) => ({ track: TRACKS[i]!.track, tMs: TRACKS[i]!.tMs * (1 + LEVEL_SD * normal(rng)) }));
  const own = AI_DRIVERS.map(() => 250 * normal(rng));
  const sessionTruth: Record<ValueRef, number>[] = [];
  const sessions = picks.map((i, s) => {
    const planted = TRACK_START(i);
    const theta = { lap1Ms: planted.lap1Ms + (estimator === 'driver' ? 0 : SESSION_SD * normal(rng)), gridSlopeMs: START.gridSlopeMs, lap2Ms: planted.lap2Ms + (estimator === 'driver' ? 0 : SESSION_SD * normal(rng)) };
    const day = own.map((d) => d + SESSION_SD * normal(rng));
    const track = tracks[s]!.track;
    sessionTruth.push(
      estimator === 'lap1'
        ? { [ref(track, KEYS.lap1)]: theta.lap1Ms }
        : estimator === 'lap2'
          ? { [ref(track, KEYS.lap2)]: theta.lap2Ms }
          : Object.fromEntries(AI_DRIVERS.map((d, c) => [ref(d, KEYS.driver), day[c]!])),
    );
    return startRace({ ref: `start-${estimator}-${s}`, round: `round-${s}`, track, tMs: tracks[s]!.tMs, rng, start: theta, ...(estimator === 'driver' && { driverMs: (c: number) => day[c]! }) });
  });
  const truth: Simulated['truth'] =
    estimator === 'lap1'
      ? { ...Object.fromEntries(picks.map((i, s) => [tracks[s]!.track, { [KEYS.lap1]: TRACK_START(i).lap1Ms }])), [TRACK_POPULATION]: { [KEYS.slope]: START.gridSlopeMs } }
      : estimator === 'lap2'
        ? Object.fromEntries(picks.map((i, s) => [tracks[s]!.track, { [KEYS.lap2]: TRACK_START(i).lap2Ms }]))
        : Object.fromEntries(AI_DRIVERS.map((d, c) => [d, { [KEYS.driver]: own[c]! }]));
  const values = merged(
    startValues({ tracks }),
    ...(estimator === 'driver' ? [trackStartValues([]), ...picks.map((i, s) => trackStartValues([tracks[s]!.track], { ...TRACK_START(i), gridSlopeMs: START.gridSlopeMs }))] : []),
  );
  return { truth, sessions, sessionTruth, values };
};

/** One race of a draw (for the statistics `checkEstimator`'s algebra draws). */
export const genSession = (estimator: keyof typeof IDS) => (rng: Rng, i: number): DeepReadonly<SessionSlice> => simulateStart(estimator)(rng).sessions[i % 2]!;

/**
 * A race concerning `profile` that holds no data of it: a race on the track (a track) or naming it for slot 0's role
 * (a driver) in which no lap is run; a population: a race with no seats.
 */
export const noDataSlice = (profile: ProfileId): DeepReadonly<SessionSlice> => {
  const rng: Rng = { next: () => 0.5, int: (a) => a };
  if (profile.startsWith('track:') && profile !== TRACK_POPULATION) return startRace({ ref: `nodata-${profile}`, rng, track: profile, cars: 1, laps: 0 });
  if (profile.startsWith('driver:ai:')) {
    const s = startRace({ ref: `nodata-${profile}`, rng, cars: 1, laps: 0 });
    return { ...s, association: { ...s.association, aiDriver: [profile] } } as DeepReadonly<SessionSlice>;
  }
  if (profile.startsWith('driver:person:')) {
    const s = startRace({ ref: `nodata-${profile}`, rng, cars: 1, laps: 0, human: [0] });
    return { ...s, association: { ...s.association, humanDriver: [profile] } } as DeepReadonly<SessionSlice>;
  }
  return startRace({ ref: `nodata-${profile}`, rng, cars: 0 });
};

// ---------------------------------------------------------------------------------------------------------------------
// A run: the upstream levels' outputs, stored sessions

/** `key` (pooled and every race-length setting's copy, R68) on `profile` at `v`. */
const allSettings = (key: EntryKey, v: ProfileValue): Record<EntryKey, ProfileValue> =>
  Object.fromEntries(ALL_ENTRIES.filter((e) => e.key === key || (e.key.startsWith(`${key}#`) && !e.key.includes('.tau'))).map((e) => [e.key, v]));

/**
 * What the upstream levels' round and refined calculators hand on (planted): this race's value of each track's T at
 * `tMs` (`session-levels.levels`) and of each driver's push pace (`driver-pace.offset`, by `driverPace`; default 0),
 * no level draws; the round part with no basis observation.
 */
export const levelsOutputs = (track: ProfileId, tMs: number, driverPace: (driver: ProfileId) => number = () => 0): Map<string, unknown> => {
  const levels = { [track]: allSettings(BASE, pv(tMs, 50)) };
  const pace = Object.fromEntries(AI_DRIVERS.map((d) => [d, allSettings(DRIVER_PACE, pv(driverPace(d), 0.0005))]));
  return new Map<string, unknown>([
    [`round:${LEVELS_ID}`, known({ round: levels, bySession: {}, observations: {} }, 0)],
    [`refined:${LEVELS_ID}`, known({ live: levels, next: levels, levels: [], nextLevels: [] }, 0)],
    [`round:${DRIVER_PACE_ID}`, known({ round: pace, bySession: {}, observations: {} }, 0)],
    [`refined:${DRIVER_PACE_ID}`, known({ live: pace, next: pace, levels: [], nextLevels: [] }, 0)],
  ]);
};


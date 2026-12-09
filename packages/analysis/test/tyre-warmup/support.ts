// Shared by `tyre-warmup`'s estimator, refinement and budget tests (race model Plan 2 E10; math §3.2, §7.1; design §8;
// R31, R38, R40, R44, R57, R60, R61; C8, C25, C26, C31, C62a): practices and races of ten AI cars (and persons where a
// test names them), each car on two sets: a set from the session's first lap, then, after a stop at the end of lap
// `pitLapOf(car)`, a set fitted in the box whose first lap is an out-lap. A practice or qualifying starts in the
// garage, so its lap 1 is an out-lap from the garage (ruling Q5 a); a race starts on the grid, its lap 1 a standing
// start (ruling Q3 b: it teaches nothing). Every lap follows the one lap formula (`lapFormulaMs`) with the planted
// warm-up of its compound on its set's laps 1 and 2; on an out-lap only the part from the first mini-sector boundary
// after pit exit (`exitSegment`, default `EXIT_SEGMENT`) carries the lap's own pace and warm-up (design §8: the
// stretch before it is the lane's). Each car's car-location spans (garage, pit lane, track) give its pit exits. Every
// lap holds its 50 mini-sector crossings, evenly spaced in time within the part they lie in, so any reading of a part
// of a lap by its crossings (by distance or against the field's median over the same segments, ruling Q4 b) gives the
// same fraction of the lap.
//
// The field's level E of a session is planted in the session's own T (`tMs`): its track's `session-levels.base` in
// the values the tests hand the estimate and `observe` is the session's T (in a run: the upstream levels' session
// value, `levelsOutputs`). The planted numbers are this file's own; research numbers appear only as declared defaults
// read from the catalogue, never as a test's correct output.
import {
  ActualCompound,
  carDriverSpans,
  carId,
  carLocationSpans,
  known,
  unknown,
  VisualCompound,
  weekendPhaseSpans,
  MINI_SECTORS,
  type Association,
  type CarKey,
  type EntryKey,
  type LapRecord,
  type MiniSectorCrossing,
  type PitStopRecord,
  type ProfileId,
  type ProfileValue,
  type SessionKind,
  type SessionUid,
  type Span,
  type StintRecord,
  type ValueRef,
  type WeatherRecord,
} from '@pitwall/domain';
import type { BasisContext, DeepReadonly, Estimator, ProfileValues, Rng, SessionSlice, StoredSession } from '@pitwall/engine/readers';
import { history, lap } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { ALL_ENTRIES, lapFormulaMs, sliceOf, type LossCurveMs } from '../../src/index.ts';
import { CODE, curveOf, curveValues, declaredValues, lapNoiseValues, merged, normal, OFFSET, offsetValues, scaleValues, tyreOf, tyreSet, TYRES, type Code } from '../tyre-pace/support.ts';

export { CTX, docParents, merged, normal, statistics } from '../tyre-pace/support.ts';
export { CODE, tyreOf, TYRES, type Code } from '../tyre-pace/support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

export const IDS = { lap1: 'tyre-warmup.lap-1', lap2: 'tyre-warmup.lap-2' } as const;
export const KEYS = { lap1: 'tyre-warmup.lap1', lap2: 'tyre-warmup.lap2' } as const;
export type Lap = keyof typeof KEYS;
export const LAPS: readonly Lap[] = ['lap1', 'lap2'];

export const BASE = 'session-levels.base';
export const LEVELS_ID = 'session-levels.levels';
export const TYRE_POPULATION: ProfileId = 'tyre:population';

/** The live tags of every `tyre-warmup` refined calculator (the estimator table's row). */
export const LIVE = ['laps', 'miniSectors'] as const;

/** The estimators the row reads (every pace estimator above it, `driver-pace.race-mode`); and the ones it may read besides. */
export const REQUIRED_READS: readonly string[] = [
  'tyre-pace.fresh-offset',
  'tyre-pace.loss-curve',
  // R84: the lap noise is the field's × the driver role's factor
  'tyre-pace.field-lap-noise',
  'tyre-pace.driver-lap-noise',
  'tyre-pace.loss-scale',
  'track-evolution.fuel-evolution',
  'car-pace.offset',
  'driver-pace.offset',
  'driver-pace.race-mode',
  LEVELS_ID,
];
export const OPTIONAL_READS: readonly string[] = ['session-levels.tau-session', 'driver-pace.difficulty-slope'];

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
  if (e === undefined) throw new Error(`no estimator ${id} in TYRE_WARMUP_ESTIMATORS`);
  return e;
};

// ---------------------------------------------------------------------------------------------------------------------
// Compounds

/** The soft allocation's three slicks the sessions drive: C3, C4, C5. */
export const SLICKS: readonly Code[] = [CODE.C3, CODE.C4, CODE.C5];
export const ALLOCATION = [CODE.C3, CODE.C4, CODE.C5] as const;
export const INTER: ProfileId = tyreOf(CODE.inter);
export const WET: ProfileId = tyreOf(CODE.wet);

const ACTUAL: Readonly<Record<number, ActualCompound>> = { 16: ActualCompound.C5, 17: ActualCompound.C4, 18: ActualCompound.C3, 19: ActualCompound.C2, 7: ActualCompound.inter, 8: ActualCompound.wet };
const VISUAL: Readonly<Record<number, VisualCompound>> = { 18: VisualCompound.hard, 17: VisualCompound.medium, 16: VisualCompound.soft, 7: VisualCompound.inter, 8: VisualCompound.wet };

/** Each slick's planted warm-up (ms) on a set's first lap (the out-lap outside the stretch) and its second: this file's own numbers. */
export const WARM: Readonly<Record<number, readonly [number, number]>> = {
  [CODE.C3]: [900, 300],
  [CODE.C4]: [650, 150],
  [CODE.C5]: [400, -120],
  [CODE.inter]: [1500, 600],
  [CODE.wet]: [2000, 800],
};

// ---------------------------------------------------------------------------------------------------------------------
// The simulation's own numbers

/** Cars per session: five teams (`car:0` … `car:4`), two slots each. */
export const N_CARS = 10;
/** Laps per car (default). */
export const N_LAPS = 11;
/** One lap's noise sd (ms), every driver's learned lap noise (R84: the field's × a factor 1). */
export const LAP_NOISE_MS = 150;
/** The field's level E of a session (pctLap sd): planted in the session's T. */
export const LEVEL_SD = 0.004;
/** How much a compound's warm-up differs between sessions (ms sd): each session's own value θ_s. */
export const SESSION_SD = 100;
/** The scale on the game's stated loss, every compound's learned one. */
export const LOSS_SCALE = 1.3;
/** Wear per lap (%). */
export const WEAR_PER_LAP = 1;
/** r_ref (`ratings.paceRef`); every AI driver is rated at it, so its declared push pace is 0. */
export const R_REF = 85;
/** The first mini-sector boundary after pit exit on an out-lap: the stretch ends there. */
export const EXIT_SEGMENT = 3;
/** The last mini-sector boundary before pit entry on an in-lap: the stretch starts there. */
export const ENTRY_SEGMENT = 47;
/** The out-lap's time before `EXIT_SEGMENT` (ms): the pit lane from the line to past the exit. */
export const LANE_OUT_MS = 18_000;
/** A garage out-lap's time before its exit segment (ms): out of the garage, down the pit lane to past the exit. */
export const LANE_GARAGE_MS = 14_000;
/** The in-lap's time lost after `ENTRY_SEGMENT` (ms). */
export const LANE_IN_MS = 16_000;
/** The stationary time of every stop (ms). */
export const STATIONARY_MS = 2_500;
/** Race-clock ms per frame (frames and times keep one order, C26). */
export const FRAME_MS = 100;

const frameOf = (at: number): number => Math.round(at / FRAME_MS);

// ---------------------------------------------------------------------------------------------------------------------
// Seats

/** The AI driver of slot `slot`. */
export const aiDriverOf = (slot: number): ProfileId => `driver:ai:${slot + 1}`;
/** The person of slot `slot` (where a test makes that slot human). */
export const personOf = (slot: number): ProfileId => `driver:person:p${slot}`;
/** The car of slot `slot`: two slots per team. */
export const carOfSlot = (slot: number): ProfileId => `car:${Math.floor(slot / 2)}`;
/** The ten AI drivers, the five cars. */
export const AI_DRIVERS: readonly ProfileId[] = Array.from({ length: N_CARS }, (_, s) => aiDriverOf(s));
export const CARS: readonly ProfileId[] = Array.from({ length: N_CARS / 2 }, (_, t) => `car:${t}`);
/** The seat (team, race number) of each slot, as a stored session keeps it. */
export const carKeyOf = (slot: number): CarKey => ({ teamId: Math.floor(slot / 2), raceNumber: 2 + slot });

/** The car's in-lap: its stop at the end of lap 4, 5 or 6, so the out-laps spread over three laps. */
export const pitLapOf = (car: number): number => 4 + (car % 3);
/** The car's compound on its first set (stint 0) and its second (stint 1): every slick on both. */
export const codeOf = (car: number, stint: 0 | 1): Code => ALLOCATION[(car + stint) % 3] as Code;

// ---------------------------------------------------------------------------------------------------------------------
// Sessions

/** The warm-up a session plants: per compound, lap 1 and lap 2 (ms). */
export type Warm = (code: Code) => readonly [number, number];
export const PLANTED: Warm = (code) => WARM[code] ?? [0, 0];

export type SessionOptions = {
  ref: string;
  round?: string;
  kind?: SessionKind;
  track?: ProfileId;
  /** The session's T (ms): its track's T with the field's level E in it. */
  tMs?: number;
  rng: Rng;
  warm?: Warm;
  laps?: number;
  /** The slots a person drives (car-driver span `human`). */
  human?: readonly number[];
  /** Car offsets (pctLap) by car profile; driver push pace and race mode (pctLap) by slot. */
  carOffset?: (car: ProfileId) => number;
  driverPace?: (slot: number) => number;
  raceMode?: (slot: number) => number;
  noiseMs?: number;
  /** Each car's compound by stint (default `codeOf`). */
  code?: (car: number, stint: 0 | 1) => Code;
  /** Added to a lap's time outside any stretch: on an out-lap to its part from `EXIT_SEGMENT` on. */
  extraMs?: (car: number, lapNumber: number) => number;
  /** Added to a stop's out-lap's part inside the stretch (before its exit segment), so to the lap's time as well. */
  laneExtraMs?: (car: number) => number;
  /** Added to a garage out-lap's part inside the stretch (practice and qualifying lap 1, before its exit segment). */
  garageExtraMs?: (car: number) => number;
  /** The first mini-sector boundary after pit exit on an out-lap of `car` (default `EXIT_SEGMENT`): the stretch ends there. */
  exitSegment?: (car: number, lapNumber: number) => number;
  /** Rain from the start (no dry lap); equal car performance; the lobby's AI difficulty. */
  rain?: boolean;
  equalCars?: boolean;
  startedAt?: string;
  /** Slots (default all `N_CARS`). */
  cars?: number;
};

/** Where a car is from `at` on (its car-location spans' starts, C17). */
type Location = { kind: 'garage' | 'pitLane' | 'track'; at: number };
type Built = { laps: LapRecord[]; crossings: MiniSectorCrossing[]; stints: StintRecord[]; pitStops: PitStopRecord[]; locations: Location[] };

const corners = (x: number, at: number) => ({ fl: known(x, at), fr: known(x, at), rl: known(x, at), rr: known(x, at) });

/** Crossings of segments `from..to-1` of lap `lapNumber`, evenly spaced from `startAt` over `ms`, the segments counted from `from`. */
const spaced = (car: number, lapNumber: number, from: number, to: number, startAt: number, ms: number): MiniSectorCrossing[] =>
  Array.from({ length: to - from }, (_, i) => {
    const at = startAt + (ms * i) / (to - from);
    return { carId: carId(car), lap: lapNumber, segment: from + i, at, frame: frameOf(at) as MiniSectorCrossing['frame'] };
  });

/** One car's laps, crossings, stints and its stop. */
function buildCar(o: SessionOptions, car: number, tMs: number, race: boolean, human: boolean): Built {
  const n = o.laps ?? N_LAPS;
  const p = pitLapOf(car);
  const warm = o.warm ?? PLANTED;
  const codes = [o.code?.(car, 0) ?? codeOf(car, 0), o.code?.(car, 1) ?? codeOf(car, 1)] as const;
  // practice and qualifying start in the garage: lap 1 is an out-lap from it (supervisor ruling Q5 a); a race on the grid
  const garage = !race;
  const out: Built = { laps: [], crossings: [], stints: [], pitStops: [], locations: [{ kind: garage ? 'garage' : 'track', at: 0 }] };
  let t = 0;
  for (let l = 1; l <= n; l++) {
    const stint = l <= p ? 0 : 1;
    const code = codes[stint];
    const age = stint === 0 ? l - 1 : l - p - 1;
    const fuel = 100 - 1.5 * (l - 1);
    const predicted = lapFormulaMs(
      {
        baseMs: tMs,
        fieldLevel: 0,
        evolution: 0,
        car: o.carOffset?.(carOfSlot(car)) ?? 0,
        driver: o.driverPace?.(car) ?? 0,
        difficulty: 0,
        raceMode: o.raceMode?.(car) ?? 0,
        freshOffset: OFFSET[code] ?? 0,
        lossCurveMs: curveOf(code) as unknown as LossCurveMs,
        lossScale: LOSS_SCALE,
        warmupMs: warm(code),
        fuelEffectMsPerKg: 0,
      },
      { progressLaps: l - 1, fuelKg: fuel - 0.75, setAgeLaps: age, wearPct: WEAR_PER_LAP * (age + 0.5), difficulty: human ? null : 90, race },
    );
    const noise = (o.noiseMs ?? LAP_NOISE_MS) * normal(o.rng);
    const extra = o.extraMs?.(car, l) ?? 0;
    const start = t;
    const inLap = l === p && l < n;
    const garageOut = garage && l === 1;
    const outLap = l === p + 1 || garageOut;
    let ms: number;
    if (outLap) {
      // the stretch: the line (or the garage) to the first boundary after pit exit (lane, box, release); then the lap's own part
      const w1 = warm(code)[0];
      const exitSegment = o.exitSegment?.(car, l) ?? EXIT_SEGMENT;
      const fraction = (MINI_SECTORS - exitSegment) / MINI_SECTORS;
      const lane = garageOut ? LANE_GARAGE_MS + (o.garageExtraMs?.(car) ?? 0) : LANE_OUT_MS + STATIONARY_MS + (o.laneExtraMs?.(car) ?? 0);
      const outside = fraction * (predicted - w1) + w1 + noise + extra;
      ms = lane + outside;
      out.crossings.push(...spaced(car, l, 1, exitSegment, start + lane / exitSegment, lane - lane / exitSegment), ...spaced(car, l, exitSegment, MINI_SECTORS, start + lane, outside));
      const exitAt = start + lane - 1_000;
      if (garageOut) {
        out.locations.push({ kind: 'pitLane', at: start + 100 }, { kind: 'track', at: exitAt });
      } else {
        const entryAt = out.crossings.find((c) => c.lap === p && c.segment === ENTRY_SEGMENT)?.at ?? start;
        out.locations.push({ kind: 'pitLane', at: entryAt + 1_000 }, { kind: 'track', at: exitAt });
        out.pitStops.push({ carId: carId(car), lap: p, pitLaneEntry: entryAt + 1_000, pitLaneExit: exitAt, pitLaneTimeMs: exitAt - entryAt - 1_000, stationaryTimeMs: STATIONARY_MS, flag: 'green', penaltyServed: false, frame: frameOf(exitAt) as PitStopRecord['frame'] });
      }
    } else if (inLap) {
      const before = (ENTRY_SEGMENT / MINI_SECTORS) * predicted;
      ms = predicted + noise + extra + LANE_IN_MS;
      out.crossings.push(...spaced(car, l, 1, ENTRY_SEGMENT + 1, start + predicted / MINI_SECTORS, before), ...spaced(car, l, ENTRY_SEGMENT + 1, MINI_SECTORS, start + before + 2_000, ms - before - 2_000));
    } else {
      ms = predicted + noise + extra;
      out.crossings.push(...spaced(car, l, 1, MINI_SECTORS, start + ms / MINI_SECTORS, ms - ms / MINI_SECTORS));
    }
    t = start + ms;
    // the line: segment 0 of the next lap, at the lap's completion
    out.crossings.push({ carId: carId(car), lap: l + 1, segment: 0, at: t, frame: frameOf(t) as MiniSectorCrossing['frame'] });
    const wearStart = WEAR_PER_LAP * age;
    out.laps.push({
      ...lap({ carId: carId(car), lapNumber: l, lapTimeMs: Math.round(ms), completedAt: t, frame: frameOf(t) as LapRecord['frame'] }),
      actualCompound: ACTUAL[code] as ActualCompound,
      visualCompound: VISUAL[code] as VisualCompound,
      tyreAgeAtStart: age,
      wearAtStartPct: corners(wearStart, t),
      wearAtEndPct: corners(wearStart + WEAR_PER_LAP, t),
      tyreSets: known([tyreSet(code, [CODE.C3, CODE.C4, CODE.C5], { wearPct: Math.round(wearStart + WEAR_PER_LAP), deltaMs: 0, fitted: true })], t),
      fuelAtStartKg: known(fuel, t),
      fuelAtEndKg: known(fuel - 1.5, t),
      inLap,
      outLap,
      scShare: 0,
      vscShare: 0,
      valid: { lap: true, sectors: [true, true, true] },
    });
    if (l === 1 || outLap) {
      out.stints.push({ carId: carId(car), firstLap: l, lastLap: stint === 0 ? Math.min(p, n) : n, actualCompound: ACTUAL[code] as ActualCompound, visualCompound: VISUAL[code] as VisualCompound, tyreAgeAtFitting: 0, frame: frameOf(start) as StintRecord['frame'] });
    }
  }
  return out;
}

/** The weather list: dry throughout, or rain from frame 0. */
const weatherOf = (rain: boolean): WeatherRecord[] => [{ frame: 0 as WeatherRecord['frame'], at: 0, weather: known(rain ? 'lightRain' : 'clear', 0), trackTempC: known(30, 0), airTempC: known(22, 0) }];

/**
 * One session `ref` (its round `round`, default its own) of `kind` (default practice) on `track` (default track 3) at
 * T `tMs` (default 90 s): every slot (default ten) runs `laps` laps on two sets as the header says, AI-driven but the
 * `human` slots. Dry unless `rain`; race-length setting `full`; AI difficulty 90.
 */
export const warmSession = (o: SessionOptions): DeepReadonly<SessionSlice> => {
  const kind = o.kind ?? 'practice';
  const tMs = o.tMs ?? 90_000;
  const cars = o.cars ?? N_CARS;
  const human = new Set(o.human ?? []);
  const built: Omit<Built, 'locations'> = { laps: [], crossings: [], stints: [], pitStops: [] };
  const locations: Location[][] = [];
  for (let c = 0; c < cars; c++) {
    const b = buildCar(o, c, tMs, kind === 'race', human.has(c));
    built.laps.push(...b.laps);
    built.crossings.push(...b.crossings);
    built.stints.push(...b.stints);
    built.pitStops.push(...b.pitStops);
    locations.push(b.locations);
  }
  // the log's order: by race-clock time (each list), as the recorders append them
  built.laps.sort((a, b) => a.completedAt - b.completedAt);
  built.crossings.sort((a, b) => a.at - b.at);
  built.stints.sort((a, b) => a.frame - b.frame);
  built.pitStops.sort((a, b) => a.pitLaneExit - b.pitLaneExit);
  const endAt = Math.max(1, ...built.laps.map((l) => l.completedAt)) + 1_000;
  const end = frameOf(endAt);
  const drivers: Span[] = Array.from({ length: cars }, (_, slot) => ({ machine: carDriverSpans.machine, id: 0, carId: carId(slot), kind: human.has(slot) ? 'human' : 'ai', start: 0, end: endAt, confirmed: true, detail: undefined, startFrame: 0, endFrame: end }) as Span);
  // each car's location spans (C17), contiguous, the last closed at the session's end; ids per car (C26)
  const located: Span[] = locations.flatMap((list, slot) =>
    list.map((x, i) => {
      const until = list[i + 1]?.at ?? endAt;
      return { machine: carLocationSpans.machine, id: i, carId: carId(slot), kind: x.kind, start: x.at, end: until, confirmed: true, detail: undefined, startFrame: frameOf(x.at), endFrame: frameOf(until) } as Span;
    }),
  );
  const tyre: Record<number, ProfileId> = {};
  for (const code of [...ALLOCATION, CODE.inter, CODE.wet]) tyre[code] = tyreOf(code);
  const association: Association = {
    track: o.track ?? 'track:3',
    car: Array.from({ length: cars }, (_, s) => carOfSlot(s)),
    tyre,
    aiDriver: Array.from({ length: cars }, (_, s) => (human.has(s) ? null : aiDriverOf(s))),
    humanDriver: Array.from({ length: cars }, (_, s) => (human.has(s) ? personOf(s) : null)),
  };
  const round = o.round ?? `w-${o.ref}`;
  return sliceOf({
    ref: { sessionUid: o.ref as never, weekendId: round },
    round,
    feedCar: carId(0),
    kind,
    startedAt: o.startedAt ?? '2026-11-20T10:00:00Z',
    projection: history({ laps: built.laps, crossings: built.crossings, stints: built.stints, pitStops: built.pitStops, weather: weatherOf(o.rain ?? false), spans: { [carDriverSpans.machine]: drivers, [carLocationSpans.machine]: located } }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(o.equalCars ?? false, 0), totalLaps: known(o.laps ?? N_LAPS, 0), raceLength: 'full' },
    track: unknown('notApplicable'),
    association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
};

// ---------------------------------------------------------------------------------------------------------------------
// The draws checkEstimator recovers

/** The tracks of a draw and their T. */
export const TRACKS: readonly { track: ProfileId; tMs: number }[] = Array.from({ length: 8 }, (_, i) => ({ track: `track:${i + 1}`, tMs: 85_000 + 2_000 * i }));

/**
 * A warm-up draw: a practice and a race, each its own round on its own track (T with the session's field level E in
 * it), each compound's warm-up in each session its planted value plus `SESSION_SD · z` (its session value θ_s). Plants
 * each slick's `key` (`truth`), each session's θ_s of every slick (`sessionTruth`), and the values the estimate reads:
 * each session's track at the session's T.
 */
export const simulateWarm = (key: Lap) => (rng: Rng): Simulated => {
  const k = key === 'lap1' ? 0 : 1;
  const first = rng.int(0, TRACKS.length - 1);
  const tracks = [TRACKS[first]!, TRACKS[(first + 3) % TRACKS.length]!].map((t) => ({ track: t.track, tMs: t.tMs * (1 + LEVEL_SD * normal(rng)) }));
  const sessionTruth: Record<ValueRef, number>[] = [];
  const sessions = (['practice', 'race'] as const).map((kind, i) => {
    const theta = new Map<number, readonly [number, number]>(SLICKS.map((c) => [c, [(WARM[c]?.[0] ?? 0) + SESSION_SD * normal(rng), (WARM[c]?.[1] ?? 0) + SESSION_SD * normal(rng)] as const]));
    sessionTruth.push(Object.fromEntries(SLICKS.map((c) => [ref(tyreOf(c), KEYS[key]), theta.get(c)?.[k] ?? 0])));
    const t = tracks[i]!;
    return warmSession({ ref: `warm-${kind}`, round: `round-${i}`, kind, track: t.track, tMs: t.tMs, rng, warm: (c) => theta.get(c) ?? [0, 0] });
  });
  return { truth: Object.fromEntries(SLICKS.map((c) => [tyreOf(c), { [KEYS[key]]: WARM[c]?.[k] ?? 0 }])), sessions, sessionTruth, values: warmValues({ tracks }) };
};

/** One session of a draw (for the statistics `checkEstimator`'s algebra draws). */
export const genSession = (rng: Rng, i: number): DeepReadonly<SessionSlice> => simulateWarm('lap1')(rng).sessions[i % 2]!;

/**
 * A session concerning `profile` that holds no data of it: a practice on track 3 whose association names it for a tyre
 * role (the compound of its game id) and in which no lap is run; a population (or anything else): a practice with no seats.
 */
export const noDataSlice = (profile: ProfileId): DeepReadonly<SessionSlice> => {
  const empty = warmSession({ ref: `nodata-${profile}`, rng: { next: () => 0.5, int: (a) => a }, cars: 0 });
  if (!profile.startsWith('tyre:') || profile === TYRE_POPULATION) return empty;
  const code = Number(profile.slice('tyre:'.length));
  const s = warmSession({ ref: `nodata-${profile}`, rng: { next: () => 0.5, int: (a) => a }, cars: 1, laps: 0 });
  return { ...s, association: { ...s.association, tyre: { ...s.association.tyre, [code]: profile } } } as DeepReadonly<SessionSlice>;
};

// ---------------------------------------------------------------------------------------------------------------------
// The values a run snapshot holds

/** `key` (pooled and every race-length setting's copy, R68) on `profile` at `v`. */
const allSettings = (key: EntryKey, v: ProfileValue): Record<EntryKey, ProfileValue> =>
  Object.fromEntries(ALL_ENTRIES.filter((e) => e.key === key || (e.key.startsWith(`${key}#`) && !e.key.includes('.tau'))).map((e) => [e.key, v]));

/**
 * Every value the lap formula holds for a session's laps, at the simulation's truth: each track's T (`session-levels.base`
 * at `tracks`' T, so the field level E is in it), no evolution and no fuel effect; every compound's fresh offset,
 * curve and scale 1.3; every driver's lap noise; the cars' offsets, the drivers' push pace and race mode (`carOffset`,
 * `driverPace`, `raceMode`; default 0) as learned values; the ratings at r_ref; and the declared values of every
 * owner of the lap formula (`tyre-warmup`'s among them: lap 1 and 2 at 0 ± 2000 on every compound and the tyre population).
 */
export const warmValues = (
  o: {
    tracks?: readonly { track: ProfileId; tMs: number }[];
    carOffset?: (car: ProfileId) => number;
    driverPace?: (driver: ProfileId) => number;
    raceMode?: (driver: ProfileId) => number;
    persons?: readonly ProfileId[];
    /** The AI drivers and cars the values cover (default the sessions' ten and five). */
    aiDrivers?: readonly ProfileId[];
    cars?: readonly ProfileId[];
  } = {},
): ProfileValues => {
  const tracks = o.tracks ?? [{ track: 'track:3', tMs: 90_000 }];
  const drivers = [...(o.aiDrivers ?? AI_DRIVERS), ...(o.persons ?? [])];
  const cars = o.cars ?? CARS;
  const trackIds = tracks.map((t) => t.track);
  return merged(
    declaredValues('session-levels', 'track', trackIds),
    declaredValues('session-levels', 'driver', drivers),
    declaredValues('track-evolution', 'track', trackIds),
    declaredValues('tyre-warmup', 'tyre', TYRES),
    declaredValues('driver-pace', 'driver', drivers),
    declaredValues('tyre-pace', 'tyre', TYRES),
    declaredValues('tyre-pace', 'driver', drivers),
    declaredValues('car-pace', 'car', cars),
    offsetValues(),
    curveValues(),
    // every compound the sessions drive at the simulated scale (as E7's support)
    Object.fromEntries(TYRES.map((t) => [t, Object.values(scaleValues(LOSS_SCALE))[0] ?? {}])),
    lapNoiseValues(LAP_NOISE_MS, undefined, drivers),
    Object.fromEntries(
      tracks.map((t) => [t.track, { ...allSettings(BASE, pv(t.tMs, 50)), ...allSettings('track-evolution.evolution', pv(0, 1e-6)), ...allSettings('track-evolution.fuelEffect', pv(0, 1)) }]),
    ),
    Object.fromEntries(cars.map((c) => [c, allSettings('car-pace.offset', pv(o.carOffset?.(c) ?? 0, 0.0005))])),
    Object.fromEntries(
      drivers.map((d) => [
        d,
        {
          ...allSettings('driver-pace.offset', pv(o.driverPace?.(d) ?? 0, 0.0005)),
          ...allSettings('driver-pace.raceMode', pv(o.raceMode?.(d) ?? 0, 0.0005)),
          ...allSettings('driver-pace.difficultySlope', pv(0, 1e-5)),
          ...(d.startsWith('driver:ai:') && { 'ratings.pace': pv(R_REF, 0) }),
        },
      ]),
    ),
    { 'driver:ai-population': { 'ratings.paceRef': pv(R_REF, 0) } },
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// A run: the upstream levels' outputs, stored sessions

/**
 * What `session-levels.levels`' round and refined calculators hand on (not on this base: planted): this session's
 * value of each track's T (`live`, `next`) at `tMs`, no level draws; the round part with no basis observation.
 */
export const levelsOutputs = (track: ProfileId, tMs: number): Map<string, unknown> => {
  const values = { [track]: allSettings(BASE, pv(tMs, 50)) };
  return new Map<string, unknown>([
    [`round:${LEVELS_ID}`, known({ round: values, bySession: {}, observations: {} }, 0)],
    [`refined:${LEVELS_ID}`, known({ live: values, next: values, levels: [], nextLevels: [] }, 0)],
  ]);
};

/** A stored practice's closed weekend-phase span (what a basis slice's kind is read from). */
const practiceSpan = (endFrame: number): Span => ({ machine: weekendPhaseSpans.machine, id: 0, kind: 'practice', start: 0, end: endFrame * FRAME_MS, confirmed: true, detail: { format: 'p1', segment: undefined }, startFrame: 0, endFrame });

/** A stored basis practice of `slice` (C39, C62): its projection (with its weekend-phase span), its association, its seats by `carKeyOf`. */
export const storedOf = (slice: DeepReadonly<SessionSlice>, uid: string): StoredSession => ({
  sessionUid: uid as SessionUid,
  weekendId: 'w1',
  playerCar: carId(0),
  cars: slice.association.car.map((_, slot) => ({ carId: carId(slot), carKey: carKeyOf(slot) })),
  projection: { ...slice.projection, spans: { ...slice.projection.spans, [weekendPhaseSpans.machine]: [practiceSpan(10_000_000)] } } as StoredSession['projection'],
  association: slice.association as Association,
  startedAt: '2026-11-20T10:00:00Z',
  settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(N_LAPS, 0) },
});

/** The basis of stored practices `sessions`, the player's seat slot 0's. */
export const basisOf = (sessions: StoredSession[]): BasisContext => ({
  basis: { practice: sessions.map((s) => ({ sessionUid: s.sessionUid, weekendId: s.weekendId })), qualifying: null },
  player: carKeyOf(0),
  sessions,
});

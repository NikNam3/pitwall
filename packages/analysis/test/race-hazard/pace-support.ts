// Shared by R83's tests (race model run5 revision §2.2, R83, R88; math §2.1 "neutralised lap time", §2.6; C26, C47,
// C62a, C86): races of a few cars in a line whose laps under a safety car or a VSC follow R83's rule, simulated here
// lap by lap from the car ahead (the world does not rest on `neutralisedLapMs`):
// - green: every lap `T_s` plus noise;
// - SC, a lap fully inside the SC's span: the queue's leader (position 1) laps at `T_s · scPaceFactor` plus noise; a
//   car behind that has reached its slot keeps it (`scQueueGapMs` plus a small scatter behind the car ahead); a car
//   still closing laps at `T_s · scDeltaFactor` plus noise unless that would bring it within its slot, in which case it
//   closes to its slot on that lap (part of the lap at the delta pace, the rest at the car ahead's);
// - VSC, a lap fully inside the VSC's span: `T_s · vscPaceFactor` plus noise;
// - a lap the span covers in part (its share below 1; it teaches none of R83): one that starts before the span a green
//   lap, one that starts under it and ends after its end by the neutralised rule.
// Every lap's noise is drawn up front per position and lap, so two worlds that differ only in one lap's extra time
// (`extraMs`) draw the same noise everywhere.
// Positions never change; a car's gap to the car ahead at a lap's end is the difference of the two cars' crossing times
// at the line on that lap (`completedAt`, the car ahead by `positionAtEnd`), at its start the previous lap's. By default
// the cars start the SC far apart (more than the queue knob, `RACE_HAZARD_CONFIG.scQueueMaxGapMs`, and more than one
// lap's closing), so a lap is a queue lap exactly when its car has reached its slot; a test may set each car's gap on
// lap 1 itself (`gapMs`: a close pair closing together, a queue from the SC's start). T_s is the race's T (the field's level
// E in it): the values the tests hand `observe` hold it as `session-levels.base`'s session value (R88). Every planted
// number is this file's own; research numbers appear only as declared defaults read from the catalogue.
import {
  carDriverSpans,
  carId,
  carLocationSpans,
  known,
  LEARN_HYPER_DEFAULTS,
  unknown,
  type Association,
  type EntryKey,
  type LapRecord,
  type ProfileId,
  type ProfileValue,
  type SessionKind,
  type Span,
  type ValueRef,
  type WeatherRecord,
} from '@pitwall/domain';
import fc from 'fast-check';
import { createRng, type DeepReadonly, type Estimator, type EstimatorCtx, type ProfileValues, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { history, lap, neutralisation } from '../../../../test-support/builders/index.ts';
import { ALL_ENTRIES, RACE_HAZARD_CONFIG } from '../../src/index.ts';
import { sliceOf } from '../../src/shared/slices/slice.ts';
import { normal } from './estimator-support.ts';

export { normal } from './estimator-support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

export const PACE_IDS = { scPace: 'race-hazard.sc-pace', scDelta: 'race-hazard.sc-delta', scQueue: 'race-hazard.sc-queue', vscPace: 'race-hazard.vsc-pace' } as const;
export const PACE_KEYS = {
  scPace: 'race-hazard.scPaceFactor',
  scDelta: 'race-hazard.scDeltaFactor',
  scQueue: 'race-hazard.scQueueGapMs',
  vscPace: 'race-hazard.vscPaceFactor',
} as const;
export type PaceId = keyof typeof PACE_IDS;
export const PACE: readonly PaceId[] = ['scPace', 'scDelta', 'scQueue', 'vscPace'];

export const BASE = 'session-levels.base';
export const LEVELS_ID = 'session-levels.levels';
export const TRACK_POPULATION: ProfileId = 'track:population';

/** The knobs' configuration as a run holds it (C47): the pre-step's declared knobs. */
export const CTX: EstimatorCtx = { config: { 'race-hazard': { ...RACE_HAZARD_CONFIG.defaults } } as EstimatorCtx['config'], hyper: LEARN_HYPER_DEFAULTS };

export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

// ---------------------------------------------------------------------------------------------------------------------
// The simulation's own numbers

/** The planted R83 values of a race (its θ_s): this file's own. */
export type Pace = { scPace: number; scDelta: number; scQueue: number; vscPace: number };
export const PLANTED: Pace = { scPace: 1.32, scDelta: 1.2, scQueue: 950, vscPace: 1.24 };

/** Cars per race. */
export const N_CARS = 6;
/** One green, delta-pace, leader or VSC lap's noise sd (ms). */
export const LAP_NOISE_MS = 150;
/** A queued car's scatter around its slot (ms sd). */
export const QUEUE_SCATTER_MS = 80;
/** Race-clock ms per frame (frames and times keep one order, C26). */
export const FRAME_MS = 100;
/** The green laps before the neutralisation, the neutralised leader laps, the green laps after it. */
export const GREEN_BEFORE = 3;
export const NEUTRALISED_LAPS = 9;
export const GREEN_AFTER = 3;
export const RACE_LAPS = GREEN_BEFORE + NEUTRALISED_LAPS + GREEN_AFTER;

const frameOf = (at: number): number => Math.round(at / FRAME_MS);

/** The car at each position (from 1): a permutation, so car ids and positions are not aligned. */
export const carAt = (position: number): number => ((position - 1) * 5) % N_CARS;
/**
 * Each car's gap to the car ahead from lap 1 on (ms): far apart, more than the knob and more than a lap's closing
 * (`T_s · (scPaceFactor − scDeltaFactor)`, 10–12 s at every planted value here), so a car reaches its slot only behind
 * a queued car, on its second lap of closing, from a gap above the knob's 3000 ms.
 */
const GREEN_GAP_MS = (position: number): number => 15_000 + 600 * ((position * 3) % 5);

/** How a lap ran (before any `extraMs`): fully neutralised, in part, or green. */
export type LapRun = 'full' | 'partial' | 'green';

export type PaceRaceOptions = {
  ref: string;
  round?: string;
  kind?: SessionKind;
  track?: ProfileId;
  /** The race's T (ms): its track's T with the field's level E in it. */
  tMs?: number;
  rng: Rng;
  /** The neutralisation (default SC). */
  neutralisation?: 'SC' | 'VSC';
  /** The race's own R83 values (its θ_s; default `PLANTED`). */
  pace?: Pace;
  noiseMs?: number;
  /** Added to a lap's time (ms), after the world decided how it ran (`run`). */
  extraMs?: (car: number, lapNumber: number, run: LapRun) => number;
  /** The positions a person drives (car-driver span `human`). */
  human?: readonly number[];
  /** A stop at the end of this lap (by car): its lap an in-lap, the next an out-lap. */
  pitAfter?: (car: number) => number | undefined;
  /** Rain from the start. */
  rain?: boolean;
  cars?: number;
  /** Each car's gap to the car ahead at the end of lap 1 (ms, positions from 2; default far apart, `GREEN_GAP_MS`). */
  gapMs?: (position: number) => number;
  laps?: number;
};

/** One race's laps (every car), the neutralised span and how each lap ran. */
function simulate(o: PaceRaceOptions): { laps: LapRecord[]; span: { start: number; end: number } | null; runs: Map<string, LapRun> } {
  const tMs = o.tMs ?? 90_000;
  const pace = o.pace ?? PLANTED;
  const cars = o.cars ?? N_CARS;
  const n = o.laps ?? RACE_LAPS;
  const noise = o.noiseMs ?? LAP_NOISE_MS;
  const sc = (o.neutralisation ?? 'SC') === 'SC';
  const ends: number[][] = Array.from({ length: cars + 1 }, () => []); // by position, lap end times (index = lap number)
  const times: number[][] = Array.from({ length: cars + 1 }, () => []);
  const runs = new Map<string, LapRun>();
  const queued = new Set<number>();
  let span: { start: number; end: number } | null = null;
  // every lap's draws, fixed per position and lap whatever the lap runs as: two worlds that differ in one lap's extra
  // time draw the same noise everywhere
  const draws = Array.from({ length: cars + 1 }, () => Array.from({ length: n + 1 }, () => ({ green: normal(o.rng), neutral: normal(o.rng), slot: normal(o.rng) })));
  // lap 1 from the grid (lights out at 0): the leader's green lap, every car behind its gap behind the car ahead
  if (n >= 1) {
    for (let p = 1; p <= cars; p++) {
      const end = p === 1 ? tMs + noise * draws[p]![1]!.green : ends[p - 1]![1]! + (o.gapMs ?? GREEN_GAP_MS)(p);
      times[p]![1] = end;
      ends[p]![1] = end;
    }
  }
  for (let l = 2; l <= n; l++) {
    for (let p = 1; p <= cars; p++) {
      const car = carAt(p);
      const d = draws[p]![l]!;
      const start = ends[p]![l - 1]!;
      // the span: from the leader's start of the first neutralised lap to its end of the last
      if (p === 1 && l === GREEN_BEFORE + 1) span = { start, end: Number.POSITIVE_INFINITY };
      let ms: number;
      let run: LapRun;
      if (span !== null && start >= span.start && start < span.end) {
        // a lap that starts under the neutralisation runs by its rule; fully neutralised if it ends by the span's end
        if (!sc) ms = tMs * pace.vscPace + noise * d.neutral;
        else if (p === 1) ms = tMs * pace.scPace + noise * d.neutral;
        else {
          const aheadStart = ends[p - 1]![l - 1]!;
          const aheadMs = times[p - 1]![l]!;
          const gap0 = start - aheadStart;
          const slot = pace.scQueue + QUEUE_SCATTER_MS * d.slot;
          const delta = tMs * pace.scDelta + noise * d.neutral;
          if (queued.has(p) || gap0 + delta - aheadMs <= slot) {
            ms = aheadMs + slot - gap0;
            queued.add(p);
          } else ms = delta;
        }
        run = start + ms <= span.end ? 'full' : 'partial';
      } else {
        ms = tMs + noise * d.green;
        run = span !== null && start < span.start && start + ms > span.start ? 'partial' : 'green';
      }
      if (p === 1 && l === GREEN_BEFORE + NEUTRALISED_LAPS) span = { start: span!.start, end: start + ms };
      ms += o.extraMs?.(car, l, run) ?? 0;
      times[p]![l] = ms;
      ends[p]![l] = start + ms;
    }
  }
  // shares, now that the span's end is known; how each lap ran by its share (what `runs` hands back)
  const laps: LapRecord[] = [];
  const pit = (car: number) => o.pitAfter?.(car);
  for (let p = 1; p <= cars; p++) {
    const car = carAt(p);
    for (let l = 1; l <= n; l++) {
      const end = ends[p]![l]!;
      const ms = l === 1 ? end : end - ends[p]![l - 1]!;
      const start = end - ms;
      const share = span === null ? 0 : Math.max(0, Math.min(end, span.end) - Math.max(start, span.start)) / ms;
      runs.set(`${car}|${l}`, share >= 1 ? 'full' : share > 0 ? 'partial' : 'green');
      laps.push({
        ...lap({ carId: carId(car), lapNumber: l, lapTimeMs: Math.round(ms), completedAt: end, frame: frameOf(end) as LapRecord['frame'] }),
        scShare: sc ? share : 0,
        vscShare: sc ? 0 : share,
        positionAtEnd: p,
        inLap: pit(car) === l,
        outLap: pit(car) !== undefined && pit(car)! + 1 === l,
        valid: { lap: true, sectors: [true, true, true] },
      });
    }
  }
  laps.sort((a, b) => a.completedAt - b.completedAt);
  return { laps, span, runs };
}

const weatherOf = (rain: boolean): WeatherRecord[] => [{ frame: 0 as WeatherRecord['frame'], at: 0, weather: known(rain ? 'heavyRain' : 'clear', 0), trackTempC: known(30, 0), airTempC: known(22, 0) }];

/**
 * One race `ref` (its round `round`, default its own) on `track` (default track 3) at T `tMs` (default 90 s): `cars`
 * cars as the header says, AI-driven but the `human` positions; an SC (or a VSC) over the leader's laps 4–12; dry
 * unless `rain`; race-length setting `full`. Also hands back how each lap ran (`runs`, by `car|lap`).
 */
export const paceRace = (o: PaceRaceOptions): { slice: DeepReadonly<SessionSlice>; runs: ReadonlyMap<string, LapRun> } => {
  const kind = o.kind ?? 'race';
  const cars = o.cars ?? N_CARS;
  const human = new Set((o.human ?? []).map(carAt));
  const { laps, span, runs } = simulate(o);
  const endAt = Math.max(0, ...laps.map((l) => l.completedAt)) + 1_000;
  const end = frameOf(endAt);
  // car slots 0 … the highest car id of a position (`carAt`), so a race of fewer than `N_CARS` cars still holds a slot
  // for every car that laps (a slot no car laps in holds no lap)
  const slots = cars === 0 ? 0 : Math.max(...Array.from({ length: cars }, (_, i) => carAt(i + 1))) + 1;
  const ids = Array.from({ length: slots }, (_, c) => c);
  const drivers: Span[] = ids.map((c) => ({ machine: carDriverSpans.machine, id: 0, carId: carId(c), kind: human.has(c) ? 'human' : 'ai', start: 0, end: endAt, confirmed: true, detail: undefined, startFrame: 0, endFrame: end }) as Span);
  const located: Span[] = ids.map((c) => ({ machine: carLocationSpans.machine, id: 0, carId: carId(c), kind: 'track', start: 0, end: endAt, confirmed: true, detail: undefined, startFrame: 0, endFrame: end }) as Span);
  const phase: Span[] =
    span === null || !Number.isFinite(span.end)
      ? []
      : [neutralisation({ kind: o.neutralisation ?? 'SC', start: span.start, end: span.end, startFrame: frameOf(span.start), endFrame: frameOf(span.end), id: 0, confirmed: true })];
  const association: Association = {
    track: o.track ?? 'track:3',
    car: ids.map((c) => `car:${c % 5}` as ProfileId),
    tyre: {},
    aiDriver: ids.map((c) => (human.has(c) ? null : (`driver:ai:${c + 1}` as ProfileId))),
    humanDriver: ids.map((c) => (human.has(c) ? (`driver:person:p${c}` as ProfileId) : null)),
  };
  const round = o.round ?? `w-${o.ref}`;
  const slice = sliceOf({
    ref: { sessionUid: o.ref as never, weekendId: round },
    round,
    feedCar: carId(0),
    kind,
    startedAt: '2026-11-20T10:00:00Z',
    projection: history({
      laps,
      weather: weatherOf(o.rain ?? false),
      spans: { [carDriverSpans.machine]: drivers, [carLocationSpans.machine]: located, 'session-phase-race': phase },
    }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(o.laps ?? RACE_LAPS, 0), raceLength: 'full' },
    track: unknown('notApplicable'),
    association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
  return { slice, runs };
};

// ---------------------------------------------------------------------------------------------------------------------
// The values a run snapshot holds

/** `key` (pooled and every race-length setting's copy, R68) on `profile` at `v`. */
const allSettings = (key: EntryKey, v: ProfileValue): Record<EntryKey, ProfileValue> =>
  Object.fromEntries(ALL_ENTRIES.filter((e) => e.key === key || (e.key.startsWith(`${key}#`) && !e.key.includes('.tau'))).map((e) => [e.key, v]));

/**
 * The declared defaults of every `race-hazard` entry on the track population and each of `tracks` (population-scoped
 * on their holder), each track's T (`session-levels.base`) at its `tMs` (the race's session value, R88), and `learned`
 * R83 values on each track where a test plants them.
 */
export const paceValues = (tracks: readonly { track: ProfileId; tMs: number; learned?: Partial<Pace> }[] = [{ track: 'track:3', tMs: 90_000 }]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const e of ALL_ENTRIES) {
    if (e.owner !== 'race-hazard' || !('value' in e.declared) || !e.declared.value.known) continue;
    const v = pv(e.declared.value.value, e.declared.spread);
    const holders = e.scope === 'population' ? [e.holder ?? TRACK_POPULATION] : [TRACK_POPULATION, ...tracks.map((t) => t.track)];
    for (const h of holders) (out[h] ??= {})[e.key] = v;
  }
  for (const t of tracks) {
    out[t.track] = { ...out[t.track], ...allSettings(BASE, pv(t.tMs, 50)) };
    for (const [id, x] of Object.entries(t.learned ?? {})) (out[t.track] ??= {})[PACE_KEYS[id as PaceId]] = pv(x, id === 'scQueue' ? 20 : 0.002);
  }
  return out;
};

/**
 * What `session-levels.levels`' round and refined calculators hand on (planted): this race's value of `track`'s T at
 * `tMs` (`live`, `next`), no level draws; the round part with no basis observation.
 */
export const levelsOutputs = (track: ProfileId, tMs: number): Map<string, unknown> => {
  const values = { [track]: allSettings(BASE, pv(tMs, 50)) };
  return new Map<string, unknown>([
    [`round:${LEVELS_ID}`, known({ round: values, bySession: {}, observations: {} }, 0)],
    [`refined:${LEVELS_ID}`, known({ live: values, next: values, levels: [], nextLevels: [] }, 0)],
  ]);
};

// ---------------------------------------------------------------------------------------------------------------------
// The draws checkEstimator recovers

export const SIM_TRACKS: readonly { track: ProfileId; tMs: number }[] = Array.from({ length: 4 }, (_, i) => ({ track: `track:${i + 1}`, tMs: 84_000 + 3_000 * i }));
/** Each track's planted R83 values: this file's own. */
export const TRACK_PACE = (i: number): Pace => {
  const scPace = 1.28 + 0.02 * i;
  return { scPace, scDelta: scPace - 0.12 + 0.01 * (((i + 1) % 3) - 1), scQueue: 700 + 150 * i, vscPace: 1.2 + 0.015 * ((i + 2) % 4) };
};
/** How much a track's values differ between races (its θ_s): factors in logs, the gap in ms. */
export const SESSION_LOG_SD = 0.005;
export const SESSION_GAP_SD = 100;
/** Races per track in a draw. */
const RACES = 2;

/**
 * A draw for `id`: per track two races (each its own round; an SC race, or a VSC race for `vscPace`), each with the
 * track's planted values moved by its θ_s; T with the race's field level E in it, handed as `session-levels.base`'s
 * session value. For `scDelta` the values hold each race's `scPaceFactor` and `scQueueGapMs` at their truth (what it
 * reads); it plants `scDeltaFactor`.
 */
export const simulatePace = (id: PaceId) => (rng: Rng): Simulated => {
  const truth: Record<ProfileId, Record<EntryKey, number>> = {};
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const sessionTruth: Record<ValueRef, number>[] = [];
  const tracks: { track: ProfileId; tMs: number; learned?: Partial<Pace> }[] = [];
  let uid = 0;
  SIM_TRACKS.forEach(({ track, tMs }, i) => {
    const planted = TRACK_PACE(i);
    truth[track] = { [PACE_KEYS[id]]: planted[id] };
    const tS = tMs * (1 + 0.003 * normal(rng));
    tracks.push({ track, tMs: tS, ...(id === 'scDelta' && { learned: { scPace: planted.scPace, scQueue: planted.scQueue } }) });
    for (let r = 0; r < RACES; r++) {
      const theta: Pace = {
        scPace: id === 'scDelta' ? planted.scPace : planted.scPace * Math.exp(SESSION_LOG_SD * normal(rng)),
        scDelta: planted.scDelta * Math.exp(SESSION_LOG_SD * normal(rng)),
        scQueue: id === 'scDelta' ? planted.scQueue : planted.scQueue + SESSION_GAP_SD * normal(rng),
        vscPace: planted.vscPace * Math.exp(SESSION_LOG_SD * normal(rng)),
      };
      sessions.push(paceRace({ ref: `pace-${id}-${uid++}`, track, tMs: tS, rng, pace: theta, neutralisation: id === 'vscPace' ? 'VSC' : 'SC' }).slice);
      sessionTruth.push({ [ref(track, PACE_KEYS[id])]: theta[id] });
    }
  });
  return { truth, sessions, sessionTruth, values: paceValues(tracks) };
};

/** One race of a draw (for the statistics `checkEstimator`'s algebra draws). */
export const genPaceSession = (id: PaceId) => (rng: Rng, i: number): DeepReadonly<SessionSlice> => simulatePace(id)(rng).sessions[i % 8]!;

/** Arbitrary statistics as `measure` makes them (with the knobs' `CTX`): up to three races, each discounted by 1, ½ or ¼. */
export const paceStatistics = <S>(e: Estimator<S>, make: (rng: Rng, i: number) => DeepReadonly<SessionSlice>): fc.Arbitrary<S> =>
  fc
    .array(fc.tuple(fc.integer({ min: 0, max: 2 ** 31 - 1 }), fc.constantFrom(1, 0.5, 0.25)), { maxLength: 3 })
    .map((xs) => xs.reduce((acc, [seed, f]) => e.combine(acc, e.discount(e.measure(make(createRng(seed), seed), CTX), f)), e.empty));

/** A race on `profile`'s track with no lap run (a track), or a race of no cars (the population). */
export const noPaceData = (profile: ProfileId): DeepReadonly<SessionSlice> => {
  const rng: Rng = { next: () => 0.5, int: (a) => a };
  return paceRace({ ref: `nodata-${profile}`, rng, ...(profile !== TRACK_POPULATION && { track: profile }), laps: 0, cars: profile === TRACK_POPULATION ? 0 : 1 }).slice;
};

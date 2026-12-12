// Shared by the closure check's tests (race model Plan 2 Task X1; math §2.1, §2.4, §3.2; R36, R80; C25, C26): a
// simulated race whose every lap is the lap formula (L1) at its own state with planted values, plus C2's stop cost on
// a stop's in- and out-lap, plus seeded lap noise.
//
// The race: `LAPS` laps, `CARS` car slots (slot 5 human-driven, the others AI), every car on one compound (C3, fresh
// offset 0) throughout. Lap n of slot c completes at n · LAP_SPACING_MS + 10 c on the race clock; frame = race-clock
// ms (C26, C35), so every car's lap n starts after every car's lap n − 1 ended and before any car's lap n + 1 starts.
// - The starting set is used (set age 3 at lap 1: a qualifying set), so race laps 1 and 2 hold no warm-up term.
// - Slot c stops once: in-lap 10 + c, out-lap 11 + c (a fresh set, age 0 on the out-lap); its box (a car-activity-race
//   `boxStop` span) after the in-lap's line, no teammate in the box (each car its own team), green, no damage.
// - An SC covers every car's laps 20 and 21 (a `neutralised` span of the race's session phase, `scShare` 1), a VSC
//   every car's lap 24 (`vscShare` 1); a neutralised lap is slower than the formula by `SC_EXTRA` (SC) or `VSC_EXTRA`
//   (VSC) of T, which no model term holds.
// - Wear is 1.5 % per lap of set age and fuel 100 − 1.6 (n − 1) kg, each constant within a lap (start = end), so a lap's
//   state is the same at its start and end; evolution is 0 (session progress enters no lap).
// - An in-lap holds `inLapShare · laneMs` more, an out-lap `(1 − inLapShare) · laneMs + stationaryMs` more (C2,
//   math §2.4; with fresh offset 0 and the out-lap on a fresh set, its tyre part outside the pit-exit stretch is its
//   lap-1 warm-up, which the lap formula at set age 0 holds).
// - A planted fresh offset (`freshOffset`, default 0) acts on every lap's T but the out-lap's, where it acts only from
//   the out-lap's first mini-sector boundary after pit exit (C2's `outLapRemainderMs`; round 2 ruling Q1 b): the
//   out-lap's crossings (every segment, evenly spaced, `frame = at`) and the car's pit-lane span (car-location, from
//   pit-lane entry to exit) put pit exit between segment `EXIT_BOUNDARY − 1`'s boundary and `EXIT_BOUNDARY`'s. Every
//   other lap's crossings are evenly timed over the lap (from the previous lap's completion), so the boundary's share of
//   a lap's time (round 2 ruling Q1 b, measured over the clean laps) is `EXIT_BOUNDARY / MINI_SECTORS`.
// FIXRUN5 lane CHECK (run5 revision §2.1, §2.2, §2.4; D7, D14) adds options, each off by default (today's race):
// - a standing start (`startMs`, R82): race laps 1 and 2 hold the planted start term in place of the lap formula's
//   warm-up (`lapFormulaMs` with warm-up 0 on those laps, plus `startMs(n, slot)`), each car's grid slot a `grid` fact
//   (`grid`, default slot + 1) at lights out (`LIGHTS_OUT`); `startAge` the set age at race lap 1 (default 3);
// - a neutralised lap replacing the lap formula (`neutralisedMs`, R83: what the lap took, the formula and the SC or VSC
//   extra unused); every car's lap n completes 10 ms behind the car ahead (slot order, its `positionAtEnd` slot + 1),
//   so every car runs in the queue;
// - a stop on any lap (`stopLap`, default `inLapOf`) and a stop cost per condition (`stopOf`, default `TRUE_STOP`): a
//   stop whose in-lap is an SC lap is an SC stop (its record's flag `sc`), as `stopCondition` reads it (D7);
// - a level of each lap the model does not know (`lapShift`, a fraction of T; D6: a race whose level changes within it).
import {
  carActivityRaceSpans,
  carDriverSpans,
  carId,
  carLocationSpans,
  known,
  MINI_SECTORS,
  unknown,
  type Association,
  type CarId,
  type Corners,
  type GridRecord,
  type Known,
  type LapRecord,
  type TyreSet,
  type MiniSectorCrossing,
  type PitStopRecord,
  type RaceLength,
  type SessionUid,
  type Span,
  type StintRecord,
  type StopCost,
  type WeatherRecord,
  weekendPhaseSpans,
} from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';

/** The feed car's one set (the race's compound, C3 medium, fitted): what its lap records hold (ruling X Q1 d, C23). */
const FEED_SET: TyreSet = { actualCompound: 'C3', visualCompound: 'medium', wearPct: 0, available: true, fitted: true, recommendedSession: 0, lifeSpanLaps: 28, usableLifeLaps: 28, lapDeltaMs: 0 };
import { crossings as lapCrossings, history, lap, neutralisation } from '../../../../../test-support/builders/index.ts';
import { zandvoortTrack } from '../../../../../test-support/track.ts';
import { createRng } from '../../../../engine/src/util/rng.ts';
import { lapFormulaMs, type LapState, type LapValues } from '../../../src/shared/lap-formula/index.ts';
import { sliceOf } from '../../../src/shared/slices/index.ts';
import type { DriverRole } from '../../../src/shared/slices/driven.ts';

export const LAPS = 26;
export const CARS = 6;
/** The human-driven slot; every other slot is AI-driven. */
export const HUMAN_SLOT = 5;
export const LAP_SPACING_MS = 200_000;
export const T_MS = 90_000;
/** The SC laps and the VSC lap, every car's. */
export const SC_LAPS = [20, 21] as const;
export const VSC_LAPS = [24] as const;
export const SC_EXTRA = 0.35;
export const VSC_EXTRA = 0.25;
/** The set age at race lap 1 (a used qualifying set). */
export const START_AGE = 3;
export const WEAR_PER_LAP_PCT = 1.5;
/** The out-lap's first mini-sector boundary after pit exit (every stop's). */
export const EXIT_BOUNDARY = 8;
/** Slot c's in-lap. */
export const inLapOf = (slot: number): number => 10 + slot;

/** The planted values of slot `slot` (every value but the car's and driver's offsets the same for every car). */
export const trueValues = (slot: number): LapValues => ({
  baseMs: T_MS,
  fieldLevel: 0,
  evolution: 0,
  car: [0, 0.002, -0.001, 0.003, 0.001, -0.002][slot] as number,
  driver: [0.001, -0.001, 0, 0.002, -0.002, 0.0005][slot] as number,
  difficulty: -0.0008,
  raceMode: 0.004,
  freshOffset: 0,
  lossCurveMs: [30, 70, 120, 180, 250, 380, 600],
  lossScale: 1.2,
  warmupMs: [900, 350],
  fuelEffectMsPerKg: 30,
});

/** The planted stop cost (every car, every condition). */
export const TRUE_STOP = { laneMs: 20_000, stationaryMs: 2_500, releaseGapMs: 1_000, inLapShare: 0.3, spreadMs: 300 } as const;

/** The planted stop as a StopCost: its stationary time one level (every level at it, all its chance on level 3; R87), jitter `spreadMs`. */
export const stopCostOf = (c: { laneMs: number; stationaryMs: number; releaseGapMs: number; inLapShare: number; spreadMs: number }): StopCost => ({
  laneMs: known(c.laneMs, 0),
  stationary: known({ levelMs: [c.stationaryMs, c.stationaryMs, c.stationaryMs], probabilities: [0, 0, 1], jitterMs: c.spreadMs }, 0),
  releaseGapMs: known(c.releaseGapMs, 0),
  inLapShare: known(c.inLapShare, 0),
});

export type RaceOptions = {
  uid?: string;
  /** The planted field level of the race (W + E, a fraction of T) the model does not know. */
  fieldShift?: number;
  /** The lap noise's standard deviation (ms; default 40). */
  noiseMs?: number;
  seed?: number;
  raceLength?: RaceLength | 'unknown';
  track?: string;
  /** The planted fresh offset of the compound (a fraction of T; default 0). */
  freshOffset?: number;
  /** Whether the out-laps' crossings are in the projection (default true); without them no crossing locates pit exit. */
  exitCrossings?: boolean;
  /** The session's kind (default race): its weekend-phase span's and its laps' state (`stateOf`'s `race`). */
  kind?: 'race' | 'practice';
  /** The slice's round (default `round:w-<uid>`). */
  round?: string;
  /** The planted values of each slot (default `trueValues`); the fresh offset still `freshOffset`'s. */
  values?: (slot: number) => LapValues;
  /** The set age at race lap 1 (default `START_AGE`, a used set: no warm-up on laps 1–2). */
  startAge?: number;
  /** Each slot's grid slot (1 = pole; default slot + 1), recorded as a `grid` fact at `LIGHTS_OUT` (R82). */
  grid?: (slot: number) => number;
  /** The planted standing-start term of race lap n ∈ {1, 2} (R82): with it, laps 1–2 hold it in place of warm-up. */
  startMs?: (n: number, slot: number) => number;
  /** A neutralised lap's time (R83), the lap formula and the SC or VSC extra unused; `v` the slot's planted values. */
  neutralisedMs?: (n: number, slot: number, kind: 'SC' | 'VSC', v: LapValues) => number;
  /** Each slot's in-lap (default `inLapOf`). */
  stopLap?: (slot: number) => number;
  /** Each slot's stop in a condition (default `TRUE_STOP`, every condition). */
  stopOf?: (slot: number, condition: 'green' | 'vsc' | 'sc') => { laneMs: number; stationaryMs: number; inLapShare: number };
  /** A level of lap n the model does not know, a fraction of T added to every car's lap n (default none; FIXRUN5 D6). */
  lapShift?: (n: number) => number;
};

/** The frame (and race-clock ms) of lights out: before every car's lap 1 starts. */
export const LIGHTS_OUT = 100_000;

/** The completion time (and frame) of slot `slot`'s lap `n`. */
export const completedAtOf = (n: number, slot: number): number => n * LAP_SPACING_MS + 10 * slot;

/** Slot `slot`'s set age at the start of lap `n` (its in-lap `inLap`, default `inLapOf`; set age `startAge` at lap 1). */
export const setAgeOf = (n: number, slot: number, inLap = inLapOf(slot), startAge = START_AGE): number => (n <= inLap ? startAge + n - 1 : n - inLap - 1);

/** Slot `slot`'s mean wear on lap `n` (%; constant within the lap). */
export const wearOf = (n: number, slot: number, inLap = inLapOf(slot), startAge = START_AGE): number => WEAR_PER_LAP_PCT * setAgeOf(n, slot, inLap, startAge);

const fuelOf = (n: number): number => 100 - 1.6 * (n - 1);

/** Slot `slot`'s lap state on lap `n` (the lap formula's; the human slot has no difficulty term; `race`: a race's lap, default true). */
export const stateOf = (n: number, slot: number, race = true, inLap = inLapOf(slot), startAge = START_AGE): LapState => ({
  progressLaps: n - 1,
  fuelKg: fuelOf(n),
  setAgeLaps: setAgeOf(n, slot, inLap, startAge),
  wearPct: wearOf(n, slot, inLap, startAge),
  difficulty: slot === HUMAN_SLOT ? null : 90,
  race,
});

const corners = (x: number, at: number): Corners<Known<number>> => ({ fl: known(x, at), fr: known(x, at), rl: known(x, at), rr: known(x, at) });

/** A standard normal draw from the seeded generator (Box–Muller). */
const gauss = (next: () => number): number => {
  const u = Math.max(next(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
};

/** The simulated race (see the header) as an estimator reads it (M3's `sliceOf`: role frames from the car-driver spans). */
export function raceSlice(o: RaceOptions = {}): DeepReadonly<SessionSlice> {
  const rng = createRng(o.seed ?? 7);
  const noise = o.noiseMs ?? 40;
  const shift = o.fieldShift ?? 0;
  const laps: LapRecord[] = [];
  const pitStops: PitStopRecord[] = [];
  const stints: StintRecord[] = [];
  const boxes: Span[] = [];
  const lanes: Span[] = [];
  const miniSectors: MiniSectorCrossing[] = [];
  const fresh = o.freshOffset ?? 0;
  const kind = o.kind ?? 'race';
  const race = kind === 'race';
  const valuesOf = o.values ?? trueValues;
  const startAge = o.startAge ?? START_AGE;
  const grid: GridRecord[] = [];
  const isSc = (n: number): boolean => (SC_LAPS as readonly number[]).includes(n);
  const isVsc = (n: number): boolean => (VSC_LAPS as readonly number[]).includes(n);
  for (let slot = 0; slot < CARS; slot++) {
    const s = o.stopLap?.(slot) ?? inLapOf(slot);
    const v = { ...valuesOf(slot), freshOffset: fresh };
    const condition = isSc(s) || isSc(s + 1) ? 'sc' : isVsc(s) || isVsc(s + 1) ? 'vsc' : 'green';
    const stop = o.stopOf?.(slot, condition) ?? TRUE_STOP;
    const state = (n: number): LapState => stateOf(n, slot, race, s, startAge);
    if (race) grid.push({ carId: carId(slot), slot: o.grid?.(slot) ?? slot + 1, at: LIGHTS_OUT, frame: LIGHTS_OUT as GridRecord['frame'] });
    for (let n = 1; n <= LAPS; n++) {
      const at = completedAtOf(n, slot);
      const sc = isSc(n);
      const vsc = isVsc(n);
      const stopMs = n === s ? stop.inLapShare * stop.laneMs : n === s + 1 ? (1 - stop.inLapShare) * stop.laneMs + stop.stationaryMs : 0;
      const neutralMs = o.neutralisedMs === undefined ? (sc ? SC_EXTRA : vsc ? VSC_EXTRA : 0) * T_MS : 0;
      // a standing start's laps 1–2: the start term in place of warm-up (R82)
      const start = race && o.startMs !== undefined && n <= 2;
      const lapV = start ? { ...v, warmupMs: [0, 0] as const } : v;
      // the out-lap: the fresh offset only after the pit-exit boundary (C2's out-lap remainder)
      const greenMs =
        (n === s + 1 ? lapFormulaMs({ ...lapV, freshOffset: 0 }, state(n)) + (1 - EXIT_BOUNDARY / MINI_SECTORS) * v.baseMs * fresh : lapFormulaMs(lapV, state(n))) +
        (start ? (o.startMs as (n: number, slot: number) => number)(n, slot) : 0);
      // a neutralised lap replaces the formula (R83)
      const formulaMs = o.neutralisedMs !== undefined && (sc || vsc) ? o.neutralisedMs(n, slot, sc ? 'SC' : 'VSC', v) : greenMs;
      const lapMs = formulaMs + (shift + (o.lapShift?.(n) ?? 0)) * T_MS + stopMs + neutralMs + noise * gauss(rng.next);
      const fuel = fuelOf(n);
      laps.push({
        // slot order at every line (lap n of slot c completes 10 c ms after slot 0's): position slot + 1
        ...lap({ carId: carId(slot), lapNumber: n, lapTimeMs: lapMs, completedAt: at, frame: at as LapRecord['frame'], positionAtEnd: slot + 1 }),
        actualCompound: 'C3',
        visualCompound: 'medium',
        tyreAgeAtStart: setAgeOf(n, slot, s, startAge),
        wearAtStartPct: corners(wearOf(n, slot, s, startAge), at),
        wearAtEndPct: corners(wearOf(n, slot, s, startAge), at),
        fuelAtStartKg: known(fuel, at),
        fuelAtEndKg: known(fuel, at),
        inLap: n === s,
        outLap: n === s + 1,
        scShare: sc ? 1 : 0,
        vscShare: vsc ? 1 : 0,
        // the feed car's own sets as the game gives them (its fitted C3 medium); a rival's hidden by realism (C8)
        tyreSets: slot === 0 ? known([FEED_SET], at) : unknown('realism'),
      } as LapRecord);
      // every other lap's crossings, evenly timed from the lap's start (the car's previous lap's completion; lap 1's: its
      // completion less its time) to its completion, so the share of a lap's time before boundary k is k / MINI_SECTORS
      if (n !== s + 1) {
        const startAt = n === 1 ? Math.round(at - lapMs) : completedAtOf(n - 1, slot);
        miniSectors.push(...lapCrossings(carId(slot), n, at - startAt, startAt).map((c) => ({ ...c, frame: c.at as MiniSectorCrossing['frame'] })));
      }
    }
    // the out-lap starts at its completion minus its time; the box 2 s into it, the lane's exit between the out-lap's
    // crossings of segments EXIT_BOUNDARY − 1 and EXIT_BOUNDARY
    const lineAt = completedAtOf(s, slot);
    const outLap = laps[laps.length - LAPS + s] as LapRecord;
    const outStart = Math.round(outLap.completedAt - outLap.lapTimeMs);
    const boxFrom = outStart + 2_000;
    const boxTo = boxFrom + stop.stationaryMs;
    const exit = outStart + Math.round(((EXIT_BOUNDARY - 0.5) * outLap.lapTimeMs) / MINI_SECTORS);
    if (o.exitCrossings ?? true)
      miniSectors.push(...lapCrossings(carId(slot), s + 1, outLap.lapTimeMs, outStart).map((c) => ({ ...c, frame: c.at as MiniSectorCrossing['frame'] })));
    const entry = lineAt - 5_000;
    lanes.push({ machine: carLocationSpans.machine, id: 0, carId: carId(slot), kind: 'pitLane', start: entry, end: exit, confirmed: true, detail: null, startFrame: entry, endFrame: exit } as Span);
    pitStops.push({ carId: carId(slot), lap: s, pitLaneEntry: lineAt - 5_000, pitLaneExit: exit, pitLaneTimeMs: stop.laneMs + stop.stationaryMs, stationaryTimeMs: stop.stationaryMs, flag: condition, penaltyServed: false, frame: exit } as PitStopRecord);
    boxes.push({ machine: carActivityRaceSpans.machine, id: 0, carId: carId(slot), kind: 'boxStop', start: boxFrom, end: boxTo, confirmed: true, detail: null, startFrame: boxFrom, endFrame: boxTo } as Span);
    stints.push(
      { carId: carId(slot), firstLap: 1, lastLap: s, actualCompound: 'C3', visualCompound: 'medium', tyreAgeAtFitting: startAge, frame: 0 } as StintRecord,
      { carId: carId(slot), firstLap: s + 1, lastLap: LAPS, actualCompound: 'C3', visualCompound: 'medium', tyreAgeAtFitting: 0, frame: exit } as StintRecord,
    );
  }
  const end = completedAtOf(LAPS + 1, 0);
  const drivers: Span[] = Array.from(
    { length: CARS },
    (_, slot) =>
      ({ machine: carDriverSpans.machine, id: 0, carId: carId(slot), kind: slot === HUMAN_SLOT ? 'human' : 'ai', start: 0, end, confirmed: true, detail: undefined, startFrame: 0, endFrame: end }) as Span,
  );
  // the SC from before lap 20's start to after lap 21's end, the VSC around lap 24 (every car's)
  const scFrom = completedAtOf(SC_LAPS[0], 0) - 190_000;
  const scTo = completedAtOf(SC_LAPS[1], CARS - 1) + 1_000;
  const vscFrom = completedAtOf(VSC_LAPS[0], 0) - 190_000;
  const vscTo = completedAtOf(VSC_LAPS[0], CARS - 1) + 1_000;
  const phases: Span[] = [
    neutralisation({ kind: 'SC', start: scFrom, end: scTo, id: 0 }),
    neutralisation({ kind: 'VSC', start: vscFrom, end: vscTo, id: 1 }),
  ];
  // the session's weekend-phase span (what a stored session's kind is read from)
  const phase = { machine: weekendPhaseSpans.machine, id: 0, kind, start: 0, end, confirmed: true, detail: { format: 'grandPrix' }, startFrame: 0, endFrame: end } as unknown as Span;
  const weather: WeatherRecord[] =[{ frame: 0 as WeatherRecord['frame'], at: 0, weather: known('clear', 0), trackTempC: known(30, 0), airTempC: known(22, 0) }];
  const track = o.track ?? 'track:26';
  const association: Association = {
    track,
    car: Array.from({ length: CARS }, (_, slot) => `car:${slot}`),
    tyre: { 18: 'tyre:18' },
    aiDriver: Array.from({ length: CARS }, (_, slot) => (slot === HUMAN_SLOT ? null : `driver:ai:${slot}`)),
    humanDriver: Array.from({ length: CARS }, (_, slot) => (slot === HUMAN_SLOT ? 'driver:person:p1' : null)),
  };
  const uid = o.uid ?? 'race-1';
  return sliceOf({
    ref: { sessionUid: uid as SessionUid, weekendId: `w-${uid}` },
    round: o.round ?? `round:w-${uid}`,
    feedCar: carId(0),
    kind,
    startedAt: '2026-11-01T14:00:00Z',
    projection: history({
      laps,
      pitStops,
      stints,
      weather,
      crossings: miniSectors.sort((a, b) => a.at - b.at),
      grid,
      spans: { [weekendPhaseSpans.machine]: [phase], [carActivityRaceSpans.machine]: boxes, [carLocationSpans.machine]: lanes, [carDriverSpans.machine]: drivers, [phases[0]?.machine as string]: phases },
    }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(LAPS, 0), raceLength: o.raceLength ?? 'full' },
    track: known(zandvoortTrack(), 0),
    association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
}

/** Per slot a values function: `of(slot)` for every role (the slot's own values; `of` defaults to the planted ones). */
export const valuesBy =
  (of: (slot: number) => LapValues = trueValues) =>
  (car: CarId, _role: DriverRole): Known<LapValues> =>
    known(of(car as number), 0);

/** The planted stop cost for every car and condition. */
export const trueStop = (_car: CarId, _condition: string): Known<StopCost> => known(stopCostOf(TRUE_STOP), 0);

/** A stop cost whose stationary time is a mixture of three levels (R87): its levels, the car's chances of each, the jitter. */
export const mixtureStopCostOf = (c: { laneMs: number; levelMs: readonly [number, number, number]; probabilities: readonly [number, number, number]; jitterMs: number; releaseGapMs: number; inLapShare: number }): StopCost => ({
  laneMs: known(c.laneMs, 0),
  stationary: known({ levelMs: [...c.levelMs] as [number, number, number], probabilities: [...c.probabilities] as [number, number, number], jitterMs: c.jitterMs }, 0),
  releaseGapMs: known(c.releaseGapMs, 0),
  inLapShare: known(c.inLapShare, 0),
});

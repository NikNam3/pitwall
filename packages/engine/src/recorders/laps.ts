import type { ConfirmedLap } from '@pitwall/domain/car';
import type { FactRef, FrameNumber } from '@pitwall/domain/facts';
import { MAX_CARS, type SessionTime } from '@pitwall/domain/ids';
import { known, unknown, type Known } from '@pitwall/domain/known';
import type { LapRecord } from '@pitwall/domain/records';
import type { Kg, Metres } from '@pitwall/domain/units';
import type { LogWriter } from '../log/types.ts';
import type { LapCorrection, Recorder, RecorderInput, StepOutput } from '../step/types.ts';
import type { DeepReadonly } from '../util/deep-readonly.ts';
import { carsInSession, carsWithLapData, type LiveCar } from './cars.ts';
import { lapMarkOf, lapNotBegun, lapStepOf, markActivity } from './lap-boundary.ts';
import type { LapCursor } from './lap-cursor.ts';
import { crossesLine } from './line-crossing.ts';
import { judgedLapFuel, lapEndFuel, type LapEndFuel } from './lap-fuel.ts';
import { emptyChannels, lapEndSamples, lapStartSamples, observeLapFrame, unseenLapEnd } from './lap-samples.ts';
import { initialRaceStartMark, raceStartStep, type RaceStartMark } from './race-start.ts';
import { activityOf, aiDriven, finishOpened, inRace, lapInvalid, neutralisedBy, recordsNoLap, type SituationSpan } from './spans.ts';

/**
 * A lap that has a record: its provisional one with the id the log gave it (C21) until Session History confirms it, and
 * whether it is confirmed. `completed: false`: the feed never saw the lap driven (the lap number rose without a crossing
 * of the line, `notCompleted`, or jumped by more than one, or a lap seen from its start spans too little of the game's
 * time for it, `notDriven`); it gets no record, neither provisional nor confirmed, unless a
 * rise by one at a crossing completes it later.
 */
export type RecordedLap = { provisional?: { lap: LapRecord; id: FactRef }; confirmed: boolean; completed?: false };

/** The laps recorder's own open state (C10); per-car arrays are indexed by `CarId`. */
export type LapsOwn = {
  cursors: Array<LapCursor | undefined>;
  /** Per car: lap number to what is recorded of it. */
  recorded: Array<Record<number, RecordedLap>>;
  /**
   * Per car: the lap as it stood at the newest crossing of the line on the same lap number (the lap distance fell, the
   * lap number stayed), describing that frame; appended when the race activity's `finished` opens on that frame or the
   * next (a finisher's final lap: the game does not raise the lap number at the chequered flag).
   */
  crossings: Array<LapRecord | undefined>;
  /** Where the race start is (its own copy, C11). */
  raceStart: RaceStartMark;
  /** Per car: the fuel at the end of its newest provisional lap as received, for the next lap's chain (`lap-fuel.ts`). */
  lapEnds: Array<LapEndFuel | undefined>;
};

const fuelAt = (car: LiveCar, at: SessionTime): Known<Kg> =>
  car.energy.fuel.known ? known(car.energy.fuel.value.kg, at) : unknown(car.energy.fuel.reason);

/** Fuel at the lap's start; unknown when the engine joined the lap after it (the car's own reason first). */
const fuelAtStart = (car: LiveCar, at: SessionTime, fromStart: boolean): Known<Kg> =>
  fromStart || !car.energy.fuel.known ? fuelAt(car, at) : unknown('notReceived');

/**
 * A new lap cursor; `fromStart` = the engine sees the lap from its start (the line crossing, or the car before it);
 * `firstLap` = the first lap the engine sees of the car.
 */
const openCursor = (car: LiveCar, at: SessionTime, fromStart: boolean, judged: boolean = fromStart): LapCursor => {
  const { timing, tyres } = car;
  return {
    ...lapMarkOf(car),
    startedAt: at,
    fuelAtStartKg: fuelAtStart(car, at, fromStart),
    tyreAgeAtStart: tyres.age,
    scMs: 0,
    vscMs: 0,
    sector1Ms: timing.sector1TimeMs,
    sector2Ms: timing.sector2TimeMs,
    invalid: false,
    lastSeenAt: at,
    lapDistanceM: timing.lapDistanceM,
    trackedMs: 0,
    actualCompound: tyres.actualCompound,
    visualCompound: tyres.visualCompound,
    fromStart,
    judged,
    aiDriven: false,
    ...lapStartSamples(car, at, fromStart),
    ...emptyChannels(),
    ersDeployedJ: undefined,
    ersHarvestedJ: undefined,
  };
};

/** Adds the time since the last frame to the lap, split by the car neutralising the session on this frame (its `neutralised` span). */
const addElapsed = (neutralised: 'SC' | 'VSC' | undefined, cursor: LapCursor, at: SessionTime): void => {
  const dt = Math.max(0, at - cursor.lastSeenAt);
  cursor.trackedMs += dt;
  if (neutralised === 'SC') cursor.scMs += dt;
  if (neutralised === 'VSC') cursor.vscMs += dt;
  cursor.lastSeenAt = at;
};

const share = (part: number, whole: number): number => (whole > 0 ? part / whole : 0);

/**
 * A lap rule B judges (`judged`: seen from its start, or begun on a jump's frame) gets a record only if its frames, start
 * to end as the feed saw them on the race clock, span at least this share of the game's own lap time for it (LapData's last lap time at the rise of the lap
 * number, or Session History's time when it confirms the open lap); the reference is never the car's earlier laps
 * (SIMLAPS2, supervisor ruling, C47). At an online race's simulated end the game steps AI cars through their remaining
 * laps a frame or a few frames apart, the lap distance standing still: the scan of the 25 Nov online race (9 runs) found
 * such laps at 13 to 495 ms each, at most 0.52 % of the game's time for them; laps driven span 62 % or more.
 */
const MIN_SEEN_SHARE_OF_LAP = 0.25;

/** The lap, seen from its start, spans too little of the game's time `lapTimeMs` for it to have been driven (`MIN_SEEN_SHARE_OF_LAP`). */
const notDriven = (cursor: LapCursor, at: SessionTime, lapTimeMs: number): boolean =>
  cursor.judged && at - cursor.startedAt < MIN_SEEN_SHARE_OF_LAP * lapTimeMs;

/** A lap of this cursor as the values LapData can give, describing frame `frame`: sector 3 is what is left of the lap time. */
const lapFromCursor = (car: LiveCar, cursor: LapCursor, lapNumber: number, lapTimeMs: number, at: SessionTime, frame: FrameNumber): LapRecord => {
  const hasSectors = cursor.lap === lapNumber && cursor.sector1Ms > 0 && cursor.sector2Ms > 0;
  const valid = !cursor.invalid;
  return {
    carId: car.id,
    lapNumber,
    lapTimeMs,
    sectorTimesMs: hasSectors ? [cursor.sector1Ms, cursor.sector2Ms, lapTimeMs - cursor.sector1Ms - cursor.sector2Ms] : [0, 0, 0],
    valid: { lap: valid, sectors: [valid, valid, valid] },
    actualCompound: cursor.actualCompound,
    visualCompound: cursor.visualCompound,
    tyreAgeAtStart: cursor.tyreAgeAtStart,
    fuelAtStartKg: cursor.fuelAtStartKg,
    fuelAtEndKg: fuelAt(car, at),
    scShare: share(cursor.scMs, cursor.trackedMs),
    vscShare: share(cursor.vscMs, cursor.trackedMs),
    inLap: cursor.pitted,
    outLap: cursor.outLap,
    positionAtEnd: car.timing.position,
    status: 'provisional',
    completedAt: at,
    wearAtStartPct: cursor.wearAtStartPct,
    ersStoreAtStartJ: cursor.ersStoreAtStartJ,
    ...lapEndSamples(cursor, car, at),
    frame,
  };
};

/**
 * The lap with its fuel judged (`judgedLapFuel`): in a networked session an AI-driven lap keeps its fuel at start and
 * end only if plausible; the chain reads the car's previous provisional lap's end as received (own state, C10, C11).
 */
const withJudgedFuel = (own: LapsOwn, cursor: LapCursor, lap: LapRecord, f: LapsPass): LapRecord => {
  const judged = f.networked && cursor.aiDriven;
  if (!judged) return lap;
  return { ...lap, ...judgedLapFuel(lap, { judged, race: f.race, previous: own.lapEnds[lap.carId] }) };
};

/** Opens the car's lap cursor on this frame; the frame is the lap's first. */
const startLap = (own: LapsOwn, car: LiveCar, at: SessionTime, fromStart: boolean, judged: boolean = fromStart): LapCursor => {
  const cursor = openCursor(car, at, fromStart, judged);
  observeLapFrame(cursor, car);
  own.cursors[car.id] = cursor;
  return cursor;
};

/**
 * The race start (`raceStartStep`): every car in the session that has had LapData starts its lap over on this frame,
 * seen from its start, as at lights out every car stands on the grid (spec 3.2); a car in the pit lane starts the race
 * from it (its activity opens `outLap`, which is no in lap). What the laps recorded stays as recorded (C24).
 */
const restartLaps = (own: LapsOwn, input: DeepReadonly<RecorderInput>): void => {
  for (const car of carsInSession(input)) if (car.updatedAt.lapData !== undefined) startLap(own, car, input.at, true);
};

/** What one frame of the recorder writes to: the log, the step's output and whether a lap was appended. */
type LapsPass = {
  at: SessionTime;
  frameNumber: FrameNumber;
  neutralised: 'SC' | 'VSC' | undefined;
  log: LogWriter;
  out: StepOutput;
  appended: boolean;
  /** The session's track length (live state), for the crossing of the line. */
  trackLengthM: Metres;
  /** The session is networked (live state, Session `networkGame`). */
  networked: boolean;
  /** The session is a race (`inRace`). */
  race: boolean;
};

/**
 * A lap-number rise that completes no lap: the lap distance rose across it without a crossing of the line. On real data
 * every lap completes with a crossing at the rise; at an early session end the game raises the lap number while the
 * lap distance keeps rising (planner report §1). A fall of the distance or an unchanged one still completes the lap.
 */
const notCompleted = (beforeM: Metres, nowM: Metres, trackLengthM: Metres): boolean =>
  nowM > beforeM && !crossesLine(beforeM, nowM, trackLengthM);

/**
 * The car's lap on this frame, with its activity span (`activity`, none without an activity sub-machine) and whether its
 * lap-validity span is `invalid`: the lap it is on takes the frame, or the lap completes and the next one begins on it.
 * The activity marks the lap the frame belongs to as in lap or out lap; an invalid frame makes the lap invalid; a frame
 * the AI drives (`ai`) makes the lap AI-driven.
 */
const trackLap = (own: LapsOwn, car: LiveCar, activity: SituationSpan | undefined, invalid: boolean, ai: boolean, f: LapsPass): void => {
  const cursor = own.cursors[car.id];
  const lapStep = lapStepOf(cursor, car, activity, f.frameNumber);
  // The first lap seen, or the out lap's end at the line (practice, qualifying): what the game times from there is the
  // lap, without the in lap, garage and out lap before it.
  const lap = !cursor || lapStep === 'first' || lapStep === 'restart'
    ? startLap(own, car, f.at, lapStep === 'restart' || lapNotBegun(car))
    : addFrame(own, car, cursor, lapStep === 'next', f);
  markActivity(lap, activity, f.frameNumber);
  lap.invalid ||= invalid;
  lap.aiDriven ||= ai;
};

/** Adds the frame to the car's lap and returns it, or completes the lap (`completed`) and returns the next one, which the frame begins. */
const addFrame = (own: LapsOwn, car: LiveCar, cursor: LapCursor, completed: boolean, f: LapsPass): LapCursor => {
  const { timing } = car;
  const { at } = f;
  addElapsed(f.neutralised, cursor, at);
  if (!completed) {
    // A crossing on the same lap number: the lap as it ends here, kept in case it is the final lap (`finishLap`).
    if (timing.lapDistanceM < cursor.lapDistanceM) {
      own.crossings[car.id] = withJudgedFuel(own, cursor, lapFromCursor(car, cursor, cursor.lap, timing.lastLapTimeMs, at, f.frameNumber), f);
    }
    cursor.lapDistanceM = timing.lapDistanceM;
    // The game resets the sectors at the line, so the last non-zero value is the lap's.
    if (timing.sector1TimeMs > 0) cursor.sector1Ms = timing.sector1TimeMs;
    if (timing.sector2TimeMs > 0) cursor.sector2Ms = timing.sector2TimeMs;
    observeLapFrame(cursor, car);
    return cursor;
  }
  const lapNumber = timing.lap - 1;
  const recorded = own.recorded[car.id];
  if (lapNumber > cursor.lap) {
    // A jump of more than one lap: the feed saw none of the laps it skips driven, nor the end of the lap the car was on;
    // none gets a record, and Session History confirms none of them. The lap it lands on is judged from the jump's
    // frame, which the feed saw (`judged`): it gets a record only if a rise by one at a crossing completes it later and
    // it spans enough of the game's time for it (`notDriven`); a feed outage may land it mid-lap, so it is not seen from
    // its start and its start readings stay unknown.
    if (recorded) {
      for (let lap = cursor.lap; lap <= timing.lap; lap++) {
        if (!recorded[lap]?.confirmed) recorded[lap] = { confirmed: false, completed: false };
      }
    }
    return startLap(own, car, at, false, true);
  }
  if (notCompleted(cursor.lapDistanceM, timing.lapDistanceM, f.trackLengthM) || notDriven(cursor, at, timing.lastLapTimeMs)) {
    if (recorded && !recorded[lapNumber]?.confirmed) recorded[lapNumber] = { confirmed: false, completed: false };
  } else if (!recorded?.[lapNumber]?.confirmed) {
    // Session History may already have confirmed this lap (a final lap the game never rolled over).
    const received = lapFromCursor(car, cursor, lapNumber, timing.lastLapTimeMs, at, f.frameNumber);
    const provisional = withJudgedFuel(own, cursor, received, f);
    own.lapEnds[car.id] = lapEndFuel(lapNumber, received.fuelAtEndKg);
    const id = f.log.append('laps', provisional);
    f.appended = true;
    if (recorded) recorded[lapNumber] = { provisional: { lap: provisional, id }, confirmed: false };
  }
  // The completing frame belongs to the next lap's ranges and totals, not to the one it ends.
  return startLap(own, car, at, true);
};

/**
 * The race activity's `finished` opened on this frame: the car took the chequered flag at a crossing on this frame or the
 * one before (car-activity-race). Its final lap, which the game never rolls over, is the provisional of that crossing and
 * describes its frame (C26); Session History's confirmed version supersedes it (C25). The car's lap ends there.
 */
const finishLap = (own: LapsOwn, car: LiveCar, activity: SituationSpan | undefined, f: LapsPass): void => {
  if (!finishOpened(activity, f.frameNumber)) return;
  const lap = own.crossings[car.id];
  own.crossings[car.id] = undefined;
  if (!lap || lap.frame < f.frameNumber - 1) return;
  own.cursors[car.id] = undefined;
  const recorded = own.recorded[car.id];
  if (!recorded || recorded[lap.lapNumber]?.confirmed) return;
  const id = f.log.append('laps', lap);
  f.appended = true;
  recorded[lap.lapNumber] = { provisional: { lap, id }, confirmed: false };
};

/** Corrections for what LapData got wrong; a sector LapData never had (0) is not a correction. */
const corrections = (provisional: LapRecord, confirmed: LapRecord): LapCorrection[] => {
  const { carId, lapNumber } = provisional;
  const pairs = [
    ['lapTimeMs', provisional.lapTimeMs, confirmed.lapTimeMs],
    ['sector1Ms', provisional.sectorTimesMs[0], confirmed.sectorTimesMs[0]],
    ['sector2Ms', provisional.sectorTimesMs[1], confirmed.sectorTimesMs[1]],
  ] as const;
  return pairs
    .filter(([field, before, after]) => before !== after && (field === 'lapTimeMs' || before > 0))
    .map(([field, before, after]) => ({ carId, lapNumber, field, provisional: before, confirmed: after }));
};

/**
 * The lap before Session History confirms it: the stored provisional (with its id, which the confirmed lap names, C25),
 * or the car's open lap (a final lap the game never rolled over), which has no provisional in the log, so the confirmed
 * lap names none. A lap the feed never saw driven (`completed: false`: a rise without a crossing, a lap-number jump) and
 * laps from before the engine saw the car get none. A lap made now describes frame `frame`, the current one.
 */
const unconfirmedLap = (
  own: LapsOwn,
  car: LiveCar,
  entry: DeepReadonly<ConfirmedLap>,
  f: LapsPass,
): { lap: LapRecord; reported: boolean; supersedes?: FactRef } | undefined => {
  const { lapNumber } = entry;
  const { at, frameNumber: frame } = f;
  const slot = own.recorded[car.id]?.[lapNumber];
  if (slot?.completed === false) return undefined;
  if (slot?.provisional !== undefined) return { lap: slot.provisional.lap, reported: true, supersedes: slot.provisional.id };
  const cursor = own.cursors[car.id];
  if (cursor?.lap !== lapNumber) return undefined;
  // Seen from its start, judged by Session History's time for it on the frame that first lists it; the verdict holds.
  if (notDriven(cursor, at, entry.lapTimeMs)) {
    const recorded = own.recorded[car.id];
    if (recorded) recorded[lapNumber] = { confirmed: false, completed: false };
    return undefined;
  }
  // The car is still on the lap: this frame is not its end, so nothing read from it is the lap's end (`unseenLapEnd`).
  const lap = { ...lapFromCursor(car, cursor, lapNumber, entry.lapTimeMs, at, frame), ...unseenLapEnd() };
  return { lap: withJudgedFuel(own, cursor, lap, f), reported: false };
};

/**
 * Appends the confirmed version of every lap of the car's confirmed laps (Session History, written by step 1) that no
 * earlier frame confirmed. Only a lap that has a provisional is compared with it; one that had none is created from the
 * entry.
 */
const confirmLaps = (own: LapsOwn, car: LiveCar, f: LapsPass): void => {
  const recorded = own.recorded[car.id];
  if (!recorded) return;
  for (const entry of car.timing.confirmedLaps) {
    const { lapNumber } = entry;
    if (recorded[lapNumber]?.confirmed) continue;
    const before = unconfirmedLap(own, car, entry, f);
    if (!before) continue;
    const { supersedes } = before;
    const confirmed: LapRecord = {
      ...before.lap,
      lapTimeMs: entry.lapTimeMs,
      sectorTimesMs: [...entry.sectorTimesMs],
      valid: { lap: entry.valid.lap, sectors: [...entry.valid.sectors] },
      status: 'confirmed',
      // the line crossing, not the Session History cycle that confirmed it (up to ~24 s later)
      completedAt: before.reported ? before.lap.completedAt : f.at,
      // the frame it describes is its provisional's, the crossing (C25, C26); a provisional made now describes this frame
      frame: before.lap.frame,
      // the provisional it supersedes, by its id in the current timeline (C21, C25)
      ...(supersedes !== undefined && { supersedes }),
    };
    if (before.reported) f.out.corrections.push(...corrections(before.lap, confirmed));
    f.log.append('laps', confirmed);
    f.appended = true;
    recorded[lapNumber] = { confirmed: true };
  }
};

/**
 * Laps are appended twice, never changed: provisional when the lap number goes up (from LapData), confirmed when
 * Session History holds the lap (a lap that never got a provisional is appended confirmed). The confirmed record wins;
 * what differed is reported as corrections. In lap, out lap and the restart at the line come from the car's activity
 * spans, the SC and VSC shares from the session's `neutralised` span (C10, C20); no signal is read (C13). While the car's
 * activity is `coolDown` or `notCompeting`, or the session is over (`postSession`), its lap stands still and no lap is
 * recorded. A race finisher's final lap is recorded at its crossing, when its activity turns `finished`, and Session
 * History confirms it later (`finishLap`). Without an activity
 * sub-machine (a time trial, a pending weekend phase) laps are recorded at each crossing, neither in lap nor out lap.
 */
export const lapsRecorder: Recorder<LapsOwn> = {
  id: 'laps',
  init: () => ({
    cursors: Array.from({ length: MAX_CARS }, () => undefined),
    recorded: Array.from({ length: MAX_CARS }, () => ({})),
    crossings: Array.from({ length: MAX_CARS }, () => undefined),
    raceStart: initialRaceStartMark(),
    lapEnds: Array.from({ length: MAX_CARS }, () => undefined),
  }),
  apply(input, own, log, out) {
    const { at, live, situation } = input;
    const start = raceStartStep(own.raceStart, situation);
    own.raceStart = start.mark;
    if (start.started) restartLaps(own, input);
    const f: LapsPass = {
      at,
      frameNumber: input.frameNumber,
      neutralised: neutralisedBy(situation),
      log,
      out,
      appended: false,
      trackLengthM: live.session.trackLengthM,
      networked: live.session.networkGame,
      race: inRace(situation),
    };
    for (const car of carsWithLapData(input)) {
      if (recordsNoLap(situation, car.id, input.frameNumber)) continue;
      const activity = activityOf(situation, car.id);
      trackLap(own, car, activity, lapInvalid(situation, car.id), aiDriven(situation, car.id), f);
      finishLap(own, car, activity, f);
    }
    for (const car of live.cars) if (car.updatedAt.sessionHistory === at) confirmLaps(own, car, f);
    if (f.appended) out.changed.add('laps');
    return own;
  },
};

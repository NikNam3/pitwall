// The accumulator of `mistakes` (C31): a pure fold over the projection's crossings, laps, events and closed spans and
// the config, nothing else (C31.2). Per car its mini-sectors, each from its start crossing to its end crossing (engine
// convention: segment `s` of lap `L` runs from (L, s) to (L, s + 1), or to (L + 1, 0) for the last one), with its loss
// against the car's own reference and what the closed spans, the events and the gap at its start say about it. Every
// fact folds both ways (a new mini-sector looks up the facts folded before it, a new fact marks the mini-sectors folded
// before it), so the fold equals `init` over the projection whatever steps it came in (C31.3). What the open spans say
// is `output`'s (C20): the accumulator never sees the situation.
import {
  addLaps,
  MINI_SECTORS,
  type CarId,
  type CurrentLaps,
  type FrameNumber,
  type LapRecord,
  type MachineId,
  type MiniSectorCrossing,
  type Ms,
  type OpenSpan,
  type SessionTime,
  type Span,
  type ZoneFlagDetail,
} from '@pitwall/domain';
import { coverageOf, spansOverlapping, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import { progressOf } from '../gaps/gaps.ts';
import { touchesNeutralisation } from '../lap-classes/index.ts';
import { emptyDamageJumps, foldDamageJumps, type DamageJumpFold, type DamageJumpOptions } from '../shared/damage-jumps.ts';
import { MISTAKES_BEHAVIOUR, type MistakesRow } from './behaviour.ts';

/** The clean laps a reference rests on, at most: the car's last ones before the mini-sector's lap. */
export const REFERENCE_LAPS = 5;
/** The reference of a segment: this quantile of the car's times of it over its reference laps. */
export const REFERENCE_QUANTILE = 0.2;

/** The sub-machines whose spans classify a mini-sector, in the order the fold reads them. */
export const SPAN_MACHINES = ['session-phase-race', 'car-location', 'car-status', 'zone-flags'] as const satisfies readonly MachineId[];
const ZONE_FLAGS = 'zone-flags';

/** What the fold reads of the config: `trafficGapMs` (`mistakes`) and the jump grouping (`damage`). */
export type FoldConfig = DamageJumpOptions & { trafficGapMs: Ms };

/** One mini-sector of one car. `lossMs`: its time minus the car's reference for the segment, `null` while it has none (C3). */
export type Segment = {
  lap: number;
  segment: number;
  startFrame: FrameNumber;
  /** Its end crossing's frame and time: what its loss describes (C26). */
  endFrame: FrameNumber;
  endAt: SessionTime;
  durationMs: Ms;
  lossMs: Ms | null;
  /** Within `trafficGapMs` behind another car at its start crossing. */
  traffic: boolean;
  /** A collision or a damage jump of the car on one of its frames. */
  contact: boolean;
  /** A closed span covering its start frame says `neutralised` (a zone's yellow aside; D15). */
  neutralised: boolean;
  /** A closed span opening inside it (covering a frame of it, not its start) says `neutralised` (a zone's yellow aside; D15). */
  masked: boolean;
  /** A closed span covering it says `excluded`. */
  excluded: boolean;
  /**
   * The zones (ascending) of the closed yellow spans covering its start frame whose zone starts on the lap before its
   * end: it lies in the zone if it also starts before the zone's end, which `output` knows once it has every zone's start.
   */
  yellowZones: number[];
  /** As `yellowZones`, of the closed yellow spans opening inside it (D15). */
  maskedZones: number[];
};

/** A car's last crossing, from which its next mini-sector runs. */
type Crossing = { lap: number; segment: number; at: SessionTime; frame: FrameNumber; traffic: boolean; /** `progressOf` of it. */ progress: number };

type CarFold = {
  /** In crossing order, so in frame order. */
  segments: Segment[];
  last: Crossing | null;
  /** Each mini-sector's time, by lap number, then segment; `undefined` once a restart dropped it. */
  durations: Array<Array<Ms | undefined>>;
  /** By lap number: whether its current record (`laps`) is a clean lap. */
  clean: boolean[];
  /** The frames of its collisions and damage jumps, ascending. */
  contacts: FrameNumber[];
  /** How many of its damage jumps (`damage.frames`) are in `contacts`. */
  jumps: number;
  /** Its closed car-scoped spans with an effect, per machine, in closing order. */
  closed: Record<MachineId, DeepReadonly<Span>[]>;
};

export type MistakesAcc = {
  /** How many entries of each list the fold has read. */
  folded: { laps: number; crossings: number; events: number; spans: Record<MachineId, number> };
  cars: CarFold[];
  /** The current record of each lap (`addLaps`, C25). */
  laps: CurrentLaps;
  /** By boundary (segment), by car: when the car last crossed it. */
  boundaries: SessionTime[][];
  damage: DamageJumpFold;
  /** The closed session-scoped spans with an effect, in closing order. */
  session: DeepReadonly<Span>[];
  /** By zone: its closed spans with an effect, in closing order. */
  zones: DeepReadonly<Span>[][];
  /** By zone: where it starts on the lap, from its closed spans. */
  zoneStarts: number[];
};

export const emptyMistakes = (): MistakesAcc => ({
  folded: { laps: 0, crossings: 0, events: 0, spans: {} },
  cars: [],
  laps: [],
  boundaries: [],
  damage: emptyDamageJumps(),
  session: [],
  zones: [],
  zoneStarts: [],
});

const emptyCar = (): CarFold => ({ segments: [], last: null, durations: [], clean: [], contacts: [], jumps: 0, closed: {} });

/** F5's crossing progress (`progressOf`), bound once: the crossing fold calls it per crossing. */
const progressAt = progressOf;

/** The car-scoped sub-machines of `SPAN_MACHINES`: a car's own closed spans (`CarFold.closed`). */
const CAR_MACHINES: readonly MachineId[] = ['car-location', 'car-status'];

/** The row of a span's kind; a kind without a row is a bug in the table (C3, C44). */
export function rowOf(machine: MachineId, kind: string): MistakesRow['segment'] {
  const byKind = MISTAKES_BEHAVIOUR[machine];
  if (byKind === undefined || !Object.hasOwn(byKind, kind)) throw new Error(`mistakes: no row for ${machine} ${kind}`);
  return (byKind[kind] as MistakesRow).segment;
}

/** Whether the span covers at least one frame of the mini-sector, by the projection module's span-range query (C26). */
export function covers(machine: MachineId, span: DeepReadonly<Span> | DeepReadonly<OpenSpan>, seg: Pick<Segment, 'startFrame' | 'endFrame'>): boolean {
  const source =
    'endFrame' in span
      ? { history: { spans: { [machine]: [span as DeepReadonly<Span>] } } }
      : { history: { spans: {} }, situation: { byMachine: { [machine]: [span] } } };
  return spansOverlapping(source, seg.startFrame, seg.endFrame, machine).length > 0;
}

/** Whether the span covers the mini-sector's start frame (D15), by the same query over that one frame (C26). */
export const coversStart = (machine: MachineId, span: DeepReadonly<Span> | DeepReadonly<OpenSpan>, seg: Pick<Segment, 'startFrame'>): boolean =>
  covers(machine, span, { startFrame: seg.startFrame, endFrame: (seg.startFrame + 1) as FrameNumber });

/** Where a zone-flags span's marshal zone starts on the lap (`ZoneFlagDetail`); `undefined` without its detail. */
export const zoneStartOf = (span: DeepReadonly<Span> | DeepReadonly<OpenSpan>): number | undefined =>
  (span.detail as ZoneFlagDetail | undefined)?.startFraction;

/** Where segment `s` starts and ends on the lap (equal lengths by distance). */
export const segmentStart = (segment: number): number => segment / MINI_SECTORS;
export const segmentEnd = (segment: number): number => (segment + 1) / MINI_SECTORS;

/**
 * F6's clean-lap rule, the one every unit needing it reads (C43): a clean green lap: valid, no in or out lap, no time
 * under an SC or VSC, not lap 1 (a standing start).
 */
export const isCleanLap = (lap: DeepReadonly<LapRecord> | undefined): boolean =>
  lap !== undefined && lap.lapNumber > 1 && lap.valid.lap && !lap.inLap && !lap.outLap && !touchesNeutralisation(lap);

/** The `q` quantile of the first `n` (at least one) of `values`, sorted ascending, linear between the order statistics. */
function quantileOfSorted(values: readonly number[], n: number, q: number): number {
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, n - 1);
  return (values[lo] as number) + ((values[hi] as number) - (values[lo] as number)) * (pos - lo);
}

/** The car's reference for segment `segment` of lap `lap`: over its last clean laps before it with a time of the segment; `null` without one. */
function referenceOf(car: CarFold, lap: number, segment: number): Ms | null {
  // the window's times, kept ascending while filled (a scratch buffer: filled and read within this call only)
  const window = WINDOW;
  let n = 0;
  for (let l = lap - 1; l >= 1 && n < REFERENCE_LAPS; l--) {
    if (car.clean[l] !== true) continue;
    const ms = car.durations[l]?.[segment];
    if (ms === undefined) continue;
    let i = n++;
    while (i > 0 && (window[i - 1] as number) > ms) {
      window[i] = window[i - 1] as number;
      i--;
    }
    window[i] = ms;
  }
  return n === 0 ? null : quantileOfSorted(window, n, REFERENCE_QUANTILE);
}

/** `referenceOf`'s window: no call leaves anything in it that a later one reads. */
const WINDOW: number[] = Array.from({ length: REFERENCE_LAPS }, () => 0);

/** The car's clean laps its reference rests on now: its clean laps, at most `REFERENCE_LAPS`. */
export function referenceLapsOf(acc: MistakesAcc, carId: CarId): number {
  let clean = 0;
  for (const isClean of acc.cars[carId]?.clean ?? []) if (isClean === true) clean++;
  return Math.min(clean, REFERENCE_LAPS);
}

const lossOf = (car: CarFold, seg: Segment): Ms | null => {
  const reference = referenceOf(car, seg.lap, seg.segment);
  return reference === null ? null : seg.durationMs - reference;
};

/** How many of the car's mini-sectors (in frame order) start before frame `frame`: a binary search. */
export function startingBefore(segments: readonly Segment[], frame: number): number {
  let lo = 0;
  let hi = segments.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((segments[mid] as Segment).startFrame < frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The car's mini-sectors that can share a frame with `[fromFrame, toFrame)`, latest first: those starting before
 * `toFrame` and ending after `fromFrame`, so a fact touches only the mini-sectors around it.
 */
export function* segmentsAround(segments: readonly Segment[], fromFrame: number, toFrame: number): Generator<[number, Segment]> {
  for (let i = startingBefore(segments, toFrame) - 1; i >= 0; i--) {
    const seg = segments[i] as Segment;
    if (seg.endFrame <= fromFrame) return;
    yield [i, seg];
  }
}

/** Inserts `value` into the ascending `list`, keeping it ascending (a fold in any steps gives the same list). */
function insertSorted(list: number[], value: number): void {
  let i = list.length;
  while (i > 0 && (list[i - 1] as number) > value) i--;
  list.splice(i, 0, value);
}

/** A mini-sector's yellow zones while it has none: one shared list, replaced by its own on its first zone (never written). */
const NO_ZONES: number[] = [];

/** `zones` with `zone` added, ascending (the shared empty list replaced by its own on its first zone, never written). */
function withZone(zones: number[], zone: number): number[] {
  if (zones.includes(zone)) return zones;
  const list = zones === NO_ZONES ? [] : zones;
  insertSorted(list, zone);
  return list;
}

/**
 * What a span covering the mini-sector says about it: its row marks it; a yellow only in the zone it flags. A
 * neutralising span covering its start neutralises it; one opening inside it masks it (D15: `output` decides by the loss).
 */
function applyEffect(machine: MachineId, span: DeepReadonly<OpenSpan>, seg: Segment, atStart: boolean): void {
  const effect = rowOf(machine, span.kind);
  if (effect === 'excluded') seg.excluded = true;
  else if (effect === 'neutralised') {
    if (machine !== ZONE_FLAGS) {
      if (atStart) seg.neutralised = true;
      else seg.masked = true;
    } else {
      // a zone whose start is unknown places no yellow
      const start = zoneStartOf(span);
      if (span.zone !== undefined && start !== undefined && segmentEnd(seg.segment) > start) {
        if (atStart) seg.yellowZones = withZone(seg.yellowZones, span.zone);
        else seg.maskedZones = withZone(seg.maskedZones, span.zone);
      }
    }
  }
}

/** Applies the closed spans of `list` (one machine and owner) covering a frame of the mini-sector, by the projection module's span-range query (C26). */
function applyClosed(machine: MachineId, list: readonly DeepReadonly<Span>[] = [], seg: Segment): void {
  if (list.length === 0) return;
  for (const span of spansOverlapping({ history: { spans: { [machine]: list } } }, seg.startFrame, seg.endFrame, machine)) applyEffect(machine, span, seg, coversStart(machine, span, seg));
}

/** Whether the car was within `trafficGapMs` behind another car at its crossing of the boundary; notes its crossing. */
function trafficAt(acc: MistakesAcc, c: DeepReadonly<MiniSectorCrossing>, trafficGapMs: Ms): boolean {
  const last = (acc.boundaries[c.segment] ??= []);
  const self = c.carId as number;
  const now = c.at;
  let ahead = Number.NEGATIVE_INFINITY;
  for (let id = 0, n = last.length; id < n; id++) {
    const at = last[id];
    if (at !== undefined && at <= now && at > ahead && id !== self) ahead = at;
  }
  last[self] = now;
  return now - ahead <= trafficGapMs;
}

/** A crossing of a restarted lap (it supersedes an earlier one, C25): the car's mini-sectors from its point on never were. */
function restart(car: CarFold, progress: number): void {
  for (let seg = car.segments.at(-1); seg !== undefined && progressOf(seg) >= progress; seg = car.segments.at(-1)) {
    car.segments.pop();
    const lap = car.durations[seg.lap];
    if (lap !== undefined) lap[seg.segment] = undefined;
  }
}

function foldCrossing(acc: MistakesAcc, c: DeepReadonly<MiniSectorCrossing>, config: FoldConfig): void {
  if (c.lap < 1) return;
  const car = (acc.cars[c.carId] ??= emptyCar());
  const progress = progressAt(c);
  if (c.supersedes !== undefined) restart(car, progress);
  const traffic = trafficAt(acc, c, config.trafficGapMs);
  const from = car.last;
  if (from === null) {
    car.last = { lap: c.lap, segment: c.segment, at: c.at, frame: c.frame, traffic, progress };
    return;
  }
  const { lap, segment, at, frame } = from;
  const fromTraffic = from.traffic;
  const fromProgress = from.progress;
  // the car's last crossing is now this one
  from.lap = c.lap;
  from.segment = c.segment;
  from.at = c.at;
  from.frame = c.frame;
  from.traffic = traffic;
  from.progress = progress;
  // a gap in the crossings (a skipped boundary, a restart) is no mini-sector
  if (progress !== fromProgress + 1) return;
  const durationMs = c.at - at;
  (car.durations[lap] ??= [])[segment] = durationMs;
  const seg: Segment = {
    lap,
    segment,
    startFrame: frame,
    endFrame: c.frame,
    endAt: c.at,
    durationMs,
    lossMs: null,
    traffic: fromTraffic,
    contact: false,
    neutralised: false,
    masked: false,
    excluded: false,
    yellowZones: NO_ZONES,
    maskedZones: NO_ZONES,
  };
  seg.lossMs = lossOf(car, seg);
  for (let i = car.contacts.length - 1; i >= 0 && (car.contacts[i] as number) >= seg.startFrame; i--) {
    if ((car.contacts[i] as number) < seg.endFrame) seg.contact = true;
  }
  applyClosed('session-phase-race', acc.session, seg);
  for (const machine of CAR_MACHINES) applyClosed(machine, car.closed[machine], seg);
  for (const list of acc.zones) applyClosed(ZONE_FLAGS, list, seg);
  car.segments.push(seg);
}

/** A lap record: the car's mini-sectors of later laps get their reference again (it may be a new clean lap, C25). */
function foldLap(acc: MistakesAcc, lap: DeepReadonly<LapRecord>): void {
  addLaps(acc.laps, [lap as LapRecord]);
  const car = (acc.cars[lap.carId] ??= emptyCar());
  car.clean[lap.lapNumber] = isCleanLap(acc.laps[lap.carId]?.[lap.lapNumber]);
  for (let i = car.segments.length - 1; i >= 0 && (car.segments[i] as Segment).lap > lap.lapNumber; i--) {
    const seg = car.segments[i] as Segment;
    seg.lossMs = lossOf(car, seg);
  }
}

/** A collision or damage jump of the car on `frame`: the mini-sector holding the frame is contact. */
function addContact(acc: MistakesAcc, carId: CarId, frame: FrameNumber): void {
  const car = (acc.cars[carId] ??= emptyCar());
  insertSorted(car.contacts, frame);
  for (const [, seg] of segmentsAround(car.segments, frame, frame + 1)) seg.contact = true;
}

/** A closed span: kept when it has an effect (and was confirmed, C18), and applied to the mini-sectors it covers. */
function foldSpan(acc: MistakesAcc, machine: MachineId, span: DeepReadonly<Span>): void {
  const start = machine === ZONE_FLAGS ? zoneStartOf(span) : undefined;
  if (span.zone !== undefined && start !== undefined) acc.zoneStarts[span.zone] = start;
  if (!span.confirmed || rowOf(machine, span.kind) === 'measured') return;
  let cars: CarFold[];
  if (span.carId !== undefined) {
    const car = (acc.cars[span.carId] ??= emptyCar());
    (car.closed[machine] ??= []).push(span);
    cars = [car];
  } else {
    if (span.zone !== undefined) (acc.zones[span.zone] ??= []).push(span);
    else acc.session.push(span);
    cars = acc.cars.filter((car) => car !== undefined);
  }
  // the span's coverage, built once by the projection module's query (C26), asked per mini-sector around it
  const covered = coverageOf({ history: { spans: { [machine]: [span] } } }, machine);
  for (const car of cars) {
    for (const [, seg] of segmentsAround(car.segments, span.startFrame, span.endFrame)) {
      if (covered(seg.startFrame, seg.endFrame)) applyEffect(machine, span, seg, covered(seg.startFrame, seg.startFrame + 1));
    }
  }
}

/** Folds the projection's entries after the folded ones into `acc` (mutated and returned). */
export function foldMistakes(acc: MistakesAcc, view: Pick<EngineView, 'history'>, config: FoldConfig): MistakesAcc {
  const { laps, crossings, events, spans } = view.history;
  for (let i = acc.folded.laps; i < laps.length; i++) foldLap(acc, laps[i] as DeepReadonly<LapRecord>);
  acc.folded.laps = laps.length;
  for (let i = acc.folded.crossings; i < crossings.length; i++) foldCrossing(acc, crossings[i] as DeepReadonly<MiniSectorCrossing>, config);
  acc.folded.crossings = crossings.length;
  for (let i = acc.folded.events; i < events.length; i++) {
    const e = events[i];
    if (e === undefined || e.kind !== 'collision' || e.carId === undefined) continue;
    addContact(acc, e.carId, e.frame);
    if (e.otherCarId !== undefined) addContact(acc, e.otherCarId, e.frame);
  }
  acc.folded.events = events.length;
  foldDamageJumps(acc.damage, events, config);
  for (const [carId, frames] of acc.damage.frames) {
    const car = (acc.cars[carId] ??= emptyCar());
    for (let k = car.jumps; k < frames.length; k++) addContact(acc, carId, frames[k] as FrameNumber);
    car.jumps = frames.length;
  }
  for (const machine of SPAN_MACHINES) {
    const list = spans[machine] ?? [];
    for (let i = acc.folded.spans[machine] ?? 0; i < list.length; i++) foldSpan(acc, machine, list[i] as DeepReadonly<Span>);
    acc.folded.spans[machine] = list.length;
  }
  return acc;
}

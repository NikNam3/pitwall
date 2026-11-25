// The held braking zones of a race as one fold over its projection (race model Plan 2 E17 round 2; ruling Q1 (a); C25,
// C26, C31, C43): the unit's episode rule (`episodes.ts`) run lap by lap. `measure` folds a stored race's projection at
// once (`heldZonesOf`); the held-zones calculator (`race-interaction-zones`) folds each frame's new entries, so its work
// per frame does not grow with the race (C31.1), and folding a projection in any number of steps gives the same state
// (C31.3: incremental = from scratch).
//  - The fold keeps the current lap records (C25, `addLaps`'s rule), the current crossing times at the segments the
//    braking zones read (a later crossing of a car, lap and segment supersedes, `currentCrossingTimes`'s rule), every
//    crossing (free air reads them all), the lap filter's spans (the session phase's and the car status's, membership
//    only through `membershipFilter` over them, C26), each lap's use, each lap number's field residuals
//    (`fieldResiduals` over that lap number's laps: the field's median is per lap number), each (car, lap)'s free-air
//    marks, and each lap's zone candidates (`lapCandidates`).
//  - New entries mark the laps whose candidates they can change: a crossing of lap l the times of laps l − 1 and l (a
//    point after the last segment reads the next lap's first), so the candidates of laps l − 2 … l + 1 (a zone reads its
//    lap, its next zone's lap and the DRS detection's lap before); a lap record its lap's use and compound, so the
//    candidates of its lap and the lap before. A new car, or a new span of the filter (membership is retroactive: a span
//    once closed covers laps recorded before it), re-judges every lap. Only the marked laps are recomputed.
//  - Free air (`freeAirLaps`, the shared rule) judges a crossing by the crossings of the same boundary less than
//    `freeAirGapMs` before it; the fold runs it over the crossings from that long before the frame's earliest new one,
//    and marks a lap held where any of them was held: exactly the whole race's judgement of the new crossings (and of
//    any older one they precede), never a wrong mark on an older one.
//  - The pace (`carPace`) and the episodes (`assembleEpisodes`) are the race's (each car's median residual): they are
//    rebuilt from the folded state whenever it changed, without reading the projection.
// The track file (its braking and DRS zones) and the config are fixed for the run (C47, C62b), as is the geometry the
// fold derives from them.
import { carStatusSpans, MINI_SECTORS, sessionPhaseRaceSpans, type CarId, type LapRecord, type MachineId, type MiniSectorCrossing, type Ms, type Span, type TrackData } from '@pitwall/domain';
import type { DeepReadonly, EngineView, HistoryDelta, MembershipSource, Projection } from '@pitwall/engine/readers';

type LogLengths = HistoryDelta['before'];
import { fieldResiduals } from '../degradation/residuals.ts';
import { DRIVER_NOISE_CONFIG } from '../driver-noise/config.ts';
import { configOf as sectionConfigOf } from '../shared/config-of.ts';
import { freeAirLaps } from '../shared/free-air.ts';
import { configOf } from './bands.ts';
import type { RaceInteractionConfig } from './config.ts';
import {
  assembleEpisodes,
  carPace,
  excludedByLap,
  lapCandidates,
  membershipFilter,
  NO_FACTS,
  orderOf,
  pointTime,
  zoneGeometry,
  type LapTables,
  type Order,
  type ZoneCandidate,
  type ZoneGeometry,
} from './episodes.ts';

const PHASE: MachineId = sessionPhaseRaceSpans.machine;
const STATUS: MachineId = carStatusSpans.machine;

/** The lists the fold reads, by their delta keys (C30). */
export const HELD_LISTS = { laps: 'laps', crossings: 'crossings', phase: `spans:${PHASE}`, status: `spans:${STATUS}` } as const;

/**
 * One held braking zone of a race before its follower's driver role is known: the follower, the frame its lap
 * describes (C26), the pace advantage (ms), DRS, and whether it passed. Dry zones only (R31, R57).
 */
export type HeldZone = { follower: CarId; frame: number; advantageMs: number; drs: boolean; passed: boolean };

type Lap = DeepReadonly<LapRecord>;
type Crossing = DeepReadonly<MiniSectorCrossing>;

/** The free-air marks of a (car, lap): seen (one of its crossings is), held (a car was within the gap ahead at one). */
const SEEN = 1;
const HELD = 2;

/** The fold's state (C31.2: a fold over the projection's laps, crossings and the filter's spans, with the config and the track file). */
export type HeldZonesState = {
  /** The zone geometry of the track file; null without braking zones (nothing held). */
  geometry: ZoneGeometry | null;
  /** The current lap record by car, then lap number (C25). */
  laps: (Lap | undefined)[][];
  /** The cars with a lap, in id order; the largest car id + 1; the largest lap number. */
  cars: CarId[];
  carSlots: number;
  lastLap: number;
  /** By car, lap, then column of the segments read: the current crossing's time (NaN without one). */
  cells: (number[] | undefined)[][];
  /** Every crossing, in the projection's order, with the running largest time (free air's window). */
  crossings: Crossing[];
  maxAt: number[];
  /** The filter's spans, in the projection's order. */
  phase: DeepReadonly<Span>[];
  status: DeepReadonly<Span>[];
  /** By car, then lap: 1 where the lap filter keeps the lap. */
  usable: (number[] | undefined)[];
  /** By car, then lap: the free-air marks. */
  marks: (number[] | undefined)[];
  /** By lap number, then car: the lap's residual against the field (none where the lap is not used). */
  residuals: (number[] | undefined)[];
  /** By lap number (2 … `lastLap`): its zone candidates in zone and race order. */
  candidates: (ZoneCandidate[] | undefined)[];
  /** Each car's pace (NaN without one), and the dry held zones it gives, in the episodes' order. */
  pace: number[];
  held: HeldZone[];
};

/** The state of no entries folded, for `track`'s braking zones. */
export function emptyHeldZones(track: DeepReadonly<TrackData> | undefined): HeldZonesState {
  return {
    geometry: (track === undefined ? undefined : zoneGeometry(track)) ?? null,
    laps: [],
    cars: [],
    carSlots: 0,
    lastLap: 0,
    cells: [],
    crossings: [],
    maxAt: [],
    phase: [],
    status: [],
    usable: [],
    marks: [],
    residuals: [],
    candidates: [],
    pace: [],
    held: [],
  };
}

/** The lap numbers a fold step must recompute: the candidates' and the residuals'. */
type Dirty = { candidates: Set<number>; residuals: Set<number> };

const markRange = (into: Set<number>, from: number, to: number): void => {
  for (let lap = Math.max(0, from); lap <= to; lap++) into.add(lap);
};

/** The lap filter's membership source over the folded spans (C26: membership only through `membershipFilter`). */
const filterOf = (s: HeldZonesState): ((lap: Lap) => boolean) => {
  const source: MembershipSource = { history: { ...NO_FACTS, spans: { [PHASE]: s.phase, [STATUS]: s.status } } as unknown as Projection };
  return membershipFilter(source) as (lap: Lap) => boolean;
};

/** Re-judges the use of `lap` (the filter's two halves, `excludedLap`'s rule); marks the laps it changes. */
function judgeUse(s: HeldZonesState, lap: Lap, config: RaceInteractionConfig, excludedByMember: (lap: Lap) => boolean, dirty: Dirty): void {
  const use = !excludedByLap(lap, config) && !excludedByMember(lap) ? 1 : 0;
  const row = (s.usable[lap.carId] ??= []);
  const was = row[lap.lapNumber];
  row[lap.lapNumber] = use;
  if (was === use) return;
  markRange(dirty.candidates, lap.lapNumber - 1, lap.lapNumber);
  dirty.residuals.add(lap.lapNumber);
}

/**
 * Folds `history`'s entries after `before` (the delta's lengths before this frame, C30) into `s`, then rebuilds what the
 * race's pace and episodes give. Mutates and returns `s`.
 */
export function foldHeldZones(s: HeldZonesState, history: DeepReadonly<Projection>, before: LogLengths, viewConfig: EngineView['config']): HeldZonesState {
  const g = s.geometry;
  if (g === null) return s;
  const config = configOf(viewConfig);
  const freeAirGapMs: Ms = sectionConfigOf(DRIVER_NOISE_CONFIG, { config: viewConfig }).freeAirGapMs;
  const dirty: Dirty = { candidates: new Set(), residuals: new Set() };

  // the filter's spans: a new one re-judges every lap (membership is retroactive)
  const phase = (history.spans[PHASE] ?? []) as readonly DeepReadonly<Span>[];
  const status = (history.spans[STATUS] ?? []) as readonly DeepReadonly<Span>[];
  let rejudge = false;
  for (let i = before[HELD_LISTS.phase] ?? 0; i < phase.length; i++) {
    s.phase.push(phase[i] as DeepReadonly<Span>);
    rejudge = true;
  }
  for (let i = before[HELD_LISTS.status] ?? 0; i < status.length; i++) {
    s.status.push(status[i] as DeepReadonly<Span>);
    rejudge = true;
  }

  // the lap records (C25: a confirmed record replaces anything, a provisional one never a confirmed one)
  const laps = history.laps as readonly Lap[];
  const lapsFrom = before[HELD_LISTS.laps] ?? 0;
  const oldLast = s.lastLap;
  const newLaps: Lap[] = [];
  for (let i = lapsFrom; i < laps.length; i++) {
    const record = laps[i] as Lap;
    const byLap = (s.laps[record.carId] ??= []);
    if (record.status === 'provisional' && byLap[record.lapNumber]?.status === 'confirmed') continue;
    if (s.cars.indexOf(record.carId) < 0) {
      s.cars.push(record.carId);
      s.cars.sort((a, b) => a - b);
      s.carSlots = Math.max(s.carSlots, record.carId + 1);
      rejudge = true;
    }
    byLap[record.lapNumber] = record;
    s.lastLap = Math.max(s.lastLap, record.lapNumber);
    newLaps.push(record);
    markRange(dirty.candidates, record.lapNumber - 1, record.lapNumber);
    dirty.residuals.add(record.lapNumber);
  }
  // a later last lap shows the times of the laps up to its next one (a point after the last segment, the table's end)
  if (s.lastLap !== oldLast) markRange(dirty.candidates, oldLast - 1, s.lastLap + 2);

  // the crossings: their current times at the segments read, and free air
  const crossings = history.crossings as readonly Crossing[];
  const crossingsFrom = before[HELD_LISTS.crossings] ?? 0;
  const columnOf = columnsOf(g);
  let earliest = Number.POSITIVE_INFINITY;
  let maxAt = s.maxAt.at(-1) ?? Number.NEGATIVE_INFINITY;
  let markedLap = Number.NaN;
  for (let i = crossingsFrom; i < crossings.length; i++) {
    const c = crossings[i] as Crossing;
    s.crossings.push(c);
    if (c.at > maxAt) maxAt = c.at;
    s.maxAt.push(maxAt);
    if (c.at < earliest) earliest = c.at;
    const column = c.segment >= 0 && c.segment < MINI_SECTORS ? (columnOf[c.segment] as number) : -1;
    if (column < 0 || c.lap < 0 || c.carId < 0) continue;
    const byLap = (s.cells[c.carId] ??= []);
    const row = (byLap[c.lap] ??= new Array<number>(g.segmentsRead.length).fill(Number.NaN));
    row[column] = c.at;
    if (c.lap !== markedLap) markRange(dirty.candidates, c.lap - 2, c.lap + 1);
    markedLap = c.lap;
  }
  // free air: it moves the pace only through a lap with a residual
  let paceMoved = earliest !== Number.POSITIVE_INFINITY && foldFreeAir(s, earliest, freeAirGapMs);

  // each lap's use: the new records', or every lap's after a new span or car
  if (rejudge || newLaps.length > 0) {
    const excludedByMember = filterOf(s);
    if (rejudge) {
      for (const byLap of s.laps) for (const lap of byLap ?? []) if (lap !== undefined) judgeUse(s, lap, config, excludedByMember, dirty);
      markRange(dirty.candidates, 0, s.lastLap + 2);
    } else {
      for (const lap of newLaps) if (s.laps[lap.carId]?.[lap.lapNumber] === lap) judgeUse(s, lap, config, excludedByMember, dirty);
    }
  }
  paceMoved ||= dirty.residuals.size > 0;
  let candidatesMoved = false;
  for (const lap of dirty.candidates) if (lap >= 2 && lap <= s.lastLap) candidatesMoved = true;
  if (!paceMoved && !candidatesMoved) return s;

  // the residuals of each lap number marked (the field's median is per lap number)
  const isUsable = (car: CarId, lap: number): boolean => s.usable[car]?.[lap] === 1;
  for (const n of dirty.residuals) {
    const ofLap: Lap[] = [];
    for (const car of s.cars) {
      const lap = s.laps[car]?.[n];
      if (lap !== undefined) ofLap.push(lap);
    }
    const residuals = fieldResiduals(ofLap, isUsable);
    const row: number[] = [];
    for (const [car, byLap] of residuals) {
      const r = byLap.get(n);
      if (r !== undefined) row[car] = r;
    }
    s.residuals[n] = row;
  }

  // the candidates of each lap marked
  const tables = tablesOf(s, g);
  for (const lap of dirty.candidates) if (lap >= 2 && lap <= s.lastLap) s.candidates[lap] = lapCandidates(lap, g, tables, config);

  // the race's pace and episodes
  if (paceMoved) {
    const byCar = residualsByCar(s);
    s.pace = [...carPace(s.cars, s.carSlots, (car) => byCar[car] ?? [], (car, lap) => s.marks[car]?.[lap] === SEEN)];
  }
  s.held = heldOf(s);
  return s;
}

/** Per segment its column in the crossing table of `g` (-1: not read). */
const columnsOf = (g: ZoneGeometry): Int8Array => {
  const column = new Int8Array(MINI_SECTORS).fill(-1);
  g.segmentsRead.forEach((segment, k) => (column[segment] = k));
  return column;
};

/** By car, its residuals as (lap number, residual), in lap order: one pass over the lap numbers. */
function residualsByCar(s: HeldZonesState): [number, number][][] {
  const out: [number, number][][] = [];
  for (let n = 0; n < s.residuals.length; n++) {
    const row = s.residuals[n];
    if (row === undefined) continue;
    for (let car = 0; car < row.length; car++) {
      const r = row[car];
      if (r !== undefined) (out[car] ??= []).push([n, r]);
    }
  }
  return out;
}

/**
 * Free air for the crossings from `earliest` on (see the file header): the shared rule over every crossing from
 * `freeAirGapMs` before it, in the projection's order; a (car, lap) any of them shows held is marked held. Whether a
 * mark changed on a lap with a residual (the only marks the pace reads).
 */
function foldFreeAir(s: HeldZonesState, earliest: number, gapMs: Ms): boolean {
  const from = earliest - gapMs;
  // the first crossing whose running largest time reaches `from`: no earlier one lies at or after it
  let lo = 0;
  let hi = s.maxAt.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((s.maxAt[mid] as number) < from) lo = mid + 1;
    else hi = mid;
  }
  const window: Crossing[] = [];
  let maxCar = 0;
  let maxLap = 0;
  for (let i = lo; i < s.crossings.length; i++) {
    const c = s.crossings[i] as Crossing;
    if (c.at < from) continue;
    window.push(c);
    if (c.carId > maxCar) maxCar = c.carId;
    if (c.lap > maxLap) maxLap = c.lap;
  }
  // the window's one lap record sizes the rule's table (any record covering its cars and laps)
  const sizing = [{ carId: maxCar, lapNumber: maxLap }];
  const free = freeAirLaps({ ...NO_FACTS, laps: sizing, crossings: window, spans: {} } as unknown as Projection, gapMs);
  let moved = false;
  for (const c of window) {
    if (c.carId < 0 || c.lap < 0) continue;
    const row = (s.marks[c.carId] ??= []);
    const was = row[c.lap] ?? 0;
    const mark = was | SEEN | (free.isFree(c.carId, c.lap) ? 0 : HELD);
    if (mark === was) continue;
    row[c.lap] = mark;
    if (s.residuals[c.lap]?.[c.carId] !== undefined) moved = true;
  }
  return moved;
}

/** The per-lap rule's reads over the folded state (an order memo per fold step). */
function tablesOf(s: HeldZonesState, g: ZoneGeometry): LapTables {
  const laps = s.lastLap + 2;
  const timeAt = (car: CarId, lap: number, p: number): number => {
    if (lap < 1 || lap >= laps) return Number.NaN;
    const byLap = s.cells[car];
    if (byLap === undefined) return Number.NaN;
    const cell = (l: number, column: number): number => (l < laps ? (byLap[l]?.[column] ?? Number.NaN) : Number.NaN);
    return pointTime(g, cell, lap, p, lap + 1 < laps);
  };
  const orders = new Map<number, Order>();
  return {
    timeAt,
    orderAt: (lap, p) => {
      const key = lap * g.pointCount + p;
      let order = orders.get(key);
      if (order === undefined) {
        order = orderOf(s.cars, s.carSlots, (car) => timeAt(car, lap, p));
        orders.set(key, order);
      }
      return order;
    },
    isUsable: (car, lap) => s.usable[car]?.[lap] === 1,
    lapOf: (car, lap) => s.laps[car]?.[lap],
  };
}

/** The dry held zones of the folded state: the episodes of its candidates at its pace, each zone with its follower lap's frame (C26). */
function heldOf(s: HeldZonesState): HeldZone[] {
  const all: ZoneCandidate[] = [];
  for (let lap = 2; lap <= s.lastLap; lap++) for (const c of s.candidates[lap] ?? []) all.push(c);
  const held: HeldZone[] = [];
  for (const episode of assembleEpisodes(all, s.pace)) {
    for (const zone of episode.zones) {
      if (zone.wet) continue;
      const frame = s.laps[episode.follower]?.[zone.lap]?.frame;
      if (frame === undefined) continue;
      held.push({ follower: episode.follower, frame, advantageMs: zone.advantageMs, drs: zone.drs, passed: zone.passed });
    }
  }
  return held;
}

/**
 * The dry held zones of `projection` on `track`'s braking zones, in the episodes' order: the fold over the whole
 * projection at once (what the held-zones calculator gives at the same frame, C43). Free air by driver-noise's
 * `freeAirGapMs` (the shared rule).
 */
export function heldZonesOf(projection: DeepReadonly<Projection>, track: DeepReadonly<TrackData>, config: EngineView['config']): HeldZone[] {
  return foldHeldZones(emptyHeldZones(track), projection, {}, config).held;
}
